import env from '#start/env'
import { createHmac } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'

export function turnstileSettings() {
  const required = env.get('TURNSTILE_ENABLED') === true
  const siteKey = env.get('TURNSTILE_SITE_KEY') || ''
  const secret = env.get('TURNSTILE_SECRET_KEY') || ''
  const hostnames = (env.get('TURNSTILE_HOSTNAMES') || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
  // Cloudflare's public dummy keys must never enable protection in production.
  const dummy = /^[123]x0{10}/.test(siteKey) || /^[123]x0{10}/.test(secret)
  const configured = Boolean(
    siteKey && secret && hostnames.length && (!dummy || env.get('NODE_ENV') === 'test')
  )
  return { required, configured, siteKey, secret, hostnames }
}

export async function verifyContactTurnstile(
  token: string | undefined,
  remoteip: string,
  action = 'contact'
) {
  const settings = turnstileSettings()
  if (!settings.required) return 'accepted'
  if (!settings.configured) return 'unavailable'
  if (typeof token !== 'string' || !token || token.length > 2048) return 'rejected'
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: settings.secret, response: token, remoteip }),
    })
    if (!response.ok) return 'unavailable'
    const result = (await response.json()) as {
      success?: boolean
      hostname?: string
      action?: string
    }
    const valid =
      result.success === true &&
      typeof result.hostname === 'string' &&
      settings.hostnames.includes(result.hostname.toLowerCase()) &&
      result.action === action
    if (!valid) return 'rejected'
    // Siteverify replay detection is eventually consistent. Claim each verified token locally too.
    const key = createHmac('sha256', env.get('APP_KEY').release())
      .update(`turnstile:${token}`)
      .digest('hex')
    const claimed = await db.transaction(async (trx) => {
      await trx
        .table('contact_rate_limits')
        .insert({ key, attempts: 0, expires_at: new Date(Date.now() + 10 * 60000) })
        .onConflict('key')
        .ignore()
      return trx
        .from('contact_rate_limits')
        .where('key', key)
        .where('attempts', 0)
        .increment('attempts', 1)
    })
    return claimed ? 'accepted' : 'rejected'
  } catch {
    // Never log tokens, secret keys or a provider response containing visitor details.
    return 'unavailable'
  }
}
