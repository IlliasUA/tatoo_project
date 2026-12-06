import { createHash, randomBytes, randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import encryption from '@adonisjs/core/services/encryption'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'

export const resetHash = (token: string) => createHash('sha256').update(token).digest('hex')

export function resetOrigin() {
  try {
    const url = new URL(env.get('ADMIN_PUBLIC_URL') || '')
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    )
      return null
    return url.origin
  } catch {
    return null
  }
}

export async function queuePasswordReset(email: string) {
  const user = await db.from('users').where('email', email).where('is_admin', true).first()
  if (!user) return
  const token = randomBytes(32).toString('hex')
  await db.table('admin_password_resets').insert({
    id: randomUUID(),
    user_id: user.id,
    token_hash: resetHash(token),
    delivery_token: encryption.encrypt(token),
    expires_at: new Date(Date.now() + 30 * 60000),
    next_attempt_at: db.raw('CURRENT_TIMESTAMP'),
  })
}

// Persist mail before responding. Tokens stay encrypted until accepted by the mail provider.
export async function deliverPasswordResets() {
  await db.from('admin_password_resets').where('expires_at', '<=', new Date()).delete()
  const origin = resetOrigin()
  if (!origin || !env.get('RESEND_API_KEY') || !env.get('CONTACT_FROM')) return
  const rows = await db
    .from('admin_password_resets')
    .whereNull('sent_at')
    .whereNotNull('delivery_token')
    .where('attempts', '<', 3)
    .where('next_attempt_at', '<=', new Date())
    .where((query) =>
      query.whereNull('sending_at').orWhere('sending_at', '<', new Date(Date.now() - 60000))
    )
    .limit(10)
  for (const row of rows) {
    const claimed = await db
      .from('admin_password_resets')
      .where('id', row.id)
      .where('attempts', row.attempts)
      .update({
        attempts: row.attempts + 1,
        sending_at: new Date(),
        next_attempt_at: new Date(Date.now() + (row.attempts + 1) * 60000),
      })
    if (!claimed) continue
    let code = 'provider_unreachable'
    try {
      const user = await db.from('users').where('id', row.user_id).where('is_admin', true).first()
      const token = encryption.decrypt<string>(row.delivery_token)
      if (!user || !token) throw new Error('Unavailable account or token')
      const result = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Authorization': `Bearer ${env.get('RESEND_API_KEY')}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `admin-reset-${row.id}`,
        },
        body: JSON.stringify({
          from: env.get('CONTACT_FROM'),
          to: [user.email],
          subject: '[Alina] Réinitialiser votre mot de passe',
          text: `Pour choisir un nouveau mot de passe :\n${origin}/admin/reset-password.html#token=${token}\n\nCe lien est utilisable une seule fois pendant 30 minutes. Si vous n’avez pas demandé ce changement, ignorez cet e-mail.`,
        }),
      })
      code = `provider_http_${result.status}`
      if (!result.ok) throw new Error('Mail refused')
      const payload = (await result.json()) as { id?: string }
      code = 'provider_invalid_response'
      if (typeof payload.id !== 'string' || !payload.id) throw new Error('Missing receipt')
      await db
        .from('admin_password_resets')
        .where('id', row.id)
        .update({ sent_at: new Date(), delivery_token: null, sending_at: null })
    } catch {
      await db
        .from('admin_password_resets')
        .where('id', row.id)
        .update({ sending_at: null, ...(row.attempts >= 2 ? { delivery_token: null } : {}) })
      logger.warn({ event: 'admin_reset_mail_failed', code })
    }
  }
}
