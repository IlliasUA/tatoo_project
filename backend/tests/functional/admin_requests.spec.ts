import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, rm, access, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import env from '#start/env'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import { attachmentDirectory } from '#services/contact_attachments'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
let cookie = ''
let token = ''
let id: string
let fileId: string
let key: string
async function call(path: string, method = 'GET', body?: unknown, csrf = token) {
  const response = await fetch(`${origin}/api/admin/${path}`, {
    method,
    headers: {
      'Cookie': cookie,
      'Origin': origin,
      'Content-Type': 'application/json',
      'X-Admin-CSRF': csrf,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const received = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (received) cookie = received.split(';')[0]
  return response
}
type TestBody = {
  unread: number
  requests: number
  csrfToken: string
  total: number
  items: Record<string, string>[]
  message: string
  notification_error_code: string
  attachments: { url: string }[]
  pendingFiles: number
}
async function json(response: Response) {
  return (await response.json()) as TestBody
}
async function property<K extends keyof TestBody>(response: Response, field: K) {
  const result = await json(response)
  return result[field]
}
async function statusOf(response: Promise<Response>) {
  const result = await response
  return result.status
}
async function archivedAt(requestId: string) {
  const row = await db.from('contact_requests').where('id', requestId).firstOrFail()
  return row.archived_at
}
async function login() {
  const bootstrap = await call('session')
  token = await property(bootstrap, 'csrfToken')
  const response = await call('login', 'POST', {
    email: 'admin@example.com',
    password: 'Test-only-long-password',
  })
  token = await property(response, 'csrfToken')
}
async function seed(extra: Record<string, unknown> = {}) {
  const requestId = randomUUID()
  await db.table('contact_requests').insert({
    id: requestId,
    payload_hash: 'test',
    name: 'Client Test',
    email: 'client@example.com',
    phone: '+33612345678',
    topic: 'tattoo',
    message: '<script>private-message</script>',
    status: 'new',
    notification_status: 'sent',
    ...extra,
  })
  return requestId
}

test.group('Admin requests', (group) => {
  group.each.setup(async () => {
    env.set('TURNSTILE_ENABLED', false)
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test environment required')
    await db.from('contact_requests').delete()
    await db.from('contact_file_deletions').delete()
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    await rm(attachmentDirectory(), { recursive: true, force: true })
    await mkdir(attachmentDirectory(), { recursive: true })
    const user = await User.create({
      email: 'admin@example.com',
      password: 'Test-only-long-password',
      fullName: 'Alina',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    id = await seed()
    fileId = randomUUID()
    key = `${randomUUID()}.jpg`
    const image = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#abcdef' },
    })
      .jpeg()
      .toBuffer()
    await writeFile(join(attachmentDirectory(), key), image)
    await db.table('contact_attachments').insert({
      id: fileId,
      contact_request_id: id,
      storage_key: key,
      filename: 'reference-1.jpg',
      source_hash: 'test',
      size: image.length,
    })
    cookie = ''
    token = ''
  })
  group.each.teardown(async () => {
    await db.from('contact_requests').delete()
    await db.from('contact_file_deletions').delete()
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('only an authorized explicit read marker changes the unread counter, and retries preserve the first read time', async ({
    assert,
  }) => {
    await login()
    const badge = await call('requests/unread-count?from=1900-01-01&notification=failed')
    assert.equal(badge.status, 200)
    assert.equal(await property(badge, 'unread'), 1)
    const initial = await call('statistics?period=all')
    assert.equal(await property(initial, 'requests'), 1)
    await call('requests')
    await call(`requests/${id}`)
    const unchanged = await call('statistics?period=all')
    assert.equal(await property(unchanged, 'requests'), 1)
    const blocked = await call(`requests/${id}/read`, 'POST', {}, '')
    assert.equal(blocked.status, 403)
    const marked = await call(`requests/${id}/read`, 'POST', {})
    assert.equal(marked.status, 200)
    assert.equal(await property(await call('requests/unread-count'), 'unread'), 0)
    const first = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.exists(first.read_at)
    const after = await call('statistics?period=all')
    assert.equal(await property(after, 'requests'), 0)
    const list = await call('requests')
    const items = await property(list, 'items')
    assert.isString(items[0].read_at)
    await call(`requests/${id}/read`, 'POST', {})
    const repeated = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.equal(new Date(repeated.read_at).getTime(), new Date(first.read_at).getTime())
  })

  test('guests cannot list, read, download or delete private requests', async ({ assert }) => {
    for (const path of [
      'requests',
      'requests/unread-count',
      `requests/${id}`,
      `requests/${id}/attachments/${fileId}`,
    ]) {
      const response = await call(path)
      assert.equal(response.status, 401)
    }
    const deletion = await call(`requests/${id}`, 'DELETE', { confirmation: id })
    assert.equal(deletion.status, 403)
    assert.exists(await db.from('contact_requests').where('id', id).first())
  })

  test('pagination and date/status filters are bounded and list results omit private messages and e-mail', async ({
    assert,
  }) => {
    await db.from('contact_requests').delete()
    for (let index = 0; index < 23; index++)
      await seed({ created_at: new Date('2026-03-29T10:00:00Z') })
    await seed({
      created_at: new Date('2026-03-29T22:00:00Z'),
      status: 'closed',
      notification_status: 'needs_attention',
    })
    await login()
    const response = await call('requests')
    const result = await json(response)
    assert.equal(result.total, 24)
    assert.lengthOf(result.items, 10)
    assert.notProperty(result.items[0], 'email')
    assert.notProperty(result.items[0], 'message')
    const second = await call('requests?page=2')
    assert.lengthOf(await property(second, 'items'), 10)
    const last = await call('requests?page=999')
    assert.lengthOf(await property(last, 'items'), 4)
    const day = await call('requests?from=2026-03-29&to=2026-03-29')
    assert.equal(await property(day, 'total'), 23)
    const filtered = await call('requests?status=closed&notification=needs_attention')
    assert.equal(await property(filtered, 'total'), 1)
    for (const query of [
      'from=2026-02-30',
      'from=2026-05-02&to=2026-05-01',
      'page=0',
      'notification=invalid',
      'view=invalid',
      'status=%27%20OR%201=1',
    ]) {
      const invalid = await call(`requests?${query}`)
      assert.equal(invalid.status, 400)
    }
  })

  test('archive filters separate inbox from archive and preserve mail status, attachments and receipt date', async ({
    assert,
  }) => {
    const failed = await seed({ notification_status: 'failed' })
    await login()
    assert.equal(await property(await call('requests?view=received'), 'total'), 2)
    assert.equal(await property(await call('requests?view=not_sent'), 'total'), 1)
    assert.equal(await property(await call('requests?view=archive'), 'total'), 0)
    const before = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.equal(
      await statusOf(call(`requests/${id}/archive`, 'POST', { archived: true }, '')),
      403
    )
    assert.equal(await statusOf(call(`requests/${id}/archive`, 'POST', { archived: 'true' })), 400)
    assert.equal(await statusOf(call(`requests/${id}/archive`, 'POST', { archived: true })), 200)
    const first = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.exists(first.archived_at)
    assert.equal(first.notification_status, before.notification_status)
    assert.equal(new Date(first.created_at).getTime(), new Date(before.created_at).getTime())
    assert.equal(await property(await call('requests?view=all'), 'total'), 2)
    assert.equal(await property(await call('requests?view=received'), 'total'), 1)
    const archived = await property(await call('requests?view=archive'), 'items')
    assert.equal(archived[0].id, id)
    assert.isString(archived[0].archived_at)
    assert.equal(await property(await call('requests/unread-count'), 'unread'), 1)
    assert.equal(await property(await call('statistics?period=all'), 'requests'), 1)
    assert.equal(await statusOf(call(`requests/${id}/attachments/${fileId}`)), 200)
    await call(`requests/${id}/archive`, 'POST', { archived: true })
    const repeated = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.equal(new Date(repeated.archived_at).getTime(), new Date(first.archived_at).getTime())
    await call(`requests/${failed}/archive`, 'POST', { archived: true })
    assert.equal(await property(await call('requests?view=not_sent'), 'total'), 0)
    await call(`requests/${id}/archive`, 'POST', { archived: false })
    assert.isNull(await archivedAt(id))
    assert.equal(await property(await call('requests?view=received'), 'total'), 1)
  })

  test('archiving an old request requires confirmation, and unarchiving is protected by administrator permissions', async ({
    assert,
  }) => {
    await db
      .from('contact_requests')
      .where('id', id)
      .update({ created_at: new Date('2020-01-01') })
    assert.equal(await statusOf(call(`requests/${id}/archive`, 'POST', { archived: true })), 403)
    await login()
    assert.equal(await statusOf(call(`requests/${id}/archive`, 'POST', { archived: true })), 409)
    assert.isNull(await archivedAt(id))
    assert.equal(
      await statusOf(call(`requests/${id}/archive`, 'POST', { archived: true, confirmation: id })),
      200
    )
    assert.equal(
      await statusOf(call(`requests/${randomUUID()}/archive`, 'POST', { archived: false })),
      404
    )
    await db.from('users').where('email', 'admin@example.com').update({ is_admin: false })
    assert.equal(await statusOf(call(`requests/${id}/archive`, 'POST', { archived: false })), 401)
    assert.exists(await archivedAt(id))
  })

  test('details expose delivery state and protected image URLs, never storage keys or payload hashes', async ({
    assert,
  }) => {
    await db.from('contact_requests').where('id', id).update({
      notification_status: 'needs_attention',
      notification_error_code: 'provider_http_503',
      notification_stop_reason: 'attempts_exhausted',
      notification_attempts: 5,
    })
    await login()
    const response = await call(`requests/${id}`)
    const item = await json(response)
    assert.equal(item.message, '<script>private-message</script>')
    assert.equal(item.notification_error_code, 'provider_http_503')
    assert.notInclude(JSON.stringify(item), key)
    assert.notProperty(item, 'payload_hash')
    const image = await call(item.attachments[0].url.replace('/api/admin/', ''))
    assert.equal(image.status, 200)
    assert.include(image.headers.get('content-type') || '', 'image/jpeg')
    assert.equal(image.headers.get('cache-control'), 'no-store')
    const buffer = Buffer.from(await image.arrayBuffer())
    assert.equal(buffer[0], 255)
    const wrongParent = await call(`requests/${randomUUID()}/attachments/${fileId}`)
    assert.equal(wrongParent.status, 404)
  })

  test('missing and symbolic link attachments are never served', async ({ assert }) => {
    await login()
    await rm(join(attachmentDirectory(), key))
    const absent = await call(`requests/${id}/attachments/${fileId}`)
    assert.equal(absent.status, 404)
    await symlink('/etc/passwd', join(attachmentDirectory(), key))
    const unsafe = await call(`requests/${id}/attachments/${fileId}`)
    assert.equal(unsafe.status, 404)
  })

  test('revoked permissions also block list, detail, image and deletion endpoints', async ({
    assert,
  }) => {
    await login()
    await db.from('users').where('email', 'admin@example.com').update({ is_admin: false })
    for (const route of [
      'requests',
      'requests/unread-count',
      `requests/${id}`,
      `requests/${id}/attachments/${fileId}`,
    ]) {
      const response = await call(route)
      assert.equal(response.status, 401)
    }
    const response = await call(`requests/${id}`, 'DELETE', { confirmation: id })
    assert.equal(response.status, 401)
    assert.exists(await db.from('contact_requests').where('id', id).first())
  })

  test('deletion requires CSRF and explicit confirmation; successful deletion removes only the chosen request and its files', async ({
    assert,
  }) => {
    const other = await seed({ created_at: new Date('2020-01-01') })
    await login()
    const csrf = await call(`requests/${id}`, 'DELETE', { confirmation: id }, '')
    assert.equal(csrf.status, 403)
    const missingConfirmation = await call(`requests/${id}`, 'DELETE', {})
    assert.equal(missingConfirmation.status, 400)
    const response = await call(`requests/${id}`, 'DELETE', { confirmation: id })
    assert.equal(response.status, 200)
    assert.deepEqual(await json(response), { deleted: true, pendingFiles: 0 })
    assert.isNull(await db.from('contact_requests').where('id', id).first())
    assert.exists(await db.from('contact_requests').where('id', other).first())
    assert.lengthOf(await db.from('contact_attachments').where('contact_request_id', id), 0)
    await assert.rejects(() => access(join(attachmentDirectory(), key)))
  })

  test('an in-flight email blocks deletion; a failed unlink stays durably queued', async ({
    assert,
  }) => {
    await login()
    await db.from('contact_requests').where('id', id).update({ notification_status: 'sending' })
    const busy = await call(`requests/${id}`, 'DELETE', { confirmation: id })
    assert.equal(busy.status, 409)
    assert.exists(await db.from('contact_requests').where('id', id).first())
    await db.from('contact_requests').where('id', id).update({ notification_status: 'failed' })
    await rm(join(attachmentDirectory(), key))
    await mkdir(join(attachmentDirectory(), key))
    const response = await call(`requests/${id}`, 'DELETE', { confirmation: id })
    assert.equal(response.status, 200)
    assert.equal(await property(response, 'pendingFiles'), 1)
    assert.exists(await db.from('contact_file_deletions').where('storage_key', key).first())
  })
})
