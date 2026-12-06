import { createECDH, createHash, ECDH, randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import * as webpush from 'web-push'
import encryption from '@adonisjs/core/services/encryption'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import logger from '@adonisjs/core/services/logger'

export function pushSettings() {
  const publicKey = env.get('PUSH_VAPID_PUBLIC_KEY') || ''
  const privateKey = env.get('PUSH_VAPID_PRIVATE_KEY') || ''
  const subject = env.get('PUSH_VAPID_SUBJECT') || ''
  let valid = false
  try {
    const pair = createECDH('prime256v1')
    pair.setPrivateKey(Buffer.from(privateKey, 'base64url'))
    valid =
      pair.getPublicKey().equals(Buffer.from(publicKey, 'base64url')) &&
      /^mailto:[^\s@]+@[^\s@]+$/.test(subject)
  } catch {
    /* Missing or malformed keys keep notifications disabled. */
  }
  return { enabled: Boolean(env.get('PUSH_ENABLED') && valid), publicKey, privateKey, subject }
}

export function parsePushSubscription(value: unknown): webpush.PushSubscription | null {
  try {
    if (!value || typeof value !== 'object') return null
    const data = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    if (typeof data.endpoint !== 'string' || data.endpoint.length > 2048) return null
    const url = new URL(data.endpoint)
    // These are push-service endpoints, never arbitrary administrator-supplied HTTP URLs.
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !(
        url.hostname.endsWith('.push.apple.com') ||
        url.hostname === 'push.apple.com' ||
        url.hostname === 'fcm.googleapis.com' ||
        url.hostname === 'updates.push.services.mozilla.com'
      )
    )
      return null
    const { p256dh, auth } = data.keys || {}
    if (
      typeof p256dh !== 'string' ||
      typeof auth !== 'string' ||
      !/^[\w-]{87}={0,1}$/.test(p256dh) ||
      !/^[\w-]{22}={0,2}$/.test(auth) ||
      Buffer.from(auth, 'base64url').length !== 16
    )
      return null
    const key = Buffer.from(p256dh, 'base64url')
    if (key.length !== 65 || key[0] !== 4) return null
    ECDH.convertKey(key, 'prime256v1')
    return { endpoint: url.href, keys: { p256dh, auth } }
  } catch {
    return null
  }
}
export const pushEndpointHash = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex')

export default class AdminPush {
  constructor(private send: typeof webpush.sendNotification = webpush.sendNotification) {}

  async received(client: TransactionClientContract, requestId: string) {
    if (!pushSettings().enabled) return
    const subscriptions = await client
      .from('admin_push_subscriptions as s')
      .join('users as u', 'u.id', 's.user_id')
      .where('u.is_admin', true)
      .whereColumn('s.auth_version', 'u.admin_auth_version')
      .select('s.id')
    for (const subscription of subscriptions)
      await client
        .table('admin_push_notifications')
        .insert({
          id: randomUUID(),
          subscription_id: subscription.id,
          event_key: `request:${requestId}`,
          request_id: requestId,
          expires_at: new Date(Date.now() + 86400000),
        })
        .onConflict(['subscription_id', 'event_key'])
        .ignore()
  }

  async test(subscriptionId: string) {
    await db.table('admin_push_notifications').insert({
      id: randomUUID(),
      subscription_id: subscriptionId,
      event_key: `test:${randomUUID()}`,
      expires_at: new Date(Date.now() + 3600000),
    })
  }

  async deliverPending() {
    const settings = pushSettings()
    if (!settings.enabled) return { sent: 0, failed: 0 }
    const now = new Date()
    const eligible = () =>
      db
        .from('admin_push_notifications')
        .whereNull('sent_at')
        .where('expires_at', '>', now)
        .where('attempts', '<', 10)
        .where('next_attempt_at', '<=', now)
        .where((query) =>
          query.whereNull('claim_token').orWhere('claimed_at', '<', new Date(Date.now() - 120000))
        )
    // Remove revoked subscriptions before dispatch; password reset also changes auth_version.
    await db
      .from('admin_push_subscriptions')
      .whereNotExists((query) =>
        query
          .from('users')
          .whereColumn('users.id', 'admin_push_subscriptions.user_id')
          .where('is_admin', true)
          .whereColumn('users.admin_auth_version', 'admin_push_subscriptions.auth_version')
      )
      .delete()
    const candidates = await eligible().select('id').orderBy('next_attempt_at').limit(10)
    let sent = 0
    let failed = 0
    for (const item of candidates) {
      const claim = randomUUID()
      if (
        !(await eligible()
          .where('id', item.id)
          .update({
            claim_token: claim,
            claimed_at: now,
            attempts: db.raw('attempts + 1'),
          }))
      )
        continue
      const row = await db
        .from('admin_push_notifications as n')
        .join('admin_push_subscriptions as s', 's.id', 'n.subscription_id')
        .join('users as u', 'u.id', 's.user_id')
        .where('n.id', item.id)
        .where('n.claim_token', claim)
        .where('u.is_admin', true)
        .whereColumn('u.admin_auth_version', 's.auth_version')
        .select('n.*', 's.subscription')
        .first()
      if (!row) continue
      const state = () =>
        db.from('admin_push_notifications').where('id', row.id).where('claim_token', claim)
      try {
        const subscription = parsePushSubscription(
          encryption.decrypt<webpush.PushSubscription>(row.subscription)
        )
        if (!subscription) {
          await db.from('admin_push_subscriptions').where('id', row.subscription_id).delete()
          continue
        }
        await this.send(
          subscription,
          JSON.stringify(
            row.request_id ? { type: 'request', requestId: row.request_id } : { type: 'test' }
          ),
          {
            vapidDetails: {
              subject: settings.subject,
              publicKey: settings.publicKey,
              privateKey: settings.privateKey,
            },
            TTL: 86400,
            urgency: 'normal',
            timeout: 10000,
          }
        )
        await state().update({ sent_at: new Date(), claim_token: null, claimed_at: null })
        sent++
      } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode
        if (status === 404 || status === 410) {
          await db.from('admin_push_subscriptions').where('id', row.subscription_id).delete()
        } else {
          const delays = [60000, 300000, 900000, 3600000]
          const retryHeader = (error as { headers?: Record<string, unknown> })?.headers?.[
            'retry-after'
          ]
          let retry = 0
          if (typeof retryHeader === 'string') {
            retry = /^\d+$/.test(retryHeader)
              ? Number(retryHeader) * 1000
              : Date.parse(retryHeader) - Date.now()
            if (!Number.isFinite(retry)) retry = 0
          }
          const delay = Math.max(
            delays[Math.min(Number(row.attempts) - 1, 3)],
            Math.min(86400000, retry)
          )
          await state().update({
            claim_token: null,
            claimed_at: null,
            next_attempt_at: new Date(Date.now() + delay),
          })
        }
        // Exceptions can contain a private endpoint, payload or VAPID headers: never log them.
        logger.warn({ event: 'admin_push_delivery_failed', code: 'push_unavailable' })
        failed++
      }
    }
    await db
      .from('admin_push_notifications')
      .where('expires_at', '<', new Date(Date.now() - 7 * 86400000))
      .delete()
    return { sent, failed }
  }
}
