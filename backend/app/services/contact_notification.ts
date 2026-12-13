import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import ContactAttachments from '#services/contact_attachments'

const retryDelays = [1, 5, 15, 60].map((minutes) => minutes * 60000)
const retryWindow = 23 * 3600000

export function contactRecipients() {
  return [...new Set(env.get('CONTACT_TO').split(',').map((address) => address.trim().toLowerCase()))]
}

export function contactEnabled() {
  const recipients = contactRecipients()
  return Boolean(
    env.get('CONTACT_FORM_ENABLED') && env.get('RESEND_API_KEY') && env.get('CONTACT_FROM') &&
    recipients.length > 0 && recipients.length <= 10 &&
    recipients.every((address) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(address))
  )
}
export const topicLabels: Record<string, string> = {
  tattoo: 'Tatouage',
  permanent: 'Maquillage permanent',
  formation: 'Formation',
  other: 'Autre',
}
export default class ContactNotification {
  private async markStopped(id?: string) {
    const eligible = () => {
      const query = db
        .from('contact_requests')
        .whereIn('notification_status', ['pending', 'failed'])
      if (id) query.where('id', id)
      return query
    }
    for (const reason of ['attempts_exhausted', 'retry_window_expired'] as const) {
      const query = eligible()
      if (reason === 'attempts_exhausted') query.where('notification_attempts', '>=', 5)
      else query.where('created_at', '<=', new Date(Date.now() - retryWindow))
      const count = await query.update({
        notification_status: 'needs_attention',
        notification_stop_reason: reason,
        notification_next_attempt_at: null,
      })
      if (count) {
        logger.warn({ event: 'contact_notification_stopped', reason, count })
      }
    }
  }

  private async failed(
    row: { id: string; notification_attempts: number; created_at: Date },
    code: string,
    failedAt = new Date()
  ) {
    const attempts = Number(row.notification_attempts)
    const cutoff = new Date(row.created_at).getTime() + retryWindow
    const delay = retryDelays[attempts - 1]
    const next = delay === undefined ? null : new Date(failedAt.getTime() + delay)
    const reason =
      attempts >= 5
        ? 'attempts_exhausted'
        : !next || next.getTime() >= cutoff
          ? 'retry_window_expired'
          : null
    // The attempt number also fences off a worker whose expired claim was recovered.
    const changed = await db
      .from('contact_requests')
      .where('id', row.id)
      .where('notification_status', 'sending')
      .where('notification_attempts', attempts)
      .update({
        notification_status: reason ? 'needs_attention' : 'failed',
        notification_error_code: code,
        notification_stop_reason: reason,
        notification_next_attempt_at: reason ? null : next,
      })
    if (changed) {
      // Never pass exceptions, response bodies, request IDs or contact data to the logger.
      logger.warn({ event: 'contact_notification_failed', code, attempts, stopReason: reason })
    }
  }

  async deliver(id: string) {
    if (!contactEnabled()) return
    await this.markStopped(id)
    const claimed = await db
      .from('contact_requests')
      .where('id', id)
      .whereIn('notification_status', ['pending', 'failed'])
      .where('notification_attempts', '<', 5)
      .where('created_at', '>', new Date(Date.now() - retryWindow))
      .where((query) =>
        query
          .whereNull('notification_next_attempt_at')
          .orWhere('notification_next_attempt_at', '<=', new Date())
      )
      .update({
        notification_status: 'sending',
        notification_claimed_at: new Date(),
        notification_attempts: db.raw('notification_attempts + 1'),
      })
    if (!claimed) return
    const row = await db.from('contact_requests').where('id', id).firstOrFail()
    let code = 'attachment_unavailable'
    try {
      const files = await db
        .from('contact_attachments')
        .where('contact_request_id', id)
        .orderBy('filename', 'asc')
      const attachments = await ContactAttachments.emailContent(files)
      code = 'provider_unreachable'
      const result = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Authorization': `Bearer ${env.get('RESEND_API_KEY')}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `contact-${id}`,
        },
        body: JSON.stringify({
          from: env.get('CONTACT_FROM'),
          to: contactRecipients(),
          ...(row.email ? { reply_to: row.email } : {}),
          ...(attachments.length ? { attachments } : {}),
          subject: `[Site Alina] Nouvelle demande — ${topicLabels[row.topic]}`,
          text: `Nouvelle demande reçue depuis le site Alina Tattoo Artiste.\n\nRéférence : ${id}\nPrénom : ${row.name}\nContact souhaité : ${row.contact_method || 'Non renseigné'}\nE-mail : ${row.email || 'Non renseigné'}\nTéléphone : ${row.phone || 'Non renseigné'}\nInstagram : ${row.instagram || 'Non renseigné'}\nSujet : ${topicLabels[row.topic]}\n\n${row.message}`,
        }),
      })
      if (!result.ok) {
        code = `provider_http_${result.status}`
        throw new Error('Notification refused')
      }
      code = 'provider_invalid_response'
      const payload = (await result.json()) as { id?: string }
      if (!payload || typeof payload.id !== 'string' || !payload.id || payload.id.length > 100)
        throw new Error('Missing notification ID')
      code = 'delivery_state_unavailable'
      await db
        .from('contact_requests')
        .where('id', id)
        .where('notification_status', 'sending')
        .where('notification_attempts', row.notification_attempts)
        .update({
          notification_status: 'sent',
          notification_id: payload.id,
          notified_at: new Date(),
          notification_error_code: null,
          notification_stop_reason: null,
          notification_next_attempt_at: null,
        })
    } catch (error) {
      if (
        code === 'provider_unreachable' &&
        error instanceof Error &&
        error.name === 'TimeoutError'
      )
        code = 'provider_timeout'
      await this.failed(row, code)
    }
  }
  async retryPending() {
    if (!contactEnabled()) return
    const abandoned = await db
      .from('contact_requests')
      .select('id', 'notification_attempts', 'created_at', 'notification_claimed_at')
      .where('notification_status', 'sending')
      .where((query) =>
        query
          .whereNull('notification_claimed_at')
          .orWhere('notification_claimed_at', '<', new Date(Date.now() - 5 * 60000))
      )
      .limit(100)
    for (const row of abandoned) {
      await this.failed(
        row,
        'worker_interrupted',
        row.notification_claimed_at ? new Date(row.notification_claimed_at) : new Date()
      )
    }
    await this.markStopped()
    const rows = await db
      .from('contact_requests')
      .select('id')
      .whereIn('notification_status', ['pending', 'failed'])
      .where('notification_attempts', '<', 5)
      .where('created_at', '>', new Date(Date.now() - retryWindow))
      .where((query) =>
        query
          .whereNull('notification_next_attempt_at')
          .orWhere('notification_next_attempt_at', '<=', new Date())
      )
      .orderBy('created_at', 'asc')
      .limit(10)
    for (const row of rows) await this.deliver(row.id)
    await db.from('contact_rate_limits').where('expires_at', '<', new Date()).delete()
  }
}
