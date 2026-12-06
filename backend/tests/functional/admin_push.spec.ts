import { test } from '@japa/runner'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import * as webpush from 'web-push'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import app from '@adonisjs/core/services/app'
import User from '#models/user'
import AdminPush, { parsePushSubscription, pushSettings } from '#services/admin_push'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const password = 'Test-Only-Push-Password-12345!'
const keys = webpush.generateVAPIDKeys()
const browserKey = createECDH('prime256v1')
browserKey.generateKeys()
const subscription = (suffix = randomUUID()) => ({
  endpoint: `https://web.push.apple.com/${suffix}`,
  keys: {
    p256dh: browserKey.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  },
})
let cookie = ''
let csrf = ''
let admin: User
let calls: { subscription: webpush.PushSubscription; payload: unknown }[] = []
const success: typeof webpush.sendNotification = async (target, payload) => {
  calls.push({ subscription: target, payload: JSON.parse(String(payload)) })
  return { statusCode: 201, body: '', headers: {} }
}
const saved = {
  enabled: env.get('PUSH_ENABLED'),
  public: env.get('PUSH_VAPID_PUBLIC_KEY'),
  private: env.get('PUSH_VAPID_PRIVATE_KEY'),
  subject: env.get('PUSH_VAPID_SUBJECT'),
  turnstile: env.get('TURNSTILE_ENABLED'),
}
async function call(
  path: string,
  method = 'GET',
  body?: unknown,
  token = csrf,
  requestOrigin = origin
) {
  const response = await fetch(`${origin}/api/admin/${path}`, {
    method,
    headers: {
      'Cookie': cookie,
      'Origin': requestOrigin,
      'Content-Type': 'application/json',
      'X-Admin-CSRF': token,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const nextCookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (nextCookie) cookie = nextCookie.split(';')[0]
  return response
}
async function store(target = subscription()) {
  const response = await call('push/subscribe', 'POST', { subscription: target })
  if (response.status !== 200) throw new Error('Test subscription refused')
  return target
}
async function receive() {
  const id = randomUUID()
  await db.transaction(async (trx) => {
    await trx.table('contact_requests').insert({
      id,
      payload_hash: 'a'.repeat(64),
      name: 'Private name',
      email: 'private@example.com',
      message: 'A private message',
      topic: 'tattoo',
    })
    await new AdminPush().received(trx, id)
    await new AdminPush().received(trx, id)
  })
  return id
}
async function queueCount() {
  const row = await db.from('admin_push_notifications').count('* as total').first()
  return Number(row?.total || 0)
}

test.group('Installed admin Web Push', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    await db.from('admin_push_subscriptions').delete()
    await db.from('contact_requests').delete()
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').where('email', 'push-admin@example.com').delete()
    admin = await User.create({ email: 'push-admin@example.com', fullName: 'Alina', password })
    await db.from('users').where('id', admin.id).update({ is_admin: true })
    env.set('TURNSTILE_ENABLED', false)
    env.set('PUSH_ENABLED', true)
    env.set('PUSH_VAPID_PUBLIC_KEY', keys.publicKey)
    env.set('PUSH_VAPID_PRIVATE_KEY', keys.privateKey)
    env.set('PUSH_VAPID_SUBJECT', 'mailto:test@example.com')
    cookie = ''
    csrf = ''
    calls = []
    const bootstrap = await call('session')
    const session = (await bootstrap.json()) as { csrfToken: string }
    csrf = session.csrfToken
    const login = await call('login', 'POST', { email: admin.email, password })
    const loggedIn = (await login.json()) as { csrfToken: string }
    if (login.status !== 200) throw new Error('Test login failed')
    csrf = loggedIn.csrfToken
  })
  group.each.teardown(async () => {
    env.set('PUSH_ENABLED', saved.enabled as never)
    env.set('PUSH_VAPID_PUBLIC_KEY', saved.public as never)
    env.set('PUSH_VAPID_PRIVATE_KEY', saved.private as never)
    env.set('PUSH_VAPID_SUBJECT', saved.subject as never)
    env.set('TURNSTILE_ENABLED', saved.turnstile as never)
    await db.from('admin_push_subscriptions').delete()
    await db.from('contact_requests').delete()
    await db.from('sessions').delete()
    await db.from('users').where('email', 'push-admin@example.com').delete()
  })

  test('only authorized admins see the public key; private VAPID key is never returned', async ({
    assert,
  }) => {
    const response = await call('push/config')
    const config = await response.json()
    assert.deepEqual(config, { enabled: true, publicKey: keys.publicKey })
    assert.notInclude(JSON.stringify(config), keys.privateKey)
    cookie = ''
    const guest = await call('push/config')
    assert.equal(guest.status, 401)
  })

  test('CSRF, origin, push endpoint allowlist and EC keys are validated before storage', async ({
    assert,
  }) => {
    const target = subscription()
    const csrfDenied = await call('push/subscribe', 'POST', { subscription: target }, 'wrong')
    assert.equal(csrfDenied.status, 403)
    const originDenied = await call(
      'push/subscribe',
      'POST',
      { subscription: target },
      csrf,
      'https://other.example'
    )
    assert.equal(originDenied.status, 403)
    for (const endpoint of [
      'http://127.0.0.1/',
      'https://127.0.0.1/',
      'https://web.push.apple.com.evil.example/',
      'https://web.push.apple.com:444/',
    ]) {
      const denied = await call('push/subscribe', 'POST', { subscription: { ...target, endpoint } })
      assert.equal(denied.status, 422)
    }
    assert.isNull(
      parsePushSubscription({ ...target, keys: { p256dh: 'a'.repeat(87), auth: 'a'.repeat(22) } })
    )
    assert.isNotNull(
      parsePushSubscription({ ...target, endpoint: 'https://fcm.googleapis.com/fcm/send/test' })
    )
  })

  test('subscription is encrypted, repeated enabling updates one record and the queue is idempotent', async ({
    assert,
  }) => {
    const target = await store()
    await store(target)
    const rows = await db.from('admin_push_subscriptions')
    assert.lengthOf(rows, 1)
    assert.notInclude(rows[0].subscription, target.endpoint)
    assert.notInclude(rows[0].subscription, target.keys.auth)
    const id = await receive()
    assert.equal(await queueCount(), 1)
    const result = await new AdminPush(success).deliverPending()
    assert.deepEqual(result, { sent: 1, failed: 0 })
    assert.deepEqual(calls[0].payload, { type: 'request', requestId: id })
    assert.notInclude(JSON.stringify(calls[0].payload), 'private@example.com')
    await new AdminPush(success).deliverPending()
    assert.lengthOf(calls, 1)
  })

  test('expired endpoints are removed and failed deliveries retain their own retries', async ({
    assert,
  }) => {
    await store()
    await receive()
    const gone: typeof webpush.sendNotification = async () => {
      throw { statusCode: 410 }
    }
    assert.deepEqual(await new AdminPush(gone).deliverPending(), { sent: 0, failed: 1 })
    assert.equal(await queueCount(), 0)
    await store()
    await receive()
    const limited: typeof webpush.sendNotification = async () => {
      throw { statusCode: 429, headers: { 'retry-after': '120' } }
    }
    const start = Date.now()
    await new AdminPush(limited).deliverPending()
    const row = await db.from('admin_push_notifications').firstOrFail()
    assert.isAtLeast(new Date(row.next_attempt_at).getTime(), start + 119000)
    await new AdminPush(success).deliverPending()
    assert.lengthOf(calls, 0)
    await db.from('admin_push_notifications').update({ next_attempt_at: new Date('2020-01-01') })
    await new AdminPush(success).deliverPending()
    assert.lengthOf(calls, 1)
  })

  test('revoked roles and changed password versions stop notifications and subscription API access', async ({
    assert,
  }) => {
    await store()
    await receive()
    await db.from('users').where('id', admin.id).increment('admin_auth_version', 1)
    await new AdminPush(success).deliverPending()
    assert.lengthOf(calls, 0)
    assert.equal(await queueCount(), 0)
    const rejected = await call('push/subscribe', 'POST', { subscription: subscription() })
    assert.equal(rejected.status, 401)
  })

  test('logout removes only this device and its pending events', async ({ assert }) => {
    const target = await store()
    await store()
    await receive()
    const logout = await call('logout', 'POST', { pushEndpoint: target.endpoint })
    assert.equal(logout.status, 200)
    const remaining = await db.from('admin_push_subscriptions')
    assert.lengthOf(remaining, 1)
    assert.equal(await queueCount(), 1)
  })

  test('disabling and request deletion remove pending events without changing Telegram or email', async ({
    assert,
  }) => {
    const target = await store()
    const id = await receive()
    const disabled = await call('push/unsubscribe', 'POST', { endpoint: target.endpoint })
    assert.equal(disabled.status, 200)
    assert.equal(await queueCount(), 0)
    const request = await db.from('contact_requests').where('id', id).firstOrFail()
    assert.equal(request.notification_status, 'pending')
    await store()
    const another = await receive()
    await db.from('contact_requests').where('id', another).delete()
    await new AdminPush(success).deliverPending()
    assert.lengthOf(calls, 0)
  })

  test('concurrent workers claim once; stale claims recover, and disabled settings send nothing', async ({
    assert,
  }) => {
    await store()
    await receive()
    await db
      .from('admin_push_notifications')
      .update({ claim_token: randomUUID(), claimed_at: new Date(Date.now() - 180000) })
    await Promise.all([
      new AdminPush(success).deliverPending(),
      new AdminPush(success).deliverPending(),
    ])
    assert.lengthOf(calls, 1)
    env.set('PUSH_VAPID_PRIVATE_KEY', 'invalid')
    assert.isFalse(pushSettings().enabled)
    assert.deepEqual(await new AdminPush(success).deliverPending(), { sent: 0, failed: 0 })
  })

  test('test notifications require an owned subscription and are rate limited', async ({
    assert,
  }) => {
    const target = await store()
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await call('push/test', 'POST', { endpoint: target.endpoint })
      assert.equal(response.status, attempt < 3 ? 200 : 429)
    }
    const missing = await call('push/test', 'POST', {
      endpoint: 'https://web.push.apple.com/unowned',
    })
    assert.equal(missing.status, 404)
  })
})
