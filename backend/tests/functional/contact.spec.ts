import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { readFile, readdir, rm } from 'node:fs/promises'
import sharp from 'sharp'
import app from '@adonisjs/core/services/app'
import { attachmentDirectory } from '#services/contact_attachments'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import ContactNotification from '#services/contact_notification'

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
  email: 'client@example.com',
  phone: '+33612345678',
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
    env.set('CONTACT_FROM', 'Site Alina <contact@notify.example.com>')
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
    assert.equal(row.phone, data.phone)
    assert.include(deliveries[0].body.text, `Téléphone : ${data.phone}`)
    assert.equal(row.notification_status, 'sent')
    assert.equal(deliveries[0].body.reply_to, data.email)
    assert.equal(deliveries[0].body.from, env.get('CONTACT_FROM'))
    assert.include(deliveries[0].body.subject, '[Site Alina]')
    assert.isUndefined(deliveries[0].body.html)
  })
  test('phone is required and must be a possible international number', async ({
    client,
    assert,
  }) => {
    for (const phone of [undefined, '', '+33', '+33123', '0612345678', '+999123456789']) {
      const data: Record<string, unknown> = { ...payload(), phone }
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
      undefined,
      '',
      '@client_test',
      'https://www.instagram.com/client_test/',
    ].entries()) {
      const data = { ...payload(), ...(instagram !== undefined ? { instagram } : {}) }
      const response = await client
        .post('/api/contact')
        .headers({ ...headers, 'x-real-ip': `192.0.2.${index + 1}` })
        .json(data)
      response.assertStatus(201)
      const row = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
      assert.equal(row.instagram, instagram || null)
      assert.include(deliveries.at(-1)!.body.text, `Instagram : ${instagram || 'Non renseigné'}`)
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
  test('caps all IPs together at forty daily requests and duplicate retries do not consume quota', async ({
    client,
    assert,
  }) => {
    const first = payload()
    for (let index = 0; index < 40; index++) {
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
    assert.lengthOf(await db.from('contact_requests').select('id'), 40)
    assert.lengthOf(deliveries, 40)
  })
  test('includes earlier requests today and admits only one concurrent request for the final daily slot', async ({
    client,
    assert,
  }) => {
    await db.table('contact_requests').multiInsert(
      Array.from({ length: 39 }, () => ({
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
    assert.lengthOf(await db.from('contact_requests').select('id'), 40)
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
    await new ContactNotification().retryPending()
    const sent = await db.from('contact_requests').where('id', data.requestId).firstOrFail()
    assert.equal(sent.notification_status, 'sent')
    assert.equal(deliveries[0].key, deliveries[1].key)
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
    const response = await client
      .post('/api/contact')
      .headers(headers)
      .fields(payload())
      .file('images', image, 'ref.jpg')
    response.assertStatus(201)
    providerFails = false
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
