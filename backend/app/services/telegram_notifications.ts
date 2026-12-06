import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import logger from '@adonisjs/core/services/logger'
import { topicLabels } from '#services/contact_notification'

type Kind = 'request_received' | 'email_failed' | 'cleanup_failed' | 'test'
const retryDelays = [60, 300, 900, 3600, 21600]

export function telegramSettings() {
  const token = env.get('TELEGRAM_BOT_TOKEN') || ''
  const ids = (env.get('TELEGRAM_CHAT_IDS') || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  const chats = [...new Set(ids)]
  let adminUrl = ''
  try {
    const origin = new URL(env.get('ADMIN_PUBLIC_URL') || '')
    if (origin.protocol === 'https:' && !origin.username && !origin.password)
      adminUrl = new URL('/admin/', origin).href
  } catch {
    /* Invalid settings disable sending without breaking the public form. */
  }
  const enabled = Boolean(
    env.get('TELEGRAM_ENABLED') &&
    /^\d+:[A-Za-z0-9_-]+$/.test(token) &&
    chats.length &&
    chats.length <= 10 &&
    chats.every((id) => /^[1-9]\d{0,19}$/.test(id)) &&
    adminUrl
  )
  return { enabled, token, chats, adminUrl }
}

export default class TelegramNotifications {
  private async enqueue(
    kind: Kind,
    key: string,
    request?: { id: string; topic?: string },
    client: TransactionClientContract | typeof db = db,
    recipients = telegramSettings().chats
  ) {
    if (!telegramSettings().enabled) return
    for (const chat of recipients) {
      await client
        .table('telegram_notifications')
        .insert({
          id: randomUUID(),
          event_key: key,
          chat_id: chat,
          kind,
          request_id: request?.id || null,
          topic: request?.topic || null,
          expires_at: new Date(Date.now() + 7 * 86400000),
        })
        .onConflict(['event_key', 'chat_id'])
        .ignore()
    }
  }

  async received(client: TransactionClientContract, request: { id: string; topic: string }) {
    // The outbox and request commit together; retries of the form cannot add another event.
    await this.enqueue('request_received', `request:${request.id}`, request, client)
  }

  async enqueueTest() {
    if (!telegramSettings().enabled) throw new Error('Telegram is disabled or not configured')
    await this.enqueue('test', `test:${randomUUID()}`)
  }

  async collectAlerts() {
    const settings = telegramSettings()
    if (!settings.enabled) return
    for (const chat of settings.chats) {
      const stopped = await db
        .from('contact_requests')
        .select('id', 'topic')
        .where('notification_status', 'needs_attention')
        .whereNotExists((query) =>
          query
            .from('telegram_notifications')
            .where('chat_id', chat)
            .whereRaw("event_key = CONCAT('email:', contact_requests.id)")
        )
        .orderBy('created_at')
        .limit(20)
      for (const row of stopped)
        await this.enqueue('email_failed', `email:${row.id}`, row, db, [chat])
    }
    if (env.get('CONTACT_CLEANUP_ENABLED')) {
      const schedule = await db.from('contact_cleanup_schedule').where('id', 1).first()
      if (schedule?.error_code && /^\d{4}-\d{2}-\d{2}$/.test(schedule.last_attempt_day || ''))
        await this.enqueue('cleanup_failed', `cleanup:${schedule.last_attempt_day}`)
    }
    // Request-linked records follow the request's lifetime through their cascading foreign key.
    await db
      .from('telegram_notifications')
      .whereNull('request_id')
      .where('created_at', '<', new Date(Date.now() - 90 * 86400000))
      .delete()
  }

  async deliverPending() {
    const settings = telegramSettings()
    if (!settings.enabled) return { sent: 0, failed: 0 }
    const now = new Date()
    const stale = new Date(Date.now() - 120000)
    const eligible = () =>
      db
        .from('telegram_notifications')
        .whereNull('sent_at')
        .whereIn('chat_id', settings.chats)
        .where('expires_at', '>', now)
        .where('next_attempt_at', '<=', now)
        .where((query) => query.whereNull('claim_token').orWhere('claimed_at', '<', stale))
    // At most one message per chat per tick, leaving room below Telegram's per-chat rate limit.
    const candidates = await eligible()
      .select('id', 'chat_id')
      .orderBy('next_attempt_at')
      .limit(100)
    const chats = new Set<string>()
    let sent = 0
    let failed = 0
    for (const candidate of candidates) {
      if (chats.has(candidate.chat_id)) continue
      chats.add(candidate.chat_id)
      const claim = randomUUID()
      if (
        !(await eligible()
          .where('id', candidate.id)
          .update({
            claim_token: claim,
            claimed_at: now,
            attempts: db.raw('attempts + 1'),
          }))
      )
        continue
      const row = await db
        .from('telegram_notifications')
        .where('id', candidate.id)
        .where('claim_token', claim)
        .first()
      if (!row) continue
      const state = () =>
        db.from('telegram_notifications').where('id', row.id).where('claim_token', claim)
      let code = 'telegram_unreachable'
      let retryAfter = 0
      try {
        let text: string
        switch (row.kind as Kind) {
          case 'request_received':
            text = `📩 Новая заявка\nНомер: ${row.request_id}\nТема: ${topicLabels[row.topic] || 'Autre'}`
            break
          case 'email_failed':
            text = `⚠️ Письмо по заявке не отправлено после повторных попыток.\nЗаявка сохранена в админке.\nНомер: ${row.request_id}`
            break
          case 'cleanup_failed':
            text =
              '⚠️ Автоматическая очистка архива завершилась с ошибкой или частично. Требуется проверка разработчиком.'
            break
          case 'test':
            text = '✅ Alina: Telegram-уведомления подключены. Это проверочное сообщение.'
            break
          default:
            throw new Error('Unknown notification kind')
        }
        const result = await fetch(`https://api.telegram.org/bot${settings.token}/sendMessage`, {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: row.chat_id,
            text,
            link_preview_options: { is_disabled: true },
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: row.request_id ? 'Открыть заявку' : 'Открыть админку',
                    url: settings.adminUrl + (row.request_id ? `#request=${row.request_id}` : ''),
                  },
                ],
              ],
            },
          }),
        })
        code = `telegram_http_${result.status}`
        const body = (await result.json()) as {
          ok?: boolean
          result?: { message_id?: number }
          parameters?: { retry_after?: number }
        }
        if (typeof body.parameters?.retry_after === 'number')
          retryAfter = Math.min(86400, Math.max(1, body.parameters.retry_after))
        if (!result.ok || !body.ok || !Number.isInteger(body.result?.message_id))
          throw new Error('Telegram refused')
        code = 'delivery_state_unavailable'
        await state().update({
          sent_at: new Date(),
          claim_token: null,
          claimed_at: null,
          last_error: null,
        })
        sent++
      } catch {
        const delay = Math.max(
          retryAfter,
          retryDelays[Math.min(Number(row.attempts) - 1, retryDelays.length - 1)]
        )
        await state().update({
          claim_token: null,
          claimed_at: null,
          last_error: code,
          next_attempt_at: new Date(Date.now() + delay * 1000),
        })
        // Never log a thrown fetch error: its URL contains the bot token.
        logger.warn({ event: 'telegram_delivery_failed', code })
        failed++
      }
    }
    return { sent, failed }
  }
}
