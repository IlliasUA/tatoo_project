import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import env from '#start/env'
import { takeAttempt } from '#services/admin_security'
import { verifyContactTurnstile } from '#services/contact_turnstile'
import { queuePasswordReset, resetHash, resetOrigin } from '#services/admin_password_reset'

async function gate(ctx: HttpContext, action: string) {
  const ip = ctx.request.header('x-real-ip') || ctx.request.ip()
  if (!(await takeAttempt(action, ip, 10))) {
    ctx.response.header('Retry-After', '900')
    ctx.response.tooManyRequests({ message: 'Trop de tentatives. Réessayez dans 15 minutes.' })
    return false
  }
  const result = await verifyContactTurnstile(ctx.request.input('turnstileToken'), ip, action)
  if (result !== 'accepted') {
    ctx.response
      .status(result === 'unavailable' ? 503 : 422)
      .send({ message: 'Veuillez recommencer la vérification de sécurité.' })
    return false
  }
  return true
}

export default class AdminPasswordController {
  async forgot(ctx: HttpContext) {
    if (!(await gate(ctx, 'admin_forgot'))) return
    if (!resetOrigin() || !env.get('RESEND_API_KEY') || !env.get('CONTACT_FROM'))
      return ctx.response.serviceUnavailable({
        message: 'La récupération est temporairement indisponible.',
      })
    const email = ctx.request.input('email')
    if (
      typeof email !== 'string' ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    )
      return ctx.response.badRequest({ message: 'Indiquez une adresse e-mail valide.' })
    const normalized = email.trim().toLowerCase()
    // Same response, including when a known account has reached its mail limit.
    if (await takeAttempt('reset-account', normalized, 3)) await queuePasswordReset(normalized)
    return ctx.response.accepted({
      message:
        'Si cette adresse correspond à un compte administrateur, un lien de réinitialisation vous sera envoyé.',
    })
  }
  async reset(ctx: HttpContext) {
    if (!(await gate(ctx, 'admin_reset'))) return
    const token = ctx.request.input('token')
    const password = ctx.request.input('password')
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
      return ctx.response.badRequest({ message: 'Ce lien est invalide ou a expiré.' })
    if (
      typeof password !== 'string' ||
      password.length < 16 ||
      password.length > 256 ||
      password !== ctx.request.input('passwordConfirmation')
    )
      return ctx.response.badRequest({
        message: 'Utilisez au moins 16 caractères et confirmez le même mot de passe.',
      })
    const changed = await db.transaction(async (trx) => {
      // Serializes every reset for an account, including two distinct links.
      const candidate = await trx
        .from('admin_password_resets')
        .where('token_hash', resetHash(token))
        .first()
      if (!candidate) return false
      const account = await trx
        .from('users')
        .where('id', candidate.user_id)
        .where('is_admin', true)
        .forUpdate()
        .first()
      const row = await trx
        .from('admin_password_resets')
        .where('id', candidate.id)
        .where('expires_at', '>', new Date())
        .forUpdate()
        .first()
      if (!account || !row) return false
      const user = await User.findOrFail(account.id, { client: trx })
      user.password = password
      await user.save()
      await trx.from('users').where('id', account.id).increment('admin_auth_version', 1)
      await trx.from('admin_password_resets').where('user_id', account.id).delete()
      return true
    })
    if (!changed) return ctx.response.badRequest({ message: 'Ce lien est invalide ou a expiré.' })
    ctx.session.clear()
    ctx.session.regenerate()
    return { message: 'Mot de passe modifié. Reconnectez-vous avec votre nouveau mot de passe.' }
  }
}
