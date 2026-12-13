import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import Notifications, { telegramSettings } from '#services/telegram_notifications'
import { attachmentDirectory } from '#services/contact_attachments'

const originalFetch = globalThis.fetch
const originalWarn = logger.warn
const settings = [
  'TELEGRAM_ENABLED',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_IDS',
  'ADMIN_PUBLIC_URL',
  'CONTACT_FORM_ENABLED',
  'RESEND_API_KEY',
  'CONTACT_FROM',
  'TURNSTILE_ENABLED',
  'CONTACT_CLEANUP_ENABLED',
] as const
const saved = new Map(settings.map((key) => [key, env.get(key)]))
async function queuedCount(sent = false) {
  const query = db.from('telegram_notifications')
  if (sent) query.whereNotNull('sent_at')
  const row = await query.count('* as total').first()
  return Number(row?.total || 0)
}
const token = '123456789:TEST_TOKEN_NOT_REAL'
let calls: Record<string, any>[] = []
let logs: unknown[] = []
let telegramResponse = async () =>
  new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }))
async function request() {
  const row = { id: randomUUID(), topic: 'tattoo' }
  await db.transaction(async (trx) => {
    await trx.table('contact_requests').insert({
      ...row,
      name: 'Private Name',
      email: 'private@example.com',
      message: 'A private message',
      payload_hash: 'a'.repeat(64),
      notification_status: 'sent',
    })
    await new Notifications().received(trx, row)
  })
  return row
}

test.group('Telegram outbox', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    await db.from('telegram_notifications').delete()
    await db.from('contact_requests').delete()
    await db.from('contact_rate_limits').delete()
    await db.from('contact_cleanup_schedule').where('id', 1).update({ error_code: null })
    env.set('TELEGRAM_ENABLED', true)
    env.set('TELEGRAM_BOT_TOKEN', token)
    env.set('TELEGRAM_CHAT_IDS', '111,222')
    env.set('ADMIN_PUBLIC_URL', 'https://preview.example.com')
    env.set('CONTACT_CLEANUP_ENABLED', false)
    calls = []
    logs = []
    logger.warn = ((entry: unknown) => {
      logs.push(entry)
    }) as typeof logger.warn
    telegramResponse = async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }))
    globalThis.fetch = async (input, init) => {
      if (String(input).startsWith('https://api.telegram.org/')) {
        calls.push(JSON.parse(String(init?.body)))
        return telegramResponse()
      }
      if (String(input) === 'https://api.resend.com/emails')
        return new Response(JSON.stringify({ id: 'test-mail' }))
      return originalFetch(input, init)
    }
  })
  group.each.teardown(async () => {
    globalThis.fetch = originalFetch
    logger.warn = originalWarn
    for (const key of settings) env.set(key, saved.get(key) as never)
    await db.from('telegram_notifications').delete()
    await db.from('contact_requests').delete()
    await db.from('contact_rate_limits').delete()
    await db.from('contact_cleanup_schedule').where('id', 1).update({ error_code: null })
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('disabled or invalid settings enqueue nothing and never call Telegram', async ({
    assert,
  }) => {
    env.set('TELEGRAM_ENABLED', false)
    await request()
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 0, failed: 0 })
    env.set('TELEGRAM_ENABLED', true)
    env.set('TELEGRAM_CHAT_IDS', '111,unknown')
    assert.isFalse(telegramSettings().enabled)
    env.set('TELEGRAM_CHAT_IDS', '111')
    env.set('ADMIN_PUBLIC_URL', 'http://example.com')
    assert.isFalse(telegramSettings().enabled)
    assert.lengthOf(calls, 0)
    assert.equal(await queuedCount(), 0)
  })

  test('form persists one event per recipient, retries do not duplicate, Telegram is asynchronous', async ({
    client,
    assert,
  }) => {
    await mkdir(attachmentDirectory(), { recursive: true })
    env.set('CONTACT_FORM_ENABLED', true)
    env.set('RESEND_API_KEY', 'test-no-mail')
    env.set('CONTACT_FROM', 'test@example.com')
    env.set('TURNSTILE_ENABLED', false)
    const body = {
      requestId: randomUUID(),
      name: 'Private Client',
      contactMethod: 'email',
      privacyAccepted: 'on',
      email: 'private@example.com',
      topic: 'tattoo',
      message: 'Un projet floral confidentiel.',
    }
    const headers = {
      'origin': 'http://contact.test',
      'x-forwarded-host': 'contact.test',
      'x-real-ip': '192.0.2.1',
      'x-requested-with': 'XMLHttpRequest',
    }
    const accepted = await client.post('/api/contact').headers(headers).json(body)
    const retried = await client.post('/api/contact').headers(headers).json(body)
    accepted.assertStatus(201)
    retried.assertStatus(201)
    assert.lengthOf(calls, 0)
    assert.equal(await queuedCount(), 2)
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 2, failed: 0 })
    assert.deepEqual(calls.map((entry) => entry.chat_id).sort(), ['111', '222'])
    const payload = JSON.stringify(calls)
    assert.notInclude(payload, body.email)
    assert.notInclude(payload, body.message)
    assert.notInclude(payload, body.name)
    assert.equal(
      calls[0].reply_markup.inline_keyboard[0][0].url,
      `https://preview.example.com/admin/#request=${body.requestId}`
    )
  })

  test('rolled back intake leaves no Telegram event; deleted requests cascade out of the queue', async ({
    assert,
  }) => {
    try {
      await db.transaction(async (trx) => {
        const row = { id: randomUUID(), topic: 'tattoo' }
        await trx.table('contact_requests').insert({
          ...row,
          name: 'Name',
          email: 'test@example.com',
          message: 'Message',
          payload_hash: 'a'.repeat(64),
        })
        await new Notifications().received(trx, row)
        throw new Error('Rollback')
      })
    } catch {
      /* Expected rollback. */
    }
    assert.equal(await queuedCount(), 0)
    const row = await request()
    await db.from('contact_requests').where('id', row.id).delete()
    await new Notifications().deliverPending()
    assert.lengthOf(calls, 0)
  })

  test('successful deliveries remain sent across workers and repeated scans', async ({
    assert,
  }) => {
    await request()
    await Promise.all([new Notifications().deliverPending(), new Notifications().deliverPending()])
    await new Notifications().deliverPending()
    assert.lengthOf(calls, 2)
    assert.equal(await queuedCount(true), 2)
  })

  test('one blocked recipient does not block the other, retries honor Telegram retry_after', async ({
    assert,
  }) => {
    await request()
    telegramResponse = async () =>
      calls.at(-1)?.chat_id === '111'
        ? new Response(JSON.stringify({ ok: false, parameters: { retry_after: 120 } }), {
            status: 429,
          })
        : new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }))
    const start = Date.now()
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 1, failed: 1 })
    const pending = await db.from('telegram_notifications').where('chat_id', '111').firstOrFail()
    assert.isAtLeast(new Date(pending.next_attempt_at).getTime(), start + 119000)
    await new Notifications().deliverPending()
    assert.lengthOf(calls, 2)
    await db
      .from('telegram_notifications')
      .where('id', pending.id)
      .update({ next_attempt_at: new Date('2020-01-01T00:00:00Z') })
    telegramResponse = async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 2 } }))
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 1, failed: 0 })
    assert.lengthOf(calls, 3)
  })

  test('interrupted claims recover; removed recipients and expired notifications are not sent', async ({
    assert,
  }) => {
    await request()
    await db
      .from('telegram_notifications')
      .update({ claim_token: randomUUID(), claimed_at: new Date(Date.now() - 180000) })
    env.set('TELEGRAM_CHAT_IDS', '111')
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 1, failed: 0 })
    env.set('TELEGRAM_CHAT_IDS', '111,222')
    await db
      .from('telegram_notifications')
      .whereNull('sent_at')
      .update({ expires_at: new Date('2020-01-01T00:00:00Z') })
    await new Notifications().deliverPending()
    assert.lengthOf(calls, 1)
  })

  test('invalid provider response and token-bearing exceptions are retried without leaking secrets', async ({
    assert,
  }) => {
    await request()
    telegramResponse = async () => {
      throw new Error(`https://api.telegram.org/bot${token}/sendMessage private@example.com`)
    }
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 0, failed: 2 })
    assert.notInclude(JSON.stringify(logs), token)
    assert.notInclude(JSON.stringify(logs), 'private@example.com')
    await db
      .from('telegram_notifications')
      .update({ next_attempt_at: new Date('2020-01-01T00:00:00Z') })
    telegramResponse = async () => new Response(JSON.stringify({ ok: true }))
    assert.deepEqual(await new Notifications().deliverPending(), { sent: 0, failed: 2 })
    assert.equal(await queuedCount(true), 0)
  })

  test('email and cleanup alerts are deduplicated and never include private contents', async ({
    assert,
  }) => {
    const row = await request()
    await db.from('telegram_notifications').delete()
    await db
      .from('contact_requests')
      .where('id', row.id)
      .update({ notification_status: 'needs_attention' })
    env.set('CONTACT_CLEANUP_ENABLED', true)
    await db
      .from('contact_cleanup_schedule')
      .where('id', 1)
      .update({ last_attempt_day: '2026-12-06', error_code: 'cleanup_failed' })
    await new Notifications().collectAlerts()
    await new Notifications().collectAlerts()
    assert.equal(await queuedCount(), 4)
    await new Notifications().deliverPending()
    await new Notifications().deliverPending()
    assert.lengthOf(calls, 4)
    assert.notInclude(JSON.stringify(calls), 'private@example.com')
    assert.notInclude(JSON.stringify(calls), 'A private message')
  })
})
