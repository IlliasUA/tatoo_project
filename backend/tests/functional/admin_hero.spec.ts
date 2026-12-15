import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import sharp from 'sharp'
import env from '#start/env'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import { galleryDirectory, heroVariantKey } from '#services/gallery_storage'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
let cookie = ''
let token = ''
let seed: Record<string, any>[] = []
const statusOf = (response: Response) => response.status
const itemsOf = (data: { items: any[] }) => data.items
async function call(
  path: string,
  method = 'GET',
  body?: Record<string, unknown> | FormData,
  csrf = token
) {
  const multipart = body instanceof FormData
  const response = await fetch(origin + path, {
    method,
    redirect: 'manual',
    headers: {
      'Cookie': cookie,
      'Origin': origin,
      'X-Admin-CSRF': csrf,
      ...(!multipart ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}),
  })
  const session = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (session) cookie = session.split(';')[0]
  return response
}
async function state() {
  const response = await call('/api/admin/hero')
  return (await response.json()) as { revision: number; items: any[] }
}
async function login() {
  const response = await call('/api/admin/session')
  token = ((await response.json()) as { csrfToken: string }).csrfToken
  const result = await call('/api/admin/login', 'POST', {
    email: 'hero@example.com',
    password: 'Test-only-long-password',
  })
  if (result.status !== 200) throw new Error('Hero test login failed')
  token = ((await result.json()) as { csrfToken: string }).csrfToken
}

test.group('Homepage slideshow', (group) => {
  group.setup(async () => {
    seed = await db.from('hero_slides').orderBy('position')
  })
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    env.set('TURNSTILE_ENABLED', false)
    env.set('CONTACT_STORAGE_MAX_BYTES', 1024 ** 3)
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', 512 * 1024 ** 2)
    await db.from('hero_slides').delete()
    await db.table('hero_slides').insert(seed)
    await db.from('hero_settings').where('id', 1).update({ revision: 1 })
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({
      email: 'hero@example.com',
      password: 'Test-only-long-password',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    cookie = ''
    token = ''
  })
  group.teardown(async () => {
    await db.from('hero_slides').delete()
    await db.table('hero_slides').insert(seed)
    await db.from('hero_settings').where('id', 1).update({ revision: 1 })
  })
  test('public list preserves nine existing photos and first-photo redirect is uncached', async ({
    assert,
  }) => {
    const response = await call('/api/hero')
    assert.equal(response.status, 200)
    const data = (await response.json()) as { items: any[] }
    assert.lengthOf(data.items, 9)
    assert.equal(data.items[0].src, '/images/hero-photo-artist.webp')
    const first = await call('/api/hero/first')
    assert.equal(first.status, 302)
    assert.equal(first.headers.get('location'), data.items[0].src)
    assert.equal(first.headers.get('cache-control'), 'no-store')
  })
  test('editor requires administrator and saves require CSRF', async ({ assert }) => {
    assert.equal(statusOf(await call('/api/admin/hero')), 401)
    assert.equal(statusOf(await call('/api/admin/hero', 'PUT', { items: [], revision: 1 })), 403)
    await login()
    const initial = await state()
    assert.equal(statusOf(await call('/api/admin/hero', 'PUT', initial, '')), 403)
  })
  test('save atomically changes order, membership and both crops; stale save is rejected', async ({
    assert,
  }) => {
    await login()
    const initial = await state()
    const items = initial.items.slice(0, 3).reverse()
    items[0].mobileX = 12
    items[0].desktopY = 77
    const response = await call('/api/admin/hero', 'PUT', { revision: initial.revision, items })
    assert.equal(response.status, 200)
    const saved = await state()
    assert.equal(saved.revision, 2)
    assert.lengthOf(saved.items, 3)
    assert.equal(saved.items[0].src, items[0].src)
    assert.equal(saved.items[0].mobileX, 12)
    assert.equal(saved.items[0].desktopY, 77)
    const first = await call('/api/hero/first')
    assert.equal(first.headers.get('location'), items[0].src)
    assert.equal(statusOf(await call('/api/admin/hero', 'PUT', initial)), 409)
    assert.deepEqual(itemsOf(await state()), saved.items)
  })
  test('invalid crop, duplicate and foreign ids cannot erase or replace the current list', async ({
    assert,
  }) => {
    await login()
    const initial = await state()
    for (const items of [
      [],
      [initial.items[0], initial.items[0]],
      [{ ...initial.items[0], mobileX: -1 }],
      [{ ...initial.items[0], desktopY: '50' }],
      [{ ...initial.items[0], id: 999999999 }],
      Array(25).fill(initial.items[0]),
    ]) {
      assert.equal(statusOf(await call('/api/admin/hero', 'PUT', { revision: 1, items })), 422)
      assert.deepEqual(itemsOf(await state()), initial.items)
    }
  })
  test('uploaded gallery photo can join slideshow and removal keeps it in gallery', async ({
    assert,
  }) => {
    await login()
    const initial = await state()
    const bytes = await sharp({
      create: { width: 20, height: 30, channels: 3, background: '#ad89cc' },
    })
      .png()
      .toBuffer()
    const uploadId = randomUUID()
    const data = new FormData()
    data.set('uploadId', uploadId)
    data.set('photo', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'hero.png')
    const upload = await call('/api/admin/gallery', 'POST', data)
    assert.equal(upload.status, 201)
    const photo = ((await upload.json()) as { item: { id: number } }).item
    try {
      const added = { galleryId: photo.id, mobileX: 35, mobileY: 40, desktopX: 65, desktopY: 70 }
      assert.equal(
        statusOf(
          await call('/api/admin/hero', 'PUT', { revision: 1, items: [added, ...initial.items] })
        ),
        200
      )
      const saved = await state()
      assert.equal(saved.items[0].galleryId, photo.id)
      assert.match(saved.items[0].src, /^\/api\/gallery\/images\/.*\.webp$/)
      const firstImage = await call('/api/hero/first')
      assert.equal(firstImage.status, 200)
      assert.equal(firstImage.headers.get('content-type'), 'image/webp')
      const firstBytes = Buffer.from(await firstImage.arrayBuffer())
      const firstMetadata = await sharp(firstBytes).metadata()
      assert.equal(firstMetadata.format, 'webp')
      const galleryImage = await call(saved.items[0].src)
      assert.isAtMost(firstBytes.length, (await galleryImage.arrayBuffer()).byteLength)
      const variant = heroVariantKey(saved.items[0].src.split('/').pop()!)
      assert.include(await readdir(galleryDirectory()), variant)
      assert.equal(
        statusOf(
          await call('/api/admin/gallery/' + photo.id, 'DELETE', { confirmation: String(photo.id) })
        ),
        409
      )
      assert.equal(
        statusOf(
          await call('/api/admin/hero', 'PUT', {
            revision: saved.revision,
            items: saved.items.slice(1),
          })
        ),
        200
      )
      assert.exists(await db.from('gallery_images').where('id', photo.id).first())
      assert.equal(
        statusOf(
          await call('/api/admin/gallery/' + photo.id, 'DELETE', { confirmation: String(photo.id) })
        ),
        200
      )
      assert.notInclude(await readdir(galleryDirectory()), variant)
    } finally {
      await db.from('hero_slides').where('gallery_image_id', photo.id).delete()
    }
  })
})
