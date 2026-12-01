import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import ContactAttachments from '#services/contact_attachments'

export function contactEnabled() {
  return Boolean(
    env.get('CONTACT_FORM_ENABLED') && env.get('RESEND_API_KEY') && env.get('CONTACT_FROM')
  )
}
export const topicLabels: Record<string, string> = {
  tattoo: 'Tatouage',
  permanent: 'Maquillage permanent',
  formation: 'Formation',
  other: 'Autre',
}
export default class ContactNotification {
  async deliver(id: string) {
    if (!contactEnabled()) return
    const claimed = await db
      .from('contact_requests')
      .where('id', id)
      .whereIn('notification_status', ['pending', 'failed'])
      .where('notification_attempts', '<', 5)
      .update({
        notification_status: 'sending',
        notification_claimed_at: new Date(),
        notification_attempts: db.raw('notification_attempts + 1'),
      })
    if (!claimed) return
    const row = await db.from('contact_requests').where('id', id).firstOrFail()
    try {
      const files = await db
        .from('contact_attachments')
        .where('contact_request_id', id)
        .orderBy('filename', 'asc')
      const attachments = await ContactAttachments.emailContent(files)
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
          to: [env.get('CONTACT_TO')],
          reply_to: row.email,
          ...(attachments.length ? { attachments } : {}),
          subject: `[Site Alina] Nouvelle demande — ${topicLabels[row.topic]}`,
          text: `Nouvelle demande reçue depuis le site Alina Tattoo Artiste.\n\nRéférence : ${id}\nPrénom : ${row.name}\nE-mail : ${row.email}\nTéléphone : ${row.phone || 'Non renseigné'}\nInstagram : ${row.instagram || 'Non renseigné'}\nSujet : ${topicLabels[row.topic]}\n\n${row.message}`,
        }),
      })
      if (!result.ok) throw new Error('Notification refused')
      const payload = (await result.json()) as { id?: string }
      if (!payload.id) throw new Error('Missing notification ID')
      await db.from('contact_requests').where('id', id).update({
        notification_status: 'sent',
        notification_id: payload.id,
        notified_at: new Date(),
      })
    } catch {
      // Persist the request; do not expose personal data or provider errors.
      await db.from('contact_requests').where('id', id).update({ notification_status: 'failed' })
    }
  }
  async retryPending() {
    if (!contactEnabled()) return
    await db
      .from('contact_requests')
      .where('notification_status', 'sending')
      .where('notification_claimed_at', '<', new Date(Date.now() - 5 * 60000))
      .where('created_at', '>', new Date(Date.now() - 23 * 3600000))
      .update({ notification_status: 'failed' })
    const rows = await db
      .from('contact_requests')
      .select('id')
      .whereIn('notification_status', ['pending', 'failed'])
      .where('notification_attempts', '<', 5)
      .where('created_at', '>', new Date(Date.now() - 23 * 3600000))
      .orderBy('created_at', 'asc')
      .limit(10)
    for (const row of rows) await this.deliver(row.id)
    await db.from('contact_rate_limits').where('expires_at', '<', new Date()).delete()
  }
}
