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
  phone: '',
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
    env.set('CONTACT_FORM_ENABLED', true)
    env.set('CONTACT_FROM', 'Site Alina <contact@notify.example.com>')
    env.set('RESEND_API_KEY', 'test-local-no-real-delivery')
    deliveries = []
    providerFails = false
    globalThis.fetch = async (input, init) => {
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
    config.assertBody({ enabled: false })
    const response = await client.post('/api/contact').headers(headers).json(payload())
    response.assertStatus(503)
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
    assert.equal(row.notification_status, 'sent')
    assert.equal(deliveries[0].body.reply_to, data.email)
    assert.equal(deliveries[0].body.from, env.get('CONTACT_FROM'))
    assert.include(deliveries[0].body.subject, '[Site Alina]')
    assert.isUndefined(deliveries[0].body.html)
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
  test('limits submissions per client IP', async ({ client, assert }) => {
    for (let i = 0; i < 5; i++) {
      const response = await client.post('/api/contact').headers(headers).json(payload())
      response.assertStatus(201)
    }
    const sixth = await client.post('/api/contact').headers(headers).json(payload())
    sixth.assertStatus(429)
    assert.lengthOf(await db.from('contact_requests').select('id'), 5)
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
