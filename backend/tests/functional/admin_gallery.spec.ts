import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { readFile, readdir, rm } from 'node:fs/promises'
import sharp from 'sharp'
import env from '#start/env'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import { galleryDirectory } from '#services/gallery_storage'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
let cookie = ''
let token = ''
async function call(
  path: string,
  method = 'GET',
  body?: Record<string, unknown> | FormData,
  csrf = token
) {
  const multipart = body instanceof FormData
  const response = await fetch(origin + path, {
    method,
    headers: {
      'Cookie': cookie,
      'Origin': origin,
      'X-Admin-CSRF': csrf,
      ...(!multipart ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}),
  })
  const received = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (received) cookie = received.split(';')[0]
  return response
}
type Item = { id: number; src: string; pinned: boolean; width: number; height: number }
async function item(response: Response) {
  const result = (await response.json()) as { item: Item }
  return result.item
}
async function upload(buffer: Buffer, uploadId = randomUUID(), csrf = token) {
  const data = new FormData()
  data.set('uploadId', uploadId)
  data.set('photo', new Blob([new Uint8Array(buffer)], { type: 'image/jpeg' }), 'photo.jpg')
  return call('/api/admin/gallery', 'POST', data, csrf)
}
async function image() {
  return sharp({ create: { width: 20, height: 10, channels: 3, background: '#abcdef' } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer()
}

test.group('Admin gallery', (group) => {
  group.setup(async () => {
    const seed = await db.from('gallery_images').count('* as total').first()
    if (Number(seed?.total) !== 15)
      throw new Error('Migration must preserve all 15 existing images')
  })
  group.each.setup(async () => {
    env.set('TURNSTILE_ENABLED', false)
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    await db.from('gallery_images').delete()
    await db.from('gallery_file_deletions').delete()
    await rm(galleryDirectory(), { recursive: true, force: true })
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({
      email: 'gallery@example.com',
      password: 'Test-only-long-password',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    env.set('CONTACT_STORAGE_MAX_BYTES', 1024 ** 3)
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', 512 * 1024 ** 2)
    cookie = ''
    token = ''
    const bootstrap = await call('/api/admin/session')
    const session = (await bootstrap.json()) as { csrfToken: string }
    token = session.csrfToken
    const login = await call('/api/admin/login', 'POST', {
      email: 'gallery@example.com',
      password: 'Test-only-long-password',
    })
    const account = (await login.json()) as { csrfToken: string }
    token = account.csrfToken
  })
  group.each.teardown(async () => {
    await db.from('gallery_images').delete()
    await db.from('gallery_file_deletions').delete()
    await rm(galleryDirectory(), { recursive: true, force: true })
  })
  test('uploads a normalized gallery-only image, strips orientation and serves a public WebP', async ({
    assert,
  }) => {
    const response = await upload(await image())
    assert.equal(response.status, 201)
    const photo = await item(response)
    assert.isFalse(photo.pinned)
    assert.equal(photo.width, 10)
    assert.equal(photo.height, 20)
    cookie = ''
    const served = await call('/' + photo.src)
    assert.equal(served.status, 200)
    assert.include(served.headers.get('content-type') || '', 'image/webp')
    const metadata = await sharp(Buffer.from(await served.arrayBuffer())).metadata()
    assert.isUndefined(metadata.orientation)
    const catalogue = await call('/api/gallery')
    const rows = (await catalogue.json()) as Item[]
    assert.lengthOf(rows, 1)
    assert.isFalse(rows[0].pinned)
  })
  test('HEIC and HEIF uploads are decoded into ordinary WebP images', async ({ assert }) => {
    const source = await readFile(new URL('../fixtures/gallery-test.heic', import.meta.url))
    for (const [name, type] of [
      ['iPhone.HEIC', 'image/heic'],
      ['iPhone.heif', 'application/octet-stream'],
    ]) {
      const data = new FormData()
      data.set('uploadId', randomUUID())
      data.set('photo', new Blob([new Uint8Array(source)], { type }), name)
      const response = await call('/api/admin/gallery', 'POST', data)
      assert.equal(response.status, 201)
      const photo = await item(response)
      assert.equal(photo.width, 40)
      assert.equal(photo.height, 24)
      const served = await call('/' + photo.src)
      assert.include(served.headers.get('content-type') || '', 'image/webp')
      const output = sharp(Buffer.from(await served.arrayBuffer()))
      const metadata = await output.metadata()
      assert.equal(metadata.format, 'webp')
      const pixel = await output.resize(1, 1).raw().toBuffer()
      assert.closeTo(pixel[0], 120, 12)
      assert.closeTo(pixel[1], 50, 12)
      assert.closeTo(pixel[2], 174, 12)
    }
  })
  test('broken HEIC data is rejected without creating a gallery image', async ({ assert }) => {
    const source = await readFile(new URL('../fixtures/gallery-test.heic', import.meta.url))
    const data = new FormData()
    data.set('uploadId', randomUUID())
    data.set(
      'photo',
      new Blob([new Uint8Array(source.subarray(0, 64))], { type: 'image/heic' }),
      'broken.heic'
    )
    const response = await call('/api/admin/gallery', 'POST', data)
    assert.equal(response.status, 422)
    assert.lengthOf(await readdir(galleryDirectory()).catch(() => []), 0)
    const count = await db.from('gallery_images').count('* as total').first()
    assert.equal(Number(count?.total), 0)
  })
  test('network retries with the same upload id do not create duplicate photos or files', async ({
    assert,
  }) => {
    const buffer = await image()
    const uploadId = randomUUID()
    const first = await upload(buffer, uploadId)
    const second = await upload(buffer, uploadId)
    assert.equal(first.status, 201)
    assert.equal(second.status, 200)
    const a = await item(first)
    const b = await item(second)
    assert.equal(a.id, b.id)
    assert.lengthOf(await readdir(galleryDirectory()), 1)
  })
  test('homepage membership persists while removal from homepage keeps the photo in gallery', async ({
    assert,
  }) => {
    const photo = await item(await upload(await image()))
    const pinned = await call(`/api/admin/gallery/${photo.id}`, 'PATCH', { pinned: true })
    const a = await item(pinned)
    assert.isTrue(a.pinned)
    const removed = await call(`/api/admin/gallery/${photo.id}`, 'PATCH', { pinned: false })
    const b = await item(removed)
    assert.isFalse(b.pinned)
    assert.exists(await db.from('gallery_images').where('id', photo.id).first())
    assert.lengthOf(await readdir(galleryDirectory()), 1)
  })
  test('limits the homepage to nine photos and saves their explicit order', async ({ assert }) => {
    await db.table('gallery_images').insert(
      Array.from({ length: 10 }, (_, index) => ({
        original_src: `images/reel-preview-${String(index + 1).padStart(2, '0')}.webp`,
        alt: `Tatouage ${index + 1}`,
        width: 676,
        height: 1194,
        position: index,
        pinned: false,
      }))
    )
    const rows = await db.from('gallery_images').orderBy('position')
    for (const row of rows.slice(0, 9)) {
      const response = await call(`/api/admin/gallery/${row.id}`, 'PATCH', { pinned: true })
      assert.equal(response.status, 200)
    }
    const tenth = await call(`/api/admin/gallery/${rows[9].id}`, 'PATCH', { pinned: true })
    assert.equal(tenth.status, 422)
    const order = rows
      .slice(0, 9)
      .map((row) => row.id)
      .reverse()
    const saved = await call('/api/admin/gallery/home', 'PUT', { ids: order })
    assert.equal(saved.status, 200)
    const catalogueResponse = await call('/api/gallery')
    const catalogue = (await catalogueResponse.json()) as Array<
      Item & { homePosition: number | null }
    >
    assert.deepEqual(
      catalogue
        .filter((photo) => photo.pinned)
        .sort((a, b) => a.homePosition! - b.homePosition!)
        .map((photo) => photo.id),
      order
    )
    const removed = await call(`/api/admin/gallery/${order[0]}`, 'PATCH', { pinned: false })
    assert.equal(removed.status, 200)
    const added = await call(`/api/admin/gallery/${rows[9].id}`, 'PATCH', { pinned: true })
    assert.equal(added.status, 200)
    assert.equal(((await item(added)) as Item & { homePosition: number }).homePosition, 9)
  })
  test('confirmed deletion removes uploaded files and stops serving the photo', async ({
    assert,
  }) => {
    const photo = await item(await upload(await image()))
    const invalid = await call(`/api/admin/gallery/${photo.id}`, 'DELETE', {})
    assert.equal(invalid.status, 400)
    const response = await call(`/api/admin/gallery/${photo.id}`, 'DELETE', {
      confirmation: String(photo.id),
    })
    assert.equal(response.status, 200)
    assert.lengthOf(await readdir(galleryDirectory()), 0)
    const missing = await call('/' + photo.src)
    assert.equal(missing.status, 404)
  })
  test('CSRF, revoked admin permissions and malformed image data cannot mutate the gallery', async ({
    assert,
  }) => {
    const rejected = await upload(await image(), randomUUID(), '')
    assert.equal(rejected.status, 403)
    const disguised = await upload(Buffer.from('<svg></svg>'))
    assert.equal(disguised.status, 422)
    await db.from('users').where('email', 'gallery@example.com').update({ is_admin: false })
    const denied = await upload(await image())
    assert.equal(denied.status, 401)
    const read = await call('/api/admin/gallery')
    assert.equal(read.status, 401)
    const count = await db.from('gallery_images').count('* as total').first()
    assert.equal(Number(count?.total), 0)
  })
  test('gallery storage exhaustion rolls back without files or records', async ({ assert }) => {
    env.set('CONTACT_STORAGE_MAX_BYTES', 1)
    const response = await upload(await image())
    assert.equal(response.status, 507)
    const count = await db.from('gallery_images').count('* as total').first()
    assert.equal(Number(count?.total), 0)
    assert.lengthOf(await readdir(galleryDirectory()), 0)
  })
})
