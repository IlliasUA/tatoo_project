import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import {
  analyticsConsent,
  analyticsEnvironment,
  ensureVisitorCookie,
  forgetVisitorCookie,
} from '#services/site_analytics'
import { takeAttempt } from '#services/admin_security'

export default class AnalyticsGuardMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (!ctx.request.url().startsWith('/api/analytics/')) return next()
    ctx.response.header('Cache-Control', 'no-store')
    const host = (ctx.request.header('x-forwarded-host') || ctx.request.header('host') || '')
      .toLowerCase()
      .split(':')[0]
    const environment = analyticsEnvironment(host)
    const excluded = ctx.request.cookie('alina_analytics_admin') === 'excluded'
    if (ctx.request.method() === 'GET') {
      if (environment && !excluded && analyticsConsent(ctx)) ensureVisitorCookie(ctx)
      return ctx.response.send({ enabled: Boolean(environment) && !excluded, environment })
    }
    try {
      if (
        new URL(ctx.request.header('origin') || '').host !==
        (ctx.request.header('x-forwarded-host') || ctx.request.header('host'))
      )
        return ctx.response.forbidden({ message: 'Origine non autorisée.' })
    } catch {
      return ctx.response.forbidden({ message: 'Origine non autorisée.' })
    }
    if (ctx.request.url() === '/api/analytics/forget') {
      forgetVisitorCookie(ctx)
      return ctx.response.noContent()
    }
    if (!environment || excluded || !analyticsConsent(ctx)) return ctx.response.noContent()
    if (!(ctx.request.header('content-type') || '').startsWith('application/json'))
      return ctx.response.unsupportedMediaType({ message: 'Format non accepté.' })
    const length = Number(ctx.request.header('content-length'))
    if (!Number.isSafeInteger(length) || length < 1 || length > 8192)
      return ctx.response.status(413).send({ message: 'Trop de données.' })
    if (!(await takeAttempt('analytics', ctx.request.header('x-real-ip') || ctx.request.ip(), 120)))
      return ctx.response.tooManyRequests({ message: 'Trop de requêtes.' })
    return next()
  }
}
