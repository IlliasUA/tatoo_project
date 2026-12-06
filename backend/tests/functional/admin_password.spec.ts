import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import User from '#models/user'
import { deliverPasswordResets, resetHash } from '#services/admin_password_reset'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const originalFetch = globalThis.fetch
const password = 'Test-only-long-password-2026'
const newPassword = 'New-test-only-long-password-2026'
let cookie = ''
let csrf = ''
let action = 'admin_login'
let hostname = 'admin.test'
let mailStatus = 200
let emails: { text: string; to: string[] }[] = []
async function call(path: string, data?: unknown, overrides: Record<string, string> = {}) {
  const response = await fetch(`${origin}/api/admin/${path}`, {
    method: data ? 'POST' : 'GET',
    headers: {
      'Cookie': cookie,
      'Origin': origin,
      'Content-Type': 'application/json',
      'X-Admin-CSRF': csrf,
      ...overrides,
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  })
  const updated = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (updated) cookie = updated.split(';')[0]
  const body = (await response.json()) as { csrfToken?: string; message?: string }
  if (body.csrfToken) csrf = body.csrfToken
  return { status: response.status, body }
}
async function status(path: string, data?: unknown) {
  const result = await call(path, data)
  return result.status
}
async function forgot(email = 'admin@example.com') {
  return call('forgot-password', { email })
}
async function mailedToken() {
  await deliverPasswordResets()
  return emails.at(-1)!.text.match(/#token=([a-f0-9]{64})/)![1]
}
const resetData = (token: string) => ({
  token,
  password: newPassword,
  passwordConfirmation: newPassword,
})

test.group('Admin password recovery and CAPTCHA', (group) => {
  group.each.setup(async () => {
    if (!env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Separate test database required')
    cookie = ''
    csrf = ''
    action = 'admin_login'
    hostname = 'admin.test'
    emails = []
    mailStatus = 200
    env.set('TURNSTILE_ENABLED', false)
    env.set('TURNSTILE_SITE_KEY', 'admin-test-site-key')
    env.set('TURNSTILE_SECRET_KEY', 'admin-test-secret')
    env.set('TURNSTILE_HOSTNAMES', 'admin.test')
    env.set('ADMIN_PUBLIC_URL', 'https://admin.test')
    env.set('RESEND_API_KEY', 'test-no-real-emails')
    env.set('CONTACT_FROM', 'Admin <test@example.com>')
    await db.from('admin_password_resets').delete()
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('contact_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({ email: 'admin@example.com', password, fullName: 'Alina' })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
        return new Response(JSON.stringify({ success: true, hostname, action }), { status: 200 })
      if (url === 'https://api.resend.com/emails') {
        emails.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ id: 'mock-receipt' }), { status: mailStatus })
      }
      if (url.startsWith(origin + '/')) return originalFetch(input, init)
      throw new Error('Unexpected external request')
    }
    await call('session')
  })
  group.each.teardown(() => {
    globalThis.fetch = originalFetch
    env.set('TURNSTILE_ENABLED', false)
  })

  test('login requires a correct action, hostname and single-use CAPTCHA token', async ({
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    const data = { email: 'admin@example.com', password, turnstileToken: 'login-token' }
    assert.equal(await status('login', { ...data, turnstileToken: undefined }), 422)
    action = 'contact'
    assert.equal(await status('login', data), 422)
    action = 'admin_login'
    hostname = 'wrong.test'
    assert.equal(await status('login', data), 422)
    hostname = 'admin.test'
    assert.equal(await status('login', data), 200)
    assert.equal(await status('login', data), 422)
  })
  test('recovery and reset have separate CAPTCHA actions and fail closed', async ({ assert }) => {
    env.set('TURNSTILE_ENABLED', true)
    assert.equal(
      await status('forgot-password', {
        email: 'admin@example.com',
        turnstileToken: 'forgot-token',
      }),
      422
    )
    action = 'admin_forgot'
    assert.equal(
      await status('forgot-password', {
        email: 'admin@example.com',
        turnstileToken: 'forgot-token',
      }),
      202
    )
    const data = { ...resetData(await mailedToken()), turnstileToken: 'reset-token' }
    assert.equal(await status('reset-password', data), 422)
    action = 'admin_reset'
    env.set('TURNSTILE_SECRET_KEY', '')
    assert.equal(await status('reset-password', data), 503)
    env.set('TURNSTILE_SECRET_KEY', 'test-secret')
    assert.equal(await status('reset-password', data), 200)
  })
  test('unknown and regular accounts receive the same generic response without a mail', async ({
    assert,
  }) => {
    await User.create({ email: 'regular@example.com', password })
    const known = await forgot()
    assert.deepEqual(await forgot('unknown@example.com'), known)
    assert.deepEqual(await forgot('regular@example.com'), known)
    assert.equal(known.status, 202)
    const token = await mailedToken()
    assert.lengthOf(emails, 1)
    assert.deepEqual(emails[0].to, ['admin@example.com'])
    assert.include(emails[0].text, `https://admin.test/admin/reset-password.html#token=${token}`)
    const row = await db.from('admin_password_resets').firstOrFail()
    assert.equal(row.token_hash, resetHash(token))
    assert.isNull(row.delivery_token)
  })
  test('reset is single use, stores a hash, revokes old sessions and all sibling links', async ({
    assert,
  }) => {
    assert.equal(await status('login', { email: 'admin@example.com', password }), 200)
    const oldCookie = cookie
    await forgot()
    const token = await mailedToken()
    await forgot()
    const sibling = await mailedToken()
    assert.equal(await status('reset-password', resetData(token)), 200)
    cookie = oldCookie
    assert.equal(await status('dashboard'), 401)
    await call('session')
    assert.equal(await status('reset-password', resetData(token)), 400)
    assert.equal(await status('reset-password', resetData(sibling)), 400)
    assert.equal(await status('login', { email: 'admin@example.com', password }), 401)
    assert.equal(await status('login', { email: 'admin@example.com', password: newPassword }), 200)
    const row = await db.from('users').where('email', 'admin@example.com').firstOrFail()
    assert.notEqual(row.password, newPassword)
  })
  test('expired links, short passwords and mismatched confirmation cannot change credentials', async ({
    assert,
  }) => {
    await forgot()
    const token = await mailedToken()
    assert.equal(
      await status('reset-password', { token, password: 'short', passwordConfirmation: 'short' }),
      400
    )
    assert.equal(
      await status('reset-password', { ...resetData(token), passwordConfirmation: 'different' }),
      400
    )
    await db.from('admin_password_resets').update({ expires_at: new Date(Date.now() - 60000) })
    assert.equal(await status('reset-password', resetData(token)), 400)
    assert.equal(await status('login', { email: 'admin@example.com', password }), 200)
  })
  test('mail queue encrypts the token and retries without losing the reset request', async ({
    assert,
  }) => {
    await forgot()
    let row = await db.from('admin_password_resets').firstOrFail()
    assert.notMatch(row.delivery_token, /^[a-f0-9]{64}$/)
    mailStatus = 503
    await deliverPasswordResets()
    row = await db.from('admin_password_resets').firstOrFail()
    assert.equal(row.attempts, 1)
    assert.isNull(row.sent_at)
    assert.isNotNull(row.delivery_token)
    await db.from('admin_password_resets').update({ next_attempt_at: new Date(Date.now() - 1000) })
    mailStatus = 200
    const token = await mailedToken()
    row = await db.from('admin_password_resets').firstOrFail()
    assert.equal(row.attempts, 2)
    assert.equal(row.token_hash, resetHash(token))
    assert.isNull(row.delivery_token)
  })
  test('CSRF, rate limits and canonical origin protect recovery', async ({ assert }) => {
    const forged = await call(
      'forgot-password',
      { email: 'admin@example.com' },
      { Origin: 'https://evil.test' }
    )
    assert.equal(forged.status, 403)
    env.set('ADMIN_PUBLIC_URL', '')
    const unavailable = await forgot()
    assert.equal(unavailable.status, 503)
    env.set('ADMIN_PUBLIC_URL', 'https://admin.test')
    for (let i = 0; i < 4; i++) {
      const result = await forgot()
      assert.equal(result.status, 202)
    }
    const count = await db.from('admin_password_resets').count('* as total').first()
    assert.equal(Number(count?.total), 3)
    for (let i = 0; i < 5; i++) await forgot('unknown@example.com')
    const limited = await forgot()
    assert.equal(limited.status, 429)
  })
})
