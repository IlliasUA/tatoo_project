import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import type { HttpContext } from '@adonisjs/core/http'

export function csrfToken({ session }: HttpContext) {
  let token = session.get('admin_csrf') as string | undefined
  if (!token) {
    token = randomBytes(32).toString('hex')
    session.put('admin_csrf', token)
  }
  return token
}

export function validCsrf(ctx: HttpContext) {
  const expected = ctx.session.get('admin_csrf')
  const supplied = ctx.request.header('x-admin-csrf') || ''
  return (
    typeof expected === 'string' &&
    /^[a-f0-9]{64}$/.test(supplied) &&
    supplied.length === expected.length &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  )
}

export async function takeAttempt(scope: string, value: string, maximum: number) {
  const bucket = Math.floor(Date.now() / 900000)
  const key = createHmac('sha256', env.get('APP_KEY').release())
    .update(`admin:${scope}:${value}:${bucket}`)
    .digest('hex')
  await db.from('admin_rate_limits').where('expires_at', '<', new Date()).delete()
  return db.transaction(async (trx) => {
    await trx
      .table('admin_rate_limits')
      .insert({ key, attempts: 0, expires_at: new Date((bucket + 2) * 900000) })
      .onConflict('key')
      .merge({ key })
    return Boolean(
      await trx
        .from('admin_rate_limits')
        .where('key', key)
        .where('attempts', '<', maximum)
        .increment('attempts', 1)
    )
  })
}

export async function administrator(ctx: HttpContext) {
  const now = Date.now()
  const loggedAt = ctx.session.get('admin_login_at')
  const lastSeen = ctx.session.get('admin_last_seen_at', loggedAt)
  const persistent = ctx.session.get('admin_persistent') === true
  if (
    typeof loggedAt !== 'number' ||
    typeof lastSeen !== 'number' ||
    !Number.isFinite(loggedAt) ||
    !Number.isFinite(lastSeen) ||
    loggedAt > now ||
    lastSeen > now ||
    now - lastSeen > (persistent ? 30 * 86400000 : 2 * 3600000) ||
    (!persistent && now - loggedAt > 8 * 3600000)
  ) {
    ctx.session.clear()
    return null
  }
  const guard = ctx.auth.use('web')
  if (!(await guard.check()) || !guard.user) return null
  const role = await db.from('users').where('id', guard.user.id).where('is_admin', true).first()
  if (
    !role ||
    Number(role.admin_auth_version) !== Number(ctx.session.get('admin_auth_version') || 0)
  )
    return null
  ctx.session.put('admin_last_seen_at', now)
  return guard.user
}
