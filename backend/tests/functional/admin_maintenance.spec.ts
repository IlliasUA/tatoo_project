import { test } from '@japa/runner'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import { maintenanceState } from '#services/site_maintenance'

const statusOf = (response: Response) => response.status
const enabledOf = (state: { enabled: boolean }) => state.enabled
const userOf = (state: { user: unknown }) => state.user
const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
let cookie = ''
let token = ''
let directory = ''
const originalDirectory = process.env.SITE_MAINTENANCE_DIR
async function call(
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  csrf = token,
  requestOrigin = origin
) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      'Cookie': cookie,
      'Origin': requestOrigin,
      'X-Admin-CSRF': csrf,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const received = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (received) cookie = received.split(';')[0]
  return response
}
async function login() {
  const session = await call('/api/admin/session')
  token = ((await session.json()) as { csrfToken: string }).csrfToken
  const response = await call('/api/admin/login', 'POST', {
    email: 'maintenance@example.com',
    password: 'Test-only-long-password',
  })
  if (response.status !== 200) throw new Error('Test login failed')
  token = ((await response.json()) as { csrfToken: string }).csrfToken
}
const toggle = (enabled: boolean) =>
  call('/api/admin/maintenance', 'PUT', {
    enabled,
    confirmation: enabled ? 'close-site' : 'open-site',
  })
test.group('Site maintenance', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    directory = await mkdtemp(join(tmpdir(), 'alina-maintenance-test-'))
    process.env.SITE_MAINTENANCE_DIR = directory
    env.set('TURNSTILE_ENABLED', false)
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({
      email: 'maintenance@example.com',
      password: 'Test-only-long-password',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    cookie = ''
    token = ''
    await login()
  })
  group.each.teardown(async () => {
    if (originalDirectory === undefined) delete process.env.SITE_MAINTENANCE_DIR
    else process.env.SITE_MAINTENANCE_DIR = originalDirectory
    await rm(directory, { recursive: true, force: true })
  })
  test('confirmed changes persist in the shared flag and keep admin login and health accessible', async ({
    assert,
  }) => {
    assert.isFalse(enabledOf(await maintenanceState()))
    assert.equal(statusOf(await toggle(true)), 200)
    assert.isTrue(enabledOf(await maintenanceState()))
    const state = await call('/api/admin/maintenance')
    const body = (await state.json()) as { maintenance: { enabled: boolean; since: string } }
    assert.isTrue(body.maintenance.enabled)
    assert.match(body.maintenance.since, /^\d{4}-/)
    assert.equal(statusOf(await call('/api/health')), 200)
    const status = await call('/api/site/status')
    assert.deepEqual(await status.json(), { maintenance: true })
    const session = await call('/api/admin/session')
    assert.exists(userOf((await session.json()) as { user: unknown }))
    await login()
    assert.equal(statusOf(await toggle(false)), 200)
    assert.isFalse(enabledOf(await maintenanceState()))
    const reopened = await call('/api/site/status')
    assert.deepEqual(await reopened.json(), { maintenance: false })
  })
  test('maintenance blocks public APIs before accepting new requests', async ({ assert }) => {
    const before = await db.from('contact_requests').count('* as total').first()
    await toggle(true)
    for (const [path, method] of [
      ['/api/contact', 'POST'],
      ['/api/contact/config', 'GET'],
      ['/api/gallery', 'GET'],
      ['/api/hero', 'GET'],
      ['/api/analytics/events', 'POST'],
    ]) {
      const response = await call(path, method, method === 'POST' ? { test: true } : undefined)
      assert.equal(response.status, 503)
      assert.equal(response.headers.get('retry-after'), '300')
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    const after = await db.from('contact_requests').count('* as total').first()
    assert.equal(Number(after?.total), Number(before?.total))
    await toggle(false)
    assert.equal(statusOf(await call('/api/contact/config')), 200)
  })
  test('state changes require an administrator, CSRF, same origin and explicit confirmation', async ({
    assert,
  }) => {
    const rejectedCsrf = await call(
      '/api/admin/maintenance',
      'PUT',
      { enabled: true, confirmation: 'close-site' },
      ''
    )
    assert.equal(rejectedCsrf.status, 403)
    assert.equal(
      statusOf(
        await call(
          '/api/admin/maintenance',
          'PUT',
          { enabled: true, confirmation: 'close-site' },
          token,
          'https://other.example'
        )
      ),
      403
    )
    for (const body of [
      { enabled: true },
      { enabled: 'true', confirmation: 'close-site' },
      { enabled: false, confirmation: 'close-site' },
    ])
      assert.equal(statusOf(await call('/api/admin/maintenance', 'PUT', body)), 400)
    await db.from('users').where('email', 'maintenance@example.com').update({ is_admin: false })
    assert.equal(statusOf(await call('/api/admin/maintenance')), 401)
    assert.equal(statusOf(await toggle(true)), 401)
    assert.isFalse(enabledOf(await maintenanceState()))
  })
  test('an unreadable state fails closed for public data and gives administrators a safe error', async ({
    assert,
  }) => {
    const invalid = join(directory, 'not-a-directory')
    await writeFile(invalid, 'test')
    process.env.SITE_MAINTENANCE_DIR = invalid
    assert.equal(statusOf(await call('/api/contact/config')), 503)
    const response = await call('/api/admin/maintenance')
    assert.equal(response.status, 503)
    const text = await response.text()
    assert.notInclude(text, directory)
    assert.notInclude(text, 'ENOENT')
    assert.equal(statusOf(await toggle(true)), 503)
  })
})
