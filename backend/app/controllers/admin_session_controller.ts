import type { HttpContext } from '@adonisjs/core/http'
import User from '#models/user'
import db from '@adonisjs/lucid/services/db'
import { administrator, csrfToken, takeAttempt } from '#services/admin_security'
import { DateTime } from 'luxon'
import { turnstileSettings, verifyContactTurnstile } from '#services/contact_turnstile'
import { analyticsStatistics, excludeAdminAnalytics } from '#services/site_analytics'
import { pushEndpointHash } from '#services/admin_push'
import { annualAnalytics } from '#services/annual_analytics'

const identity = (user: User) => ({ name: user.fullName || 'Administrateur' })

export default class AdminSessionController {
  async annualStatistics(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    const now = DateTime.now().setZone('Europe/Paris')
    const year = ctx.request.input('year', String(now.year))
    const environment = ctx.request.input('environment', 'production')
    if (
      typeof year !== 'string' ||
      !/^\d{4}$/.test(year) ||
      Number(year) < now.startOf('month').minus({ months: 12 }).year ||
      Number(year) > now.year ||
      !['production', 'preview'].includes(environment)
    )
      return ctx.response.badRequest({ message: 'Année incorrecte.' })
    return annualAnalytics(Number(year), environment, now)
  }

  async statistics(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    const period = ctx.request.input('period', '30')
    if (!['1', '7', '30', 'all', 'custom'].includes(period))
      return ctx.response.badRequest({ message: 'Période incorrecte.' })
    const today = DateTime.now().setZone('Europe/Paris').startOf('day')
    const from = ctx.request.input('from', '')
    const to = ctx.request.input('to', '')
    if (period === 'custom' && (typeof from !== 'string' || typeof to !== 'string'))
      return ctx.response.badRequest({ message: 'Période incorrecte.' })
    const start =
      period === 'custom'
        ? DateTime.fromISO(from, { zone: 'Europe/Paris' })
        : today.minus({ days: period === 'all' ? 0 : Number(period) - 1 })
    const end = period === 'custom' ? DateTime.fromISO(to, { zone: 'Europe/Paris' }) : today
    const earliest = today.startOf('month').minus({ months: 12 })
    if (
      period === 'custom' &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(from) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
        !start.isValid ||
        !end.isValid ||
        start > end ||
        end > today ||
        start < earliest)
    )
      return ctx.response.badRequest({ message: 'Période incorrecte.' })

    const count = await db
      .from('contact_requests')
      .whereNull('read_at')
      .whereNull('archived_at')
      .count('* as total')
      .first()
    const environment = ctx.request.input('environment', 'production')
    if (!['production', 'preview'].includes(environment))
      return ctx.response.badRequest({ message: 'Environnement incorrect.' })
    const result = await analyticsStatistics(
      period,
      environment,
      period === 'custom' ? { from, to } : undefined
    )
    const days = Math.round(end.diff(start, 'days').days) + 1
    const previousEnd = start.minus({ days: 1 })
    const previousStart = previousEnd.minus({ days: days - 1 })
    const previous =
      period !== 'all' && previousStart >= earliest
        ? await analyticsStatistics('custom', environment, {
            from: previousStart.toISODate()!,
            to: previousEnd.toISODate()!,
          })
        : null
    return {
      ...result,
      requests: Number(count?.total || 0),
      previous: previous
        ? {
            hourly: previous.hourly,
            visits: previous.visits,
            uniqueVisitors: previous.uniqueVisitors,
            pageViews: previous.pageViews,
            chart: previous.chart,
            uniqueChart: previous.uniqueChart,
            pageViewsChart: previous.pageViewsChart,
            from: previousStart.toISODate(),
            to: previousEnd.toISODate(),
          }
        : null,
    }
  }

  async show(ctx: HttpContext) {
    const user = await administrator(ctx)
    if (user) excludeAdminAnalytics(ctx)
    const settings = turnstileSettings()
    return {
      csrfToken: csrfToken(ctx),
      user: user ? identity(user) : null,
      turnstile: { required: settings.required, siteKey: settings.siteKey },
    }
  }

  async login(ctx: HttpContext) {
    const email = ctx.request.input('email')
    const password = ctx.request.input('password')
    const sessionOnly = ctx.request.input('sessionOnly', false)
    if (
      typeof sessionOnly !== 'boolean' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.length > 254 ||
      password.length > 256 ||
      !email.trim() ||
      !password
    ) {
      return ctx.response.badRequest({ message: 'Indiquez votre e-mail et votre mot de passe.' })
    }
    const normalizedEmail = email.trim().toLowerCase()
    const ip = ctx.request.header('x-real-ip') || ctx.request.ip()
    if (
      !(await takeAttempt('login-ip', ip, 10)) ||
      !(await takeAttempt('login-account', normalizedEmail, 5))
    ) {
      ctx.response.header('Retry-After', '900')
      return ctx.response.tooManyRequests({
        message: 'Trop de tentatives. Réessayez dans 15 minutes.',
      })
    }
    const verified = await verifyContactTurnstile(
      ctx.request.input('turnstileToken'),
      ip,
      'admin_login'
    )
    if (verified !== 'accepted')
      return ctx.response
        .status(verified === 'unavailable' ? 503 : 422)
        .send({ message: 'Veuillez recommencer la vérification de sécurité.' })
    let user: User
    try {
      user = await User.verifyCredentials(normalizedEmail, password)
    } catch (error) {
      if ((error as { code?: string }).code !== 'E_INVALID_CREDENTIALS') throw error
      return ctx.response.unauthorized({ message: 'E-mail ou mot de passe incorrect.' })
    }
    // A regular user account must never grant administrative access.
    const role = await db.from('users').where('id', user.id).where('is_admin', true).first()
    if (!role) {
      return ctx.response.unauthorized({ message: 'E-mail ou mot de passe incorrect.' })
    }
    ctx.session.clear()
    ctx.session.regenerate()
    await ctx.auth.use('web').login(user)
    ctx.session.put('admin_login_at', Date.now())
    ctx.session.put('admin_last_seen_at', Date.now())
    ctx.session.put('admin_persistent', !sessionOnly)
    ctx.session.put('admin_auth_version', Number(role.admin_auth_version))
    excludeAdminAnalytics(ctx)
    return { user: identity(user), csrfToken: csrfToken(ctx) }
  }

  async logout(ctx: HttpContext) {
    const endpoint = ctx.request.input('pushEndpoint')
    if (typeof endpoint === 'string' && endpoint.length <= 2048) {
      const user = await administrator(ctx)
      if (user)
        await db
          .from('admin_push_subscriptions')
          .where('user_id', user.id)
          .where('endpoint_hash', pushEndpointHash(endpoint))
          .delete()
    }
    await ctx.auth.use('web').logout()
    ctx.session.clear()
    ctx.session.regenerate()
    return { user: null }
  }

  async dashboard(ctx: HttpContext) {
    const user = await administrator(ctx)
    if (!user)
      return ctx.response.unauthorized({ message: 'Connectez-vous pour accéder au cabinet.' })
    return { user: identity(user), sections: ['requests', 'gallery'] }
  }
}
