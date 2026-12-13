import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { readFile, readdir, rm } from 'node:fs/promises'
import sharp from 'sharp'
import app from '@adonisjs/core/services/app'
import { attachmentDirectory } from '#services/contact_attachments'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import ContactNotification from '#services/contact_notification'
import logger from '@adonisjs/core/services/logger'

const originalFetch = globalThis.fetch
let deliveries: { body: Record<string, any>; key: string | null }[] = []
let providerFails = false
let verification: Record<string, unknown> = {}
let verificationCalls = 0
let verificationFails = false
const headers = {
  'origin': 'http://contact.test',
  'x-forwarded-host': 'contact.test',
  'x-real-ip': '192.0.2.1',
  'x-requested-with': 'XMLHttpRequest',
}
const payload = () => ({
  requestId: randomUUID(),
  name: 'Test Client',
  contactMethod: 'email',
  privacyAccepted: 'on',
  email: 'client@example.com',
  topic: 'tattoo',
  message: 'Je souhaite discuter de mon projet floral.',
})

test.group('Contact form', (group) => {
  group.each.setup(async () => {
    if (!env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Contact tests require a separate _test database')
    if (!app.inTest) throw new Error('Attachment tests must run in the test environment')
    await rm(attachmentDirectory(), { recursive: true, force: true })
    await db.from('contact_requests').delete()
    await db.from('contact_rate_limits').delete()
    env.set('TURNSTILE_ENABLED', false)
    env.set('TURNSTILE_SITE_KEY', 'site-key-for-tests')
    env.set('TURNSTILE_SECRET_KEY', 'secret-for-tests')
    env.set('TURNSTILE_HOSTNAMES', 'contact.test')
    env.set('CONTACT_FORM_ENABLED', true)
    env.set('CONTACT_STORAGE_MAX_BYTES', 1024 ** 3)
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', 512 * 1024 ** 2)
    env.set('CONTACT_FROM', 'Site Alina <contact@notify.example.com>')
    env.set('CONTACT_TO', 'ilija.airdrop@gmail.com, alinastoronina@gmail.com')
    env.set('RESEND_API_KEY', 'test-local-no-real-delivery')
    deliveries = []
    providerFails = false
    verification = { success: true, hostname: 'contact.test', action: 'contact' }
    verificationCalls = 0
    verificationFails = false
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
        verificationCalls++
        if (verificationFails) throw new Error('Provider unavailable')
        return new Response(JSON.stringify(verification), { status: 200 })
      }
      if (String(input) !== 'https://api.resend.com/emails') return originalFetch(input, init)
      deliveries.push({
        body: JSON.parse(String(init?.body)),
        key: new Headers(init?.headers).get('Idempotency-Key'),
      })
      return new Response(
        JSON.stringify(providerFails ? { error: 'unavailable' } : { id: 'local-test-mail' }),
        { status: providerFails ? 503 : 200 }
      )
    }
  })
  group.each.teardown(async () => {
    globalThis.fetch = originalFetch
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('disabled configuration refuses submissions', async ({ client, assert }) => {
    env.set('CONTACT_FORM_ENABLED', false)
    const config = await client.get('/api/contact/config')
    config.assertBody({
      enabled: false,
      turnstile: { required: false, siteKey: 'site-key-for-tests' },
    })
    const response = await client.post('/api/contact').headers(headers).json(payload())
    response.assertStatus(503)
    assert.lengthOf(deliveries, 0)
  })
  test('Turnstile configuration exposes only its public key and fails closed if incomplete', async ({
    client,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    const ready = await client.get('/api/contact/config')
    ready.assertBody({
      enabled: true,
      turnstile: { required: true, siteKey: 'site-key-for-tests' },
    })
    env.set('TURNSTILE_SECRET_KEY', '')
    const config = await client.get('/api/contact/config')
    config.assertBody({ enabled: false, turnstile: { required: true, siteKey: null } })
    const blocked = await client.post('/api/contact').headers(headers).json(payload())
    blocked.assertStatus(503)
  })
  test('Turnstile blocks missing and oversized tokens before storage or email', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    for (const token of ['', 'a'.repeat(2049)]) {
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-turnstile-token': token })
        .json(payload())
      response.assertStatus(403)
    }
    assert.equal(verificationCalls, 0)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('Turnstile rejects failed, malformed, expired and wrong-host or wrong-action responses', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    for (const result of [
      { 'success': false, 'error-codes': ['timeout-or-duplicate'] },
      { success: true },
      { success: true, hostname: 'foreign.test', action: 'contact' },
      { success: true, hostname: 'contact.test', action: 'login' },
      { success: 'true', hostname: 'contact.test', action: 'contact' },
    ]) {
      verification = result
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-turnstile-token': 'invalid-token' })
        .json(payload())
      response.assertStatus(403)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('Turnstile provider errors block delivery without exposing secrets', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    verificationFails = true
    const response = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-turnstile-token': 'test-token' })
      .json(payload())
    response.assertStatus(503)
    assert.notInclude(JSON.stringify(response.body()), 'secret-for-tests')
    assert.lengthOf(deliveries, 0)
  })
  test('verified requests and retries with fresh tokens preserve request idempotency', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    const data = payload()
    for (const token of ['test-token-one', 'test-token-two']) {
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-turnstile-token': token })
        .json(data)
      response.assertStatus(201)
    }
    assert.equal(verificationCalls, 2)
    assert.lengthOf(await db.from('contact_requests').select('id'), 1)
    assert.lengthOf(deliveries, 1)
  })
  test('the same token cannot authorize two requests even if the provider accepts it twice', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    const first = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-turnstile-token': 'single-use-token' })
      .json(payload())
    first.assertStatus(201)
    const replay = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-turnstile-token': 'single-use-token' })
      .json(payload())
    replay.assertStatus(403)
    assert.lengthOf(await db.from('contact_requests').select('id'), 1)
    assert.lengthOf(deliveries, 1)
  })
  test('failed verification rejects a multipart request before attachment decoding', async ({
    client,
    assert,
  }) => {
    env.set('TURNSTILE_ENABLED', true)
    verification = { success: false }
    const response = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-turnstile-token': 'bad-token' })
      .fields(payload())
      .file('images', Buffer.from('not-an-image'), {
        filename: 'reference.jpg',
        contentType: 'image/jpeg',
      })
    response.assertStatus(403)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('persists a request and sends a fixed sender with customer Reply-To', async ({
    client,
    assert,
  }) => {
    const data = payload()
    const response = await client.post('/api/contact').headers(headers).json(data)
    response.assertStatus(201)
    const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(row.source, 'website-contact-form')
    assert.isNull(row.phone)
    assert.equal(row.contact_method, 'email')
    assert.equal(row.notification_status, 'sent')
    assert.equal(deliveries[0].body.reply_to, data.email)
    assert.equal(deliveries[0].body.from, env.get('CONTACT_FROM'))
    assert.deepEqual(deliveries[0].body.to, ['ilija.airdrop@gmail.com', 'alinastoronina@gmail.com'])
    assert.include(deliveries[0].body.subject, '[Site Alina]')
    assert.isUndefined(deliveries[0].body.html)
  })
  test('accepts WhatsApp as the only contact and requires privacy acknowledgement', async ({ client, assert }) => {
    const data = { ...payload(), contactMethod: 'whatsapp', phone: '+33612345678' }
    const { email, ...whatsapp } = data
    const missingPrivacy = { ...whatsapp, privacyAccepted: '' }
    const rejected = await client.post('/api/contact').headers(headers).json(missingPrivacy)
    rejected.assertStatus(422)
    const accepted = await client.post('/api/contact').headers(headers).json(whatsapp)
    accepted.assertStatus(201)
    const row = await db.from('contact_requests').where('id', whatsapp.requestId).firstOrFail()
    assert.equal(row.contact_method, 'whatsapp')
    assert.isNull(row.email)
    assert.equal(row.phone, whatsapp.phone)
    assert.isUndefined(deliveries.at(-1)!.body.reply_to)
  })
  test('phone is required and must be a possible international number', async ({
    client,
    assert,
  }) => {
    for (const phone of [undefined, '', '+33', '+33123', '0612345678', '+999123456789']) {
      const data: Record<string, unknown> = { ...payload(), contactMethod: 'whatsapp', phone }
      delete data.email
      if (phone === undefined) delete data.phone
      const response = await client.post('/api/contact').headers(headers).json(data)
      response.assertStatus(422)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('all required identity and message fields are checked independently', async ({
    client,
    assert,
  }) => {
    for (const [field, value] of [
      ['name', undefined],
      ['email', undefined],
      ['topic', undefined],
      ['message', undefined],
      ['name', '   '],
      ['message', '          '],
    ]) {
      const data: Record<string, unknown> = { ...payload() }
      if (value === undefined) delete data[field!]
      else data[field!] = value
      const response = await client.post('/api/contact').headers(headers).json(data)
      response.assertStatus(422)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('Instagram is optional and a supplied handle or profile URL reaches storage and email', async ({
    client,
    assert,
  }) => {
    for (const [index, instagram] of [
      '@client_test',
      'https://www.instagram.com/client_test/',
    ].entries()) {
      const { email, ...base } = payload()
      const data = { ...base, contactMethod: 'instagram', instagram }
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-real-ip': `192.0.2.${index + 1}` })
        .json(data)
      response.assertStatus(201)
      const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
      assert.equal(row.instagram, instagram)
      assert.include(deliveries.at(-1)!.body.text, `Instagram : ${instagram}`)
    }
  })
  test('rejects an oversized Instagram field before storing or sending', async ({
    client,
    assert,
  }) => {
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .json({ ...payload(), instagram: 'a'.repeat(255) })
    response.assertStatus(422)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('rejects invalid fields before storage', async ({ client, assert }) => {
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .json({ ...payload(), email: 'invalid', message: 'short', topic: 'unknown' })
    response.assertStatus(422)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('honeypot submissions do not create a message', async ({ client, assert }) => {
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .json({ ...payload(), website: 'spam.test' })
    response.assertStatus(201)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
  })
  test('rejects foreign origins and missing AJAX header', async ({ client }) => {
    const foreign = await client
      .post('/api/contact')
      .qs({ source: 'external' })
      .headers({ ...headers, origin: 'https://foreign.test' })
      .json(payload())
    foreign.assertStatus(403)
    const ordinary = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-requested-with': '' })
      .json(payload())
    ordinary.assertStatus(415)
  })
  test('retrying a request does not duplicate storage or email', async ({ client, assert }) => {
    const data = payload()
    for (let i = 0; i < 2; i++) {
      const response = await client.post('/api/contact').headers(headers).json(data)
      response.assertStatus(201)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 1)
    assert.lengthOf(deliveries, 1)
    const changed = await client
      .post('/api/contact')
      .headers(headers)
      .json({ ...data, message: 'Un autre projet avec le même identifiant.' })
    changed.assertStatus(409)
  })
  test('limits new submissions to three per hour per client IP', async ({ client, assert }) => {
    for (let i = 0; i < 3; i++) {
      const response = await client.post('/api/contact').headers(headers).json(payload())
      response.assertStatus(201)
    }
    const fourth = await client.post('/api/contact').headers(headers).json(payload())
    fourth.assertStatus(429)
    assert.lengthOf(await db.from('contact_requests').select('id'), 3)
  })
  test('caps all IPs together at fifty daily requests and duplicate retries do not consume quota', async ({
    client,
    assert,
  }) => {
    const first = payload()
    for (let index = 0; index < 50; index++) {
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-real-ip': `192.0.2.${index + 1}` })
        .json(index === 0 ? first : payload())
      response.assertStatus(201)
    }
    const blocked = await client
      .post('/api/contact')
      .headers({ ...headers, 'x-real-ip': '198.51.100.1' })
      .json(payload())
    blocked.assertStatus(429)
    assert.include(blocked.body().message, 'limite quotidienne')
    assert.isAbove(Number(blocked.header('retry-after')), 0)
    const duplicate = await client.post('/api/contact').headers(headers).json(first)
    duplicate.assertStatus(201)
    assert.lengthOf(await db.from('contact_requests').select('id'), 50)
    assert.lengthOf(deliveries, 50)
  })
  test('includes earlier requests today and admits only one concurrent request for the final daily slot', async ({
    client,
    assert,
  }) => {
    await db.table('contact_requests').multiInsert(
      Array.from({ length: 49 }, () => ({
        id: randomUUID(),
        payload_hash: 'seed',
        name: 'Existing Client',
        email: 'seed@example.com',
        phone: '+33612345678',
        topic: 'tattoo',
        message: 'Existing request for quota test',
        notification_status: 'sent',
      }))
    )
    const responses = await Promise.all(
      [1, 2].map((index) =>
        client
          .post('/api/contact')
          .headers({ ...headers, 'x-real-ip': `198.51.100.${index}` })
          .json(payload())
      )
    )
    assert.deepEqual(responses.map((response) => response.status()).sort(), [201, 429])
    assert.lengthOf(await db.from('contact_requests').select('id'), 50)
    assert.lengthOf(deliveries, 1)
  })
  test('mail outage keeps the request and retries with the same delivery key', async ({
    client,
    assert,
  }) => {
    providerFails = true
    const data = payload()
    const response = await client.post('/api/contact').headers(headers).json(data)
    response.assertStatus(201)
    const failed = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(failed.notification_status, 'failed')
    providerFails = false
    await db
      .from('contact_requests')
      .where('id', data.requestId)
      .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
    await new ContactNotification().retryPending()
    const sent = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(sent.notification_status, 'sent')
    assert.equal(deliveries[0].key, deliveries[1].key)
  })

  test('mail retries wait for increasing persistent intervals and stop after five attempts', async ({
    client,
    assert,
  }) => {
    providerFails = true
    const data = payload()
    const start = Date.now()
    const response = await client.post('/api/contact').headers(headers).json(data)
    response.assertStatus(201)
    const notification = new ContactNotification()
    const read = () => db.from('contact_requests').where('id', data.requestId).firstOrFail()
    let row = await read()
    assert.equal(row.notification_attempts, 1)
    assert.equal(row.notification_error_code, 'provider_http_503')
    assert.isAtLeast(new Date(row.notification_next_attempt_at).getTime(), start + 59000)
    await notification.retryPending()
    await notification.deliver(data.requestId)
    assert.lengthOf(deliveries, 1)

    for (const [index, minutes] of [5, 15, 60].entries()) {
      await db
        .from('contact_requests')
        .where('id', data.requestId)
        .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
      const before = Date.now()
      // Separate service instances model the persisted schedule surviving a restart.
      await new ContactNotification().retryPending()
      row = await read()
      assert.equal(row.notification_attempts, index + 2)
      assert.equal(row.notification_status, 'failed')
      const next = new Date(row.notification_next_attempt_at).getTime()
      assert.isAtLeast(next, before + minutes * 60000 - 1000)
      assert.isAtMost(next, Date.now() + minutes * 60000 + 1000)
      await notification.retryPending()
      assert.lengthOf(deliveries, index + 2)
    }
    await db
      .from('contact_requests')
      .where('id', data.requestId)
      .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
    await notification.retryPending()
    row = await read()
    assert.equal(row.notification_status, 'needs_attention')
    assert.equal(row.notification_stop_reason, 'attempts_exhausted')
    assert.equal(row.notification_attempts, 5)
    assert.isNull(row.notification_next_attempt_at)
    await notification.retryPending()
    await notification.deliver(data.requestId)
    assert.lengthOf(deliveries, 5)
    assert.equal(new Set(deliveries.map((item) => item.key)).size, 1)
    assert.deepEqual(deliveries[0].body, deliveries[4].body)
  })

  test('expired and interrupted notifications become actionable without unsafe late retries', async ({
    client,
    assert,
  }) => {
    providerFails = true
    const notification = new ContactNotification()
    const expired = payload()
    const exhausted = payload()
    const interrupted = payload()
    for (const data of [expired, exhausted, interrupted]) {
      const response = await client.post('/api/contact').headers(headers).json(data)
      response.assertStatus(201)
    }
    await db
      .from('contact_requests')
      .where('id', expired.requestId)
      .update({
        created_at: new Date(Date.now() - 24 * 3600000),
      })
    await db
      .from('contact_requests')
      .where('id', exhausted.requestId)
      .update({
        notification_status: 'sending',
        notification_attempts: 5,
        notification_claimed_at: new Date(Date.now() - 6 * 60000),
      })
    await db
      .from('contact_requests')
      .where('id', interrupted.requestId)
      .update({
        notification_status: 'sending',
        notification_attempts: 3,
        notification_claimed_at: new Date(Date.now() - 6 * 60000),
      })
    await notification.retryPending()
    const rows = await db.from('contact_requests').select('*')
    const row = (id: string) => rows.find((item) => item.id === id)!
    assert.equal(row(expired.requestId).notification_status, 'needs_attention')
    assert.equal(row(expired.requestId).notification_stop_reason, 'retry_window_expired')
    assert.equal(row(exhausted.requestId).notification_status, 'needs_attention')
    assert.equal(row(exhausted.requestId).notification_stop_reason, 'attempts_exhausted')
    assert.equal(row(exhausted.requestId).notification_error_code, 'worker_interrupted')
    assert.equal(row(interrupted.requestId).notification_status, 'failed')
    assert.equal(row(interrupted.requestId).notification_error_code, 'worker_interrupted')
    assert.isAbove(
      new Date(row(interrupted.requestId).notification_next_attempt_at).getTime(),
      Date.now()
    )
    assert.lengthOf(deliveries, 3)
  })

  test('successful retry clears error state and concurrent workers claim only once', async ({
    client,
    assert,
  }) => {
    providerFails = true
    const data = payload()
    const response = await client.post('/api/contact').headers(headers).json(data)
    response.assertStatus(201)
    providerFails = false
    await db
      .from('contact_requests')
      .where('id', data.requestId)
      .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
    await Promise.all([
      new ContactNotification().deliver(data.requestId),
      new ContactNotification().deliver(data.requestId),
    ])
    const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(row.notification_status, 'sent')
    assert.equal(row.notification_attempts, 2)
    assert.isNull(row.notification_error_code)
    assert.isNull(row.notification_stop_reason)
    assert.isNull(row.notification_next_attempt_at)
    assert.lengthOf(deliveries, 2)
  })

  test('provider errors record only safe technical codes without logging personal data', async ({
    client,
    assert,
  }) => {
    const data = payload()
    const warnings: unknown[] = []
    const warn = logger.warn
    const fetch = globalThis.fetch
    logger.warn = ((...args: unknown[]) => {
      warnings.push(args)
    }) as typeof logger.warn
    try {
      globalThis.fetch = async (input, init) => {
        if (String(input) !== 'https://api.resend.com/emails') return fetch(input, init)
        return new Response(
          JSON.stringify({ error: `Secret error ${data.email} ${data.message}` }),
          { status: 429 }
        )
      }
      const response = await client.post('/api/contact').headers(headers).json(data)
      response.assertStatus(201)
      let row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
      assert.equal(row.notification_error_code, 'provider_http_429')
      for (const [kind, code] of [
        ['TimeoutError', 'provider_timeout'],
        ['Error', 'provider_unreachable'],
        ['invalid', 'provider_invalid_response'],
      ]) {
        await db
          .from('contact_requests')
          .where('id', data.requestId)
          .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
        globalThis.fetch = async () => {
          if (kind === 'invalid') return new Response('null', { status: 200 })
          const error = new Error(`Sensitive details: ${data.email}`)
          error.name = kind!
          throw error
        }
        await new ContactNotification().deliver(data.requestId)
        row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
        assert.equal(row.notification_error_code, code)
      }
      const log = JSON.stringify(warnings)
      assert.include(log, 'provider_http_429')
      for (const secret of [
        data.name,
        data.email,
        data.message,
        data.requestId,
        'Sensitive details',
        'Secret error',
        'test-local-no-real-delivery',
      ]) {
        assert.notInclude(log, secret)
      }
    } finally {
      logger.warn = warn
      globalThis.fetch = fetch
    }
  })

  test('an interrupted worker finishing late cannot overwrite a recovered successful attempt', async ({
    client,
    assert,
  }) => {
    const data = payload()
    const fetch = globalThis.fetch
    let release!: (response: Response) => void
    let entered!: () => void
    const waiting = new Promise<void>((resolve) => {
      entered = resolve
    })
    let calls = 0
    globalThis.fetch = async (input, init) => {
      if (String(input) !== 'https://api.resend.com/emails') return fetch(input, init)
      calls++
      if (calls === 1) {
        entered()
        return new Promise<Response>((resolve) => {
          release = resolve
        })
      }
      return new Response(JSON.stringify({ id: 'recovered-mail' }), { status: 200 })
    }
    const submission = (async () => client.post('/api/contact').headers(headers).json(data))()
    try {
      await waiting
      await db
        .from('contact_requests')
        .where('id', data.requestId)
        .update({
          notification_claimed_at: new Date(Date.now() - 6 * 60000),
        })
      await new ContactNotification().retryPending()
      release(new Response('unavailable', { status: 503 }))
      const response = await submission
      response.assertStatus(201)
      const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
      assert.equal(calls, 2)
      assert.equal(row.notification_status, 'sent')
      assert.equal(row.notification_attempts, 2)
      assert.equal(row.notification_id, 'recovered-mail')
      assert.isNull(row.notification_error_code)
    } finally {
      release?.(new Response('unavailable', { status: 503 }))
      globalThis.fetch = fetch
    }
  })

  test('a missing private attachment records a technical error and preserves the request', async ({
    client,
    assert,
  }) => {
    providerFails = true
    const data = payload()
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#444444' },
    })
      .jpeg()
      .toBuffer()
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .fields(data)
      .file('images', image, 'reference.jpg')
    response.assertStatus(201)
    await rm(attachmentDirectory(), { recursive: true, force: true })
    await db
      .from('contact_requests')
      .where('id', data.requestId)
      .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
    await new ContactNotification().retryPending()
    const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(row.notification_error_code, 'attachment_unavailable')
    assert.equal(row.notification_status, 'failed')
    assert.equal(row.message, data.message)
    assert.lengthOf(deliveries, 1)
  })
  test('accepts multipart fields without an image', async ({ client }) => {
    const response = await client.post('/api/contact').headers(headers).fields(payload())
    response.assertStatus(201)
  })
  test('stores private normalized images and attaches them to email', async ({
    client,
    assert,
  }) => {
    const image = await sharp({
      create: { width: 2400, height: 1200, channels: 3, background: '#553366' },
    })
      .png()
      .withMetadata()
      .toBuffer()
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .fields(payload())
      .file('images', image, 'sketch.png')
    response.assertStatus(201)
    const rows = await db.from('contact_attachments').select('*')
    assert.lengthOf(rows, 1)
    const stored = await readFile(`${attachmentDirectory()}/${rows[0].storage_key}`)
    const metadata = await sharp(stored).metadata()
    assert.equal(metadata.format, 'jpeg')
    assert.equal(metadata.width, 1800)
    assert.isUndefined(metadata.exif)
    assert.equal(deliveries[0].body.attachments[0].content, stored.toString('base64'))
    assert.equal(deliveries[0].body.attachments[0].filename, 'reference-1.jpg')
  })
  test('attachment retries do not duplicate files or messages', async ({ client, assert }) => {
    const image = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#888888' },
    })
      .webp()
      .toBuffer()
    const data = payload()
    for (let i = 0; i < 2; i++) {
      const response = await client
        .post('/api/contact')
        .headers(headers)
        .fields(data)
        .file('images', image, 'image.webp')
      response.assertStatus(201)
    }
    assert.lengthOf(await db.from('contact_attachments').select('id'), 1)
    assert.lengthOf(await readdir(attachmentDirectory()), 1)
    assert.lengthOf(deliveries, 1)
  })
  test('full attachment storage rolls back the request and permits retry after capacity returns', async ({
    client,
    assert,
  }) => {
    const image = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#888888' },
    })
      .png()
      .toBuffer()
    const data = payload()
    const send = () =>
      client.post('/api/contact').headers(headers).fields(data).file('images', image, 'image.png')
    env.set('CONTACT_STORAGE_MAX_BYTES', 1)
    const blocked = await send()
    blocked.assertStatus(507)
    assert.equal(blocked.body().code, 'E_CONTACT_STORAGE')
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(await readdir(attachmentDirectory()), 0)
    assert.lengthOf(deliveries, 0)
    env.set('CONTACT_STORAGE_MAX_BYTES', 1024 ** 3)
    const accepted = await send()
    accepted.assertStatus(201)
    // An already accepted duplicate must still succeed when the quota is full.
    env.set('CONTACT_STORAGE_MAX_BYTES', 1)
    const duplicate = await send()
    duplicate.assertStatus(201)
    assert.lengthOf(deliveries, 1)
    assert.lengthOf(await readdir(attachmentDirectory()), 1)
  })
  test('low disk space rejects even a text-only request without losing a stored request', async ({
    client,
    assert,
  }) => {
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', Number.MAX_SAFE_INTEGER)
    const blocked = await client.post('/api/contact').headers(headers).json(payload())
    blocked.assertStatus(507)
    assert.equal(blocked.body().code, 'E_CONTACT_STORAGE')
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('accepts 10 MiB across three images and rejects one byte above the total limit', async ({
    client,
    assert,
  }) => {
    const jpeg = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#888888' },
    })
      .jpeg()
      .toBuffer()
    for (const extra of [0, 1]) {
      const request = client.post('/api/contact').headers(headers).fields(payload())
      const sizes = [4 * 1024 * 1024, 3 * 1024 * 1024, 3 * 1024 * 1024 + extra]
      for (const [index, size] of sizes.entries()) {
        const padded = Buffer.concat([jpeg, Buffer.alloc(size - jpeg.length)])
        request.file('images', padded, `reference-${index}.jpg`)
      }
      const response = await request
      response.assertStatus(extra ? 422 : 201)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 1)
    assert.lengthOf(deliveries, 1)
  })
  test('rejects more than three images without retaining files', async ({ client, assert }) => {
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#777777' },
    })
      .png()
      .toBuffer()
    const request = client.post('/api/contact').headers(headers).fields(payload())
    for (let i = 0; i < 4; i++) request.file('images', image, `image-${i}.png`)
    const response = await request
    response.assertStatus(422)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
  })
  test('rejects disguised non-images and oversized images', async ({ client, assert }) => {
    for (const file of [
      Buffer.from('<svg>not a photo</svg>'),
      Buffer.alloc(5 * 1024 * 1024 + 1, 65),
    ]) {
      const response = await client
        .post('/api/contact')
        .headers(headers)
        .fields(payload())
        .file('images', file, 'photo.jpg')
      response.assertStatus(422)
    }
    assert.lengthOf(await db.from('contact_attachments').select('id'), 0)
    assert.lengthOf(deliveries, 0)
  })
  test('rejects excessive decoded pixel count', async ({ client }) => {
    const image = await sharp({
      create: { width: 6000, height: 5000, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer()
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .fields(payload())
      .file('images', image, 'large.png')
    response.assertStatus(422)
  })
  test('mail retry retains identical attachments', async ({ client, assert }) => {
    providerFails = true
    const image = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#444444' },
    })
      .jpeg()
      .toBuffer()
    const data = payload()
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .fields(data)
      .file('images', image, 'ref.jpg')
    response.assertStatus(201)
    providerFails = false
    await db
      .from('contact_requests')
      .where('id', data.requestId)
      .update({ notification_next_attempt_at: new Date(Date.now() - 1000) })
    await new ContactNotification().retryPending()
    assert.deepEqual(deliveries[0].body.attachments, deliveries[1].body.attachments)
    assert.equal(deliveries[0].key, deliveries[1].key)
  })
  test('accepts three reference images', async ({ client, assert }) => {
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#666666' },
    })
      .png()
      .toBuffer()
    const request = client.post('/api/contact').headers(headers).fields(payload())
    for (let i = 0; i < 3; i++) request.file('images', image, `reference-${i}.png`)
    const response = await request
    response.assertStatus(201)
    assert.lengthOf(await db.from('contact_attachments').select('id'), 3)
    assert.lengthOf(deliveries[0].body.attachments, 3)
  })
  test('limits invalid upload attempts before further parsing', async ({ client, assert }) => {
    for (let i = 0; i < 20; i++) {
      const response = await client
        .post('/api/contact')
        .headers(headers)
        .json({ ...payload(), email: 'invalid' })
      response.assertStatus(422)
    }
    const response = await client.post('/api/contact').headers(headers).json(payload())
    response.assertStatus(429)
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
  })
  test('rejects unexpected and nested upload fields', async ({ client, assert }) => {
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#555555' },
    })
      .png()
      .toBuffer()
    for (const field of ['other', 'images[nested]']) {
      const response = await client
        .post('/api/contact')
        .headers(headers)
        .fields(payload())
        .file(field, image, 'ref.png')
      response.assertStatus(422)
    }
    assert.lengthOf(await db.from('contact_requests').select('id'), 0)
  })
})
