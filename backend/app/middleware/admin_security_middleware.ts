import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { validCsrf, takeAttempt, administrator } from '#services/admin_security'
import { rm } from 'node:fs/promises'

function uploads(value: unknown): { tmpPath?: string }[] {
  if (!value || typeof value !== 'object') return []
  if ('isMultipartFile' in value) return [value as { tmpPath?: string }]
  return Object.values(value).flatMap(uploads)
}

export default class AdminSecurityMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (!ctx.request.url().startsWith('/api/admin/')) return next()
    ctx.response.header('Cache-Control', 'no-store')
    ctx.response.header('X-Robots-Tag', 'noindex, nofollow')
    if (ctx.request.method() === 'GET') {
      if (
        ctx.request.url() === '/api/admin/session' &&
        !(await takeAttempt('session', ctx.request.header('x-real-ip') || ctx.request.ip(), 60))
      ) {
        ctx.response.header('Retry-After', '900')
        return ctx.response.tooManyRequests({
          message: 'Trop de tentatives. Réessayez dans quelques minutes.',
        })
      }
      return next()
    }
    let sameOrigin = false
    try {
      const origin = new URL(ctx.request.header('origin') || '')
      sameOrigin =
        ['http:', 'https:'].includes(origin.protocol) &&
        origin.host === (ctx.request.header('x-forwarded-host') || ctx.request.header('host'))
    } catch {
      /* Missing or malformed origin is refused. */
    }
    if (!sameOrigin || !validCsrf(ctx)) {
      return ctx.response.forbidden({
        message: 'Session expirée. Actualisez la page puis réessayez.',
      })
    }
    if (ctx.request.url() === '/api/admin/gallery' && ctx.request.method() === 'POST') {
      if (!(await administrator(ctx)))
        return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
      if (
        !(await takeAttempt(
          'gallery-upload',
          ctx.request.header('x-real-ip') || ctx.request.ip(),
          20
        ))
      ) {
        ctx.response.header('Retry-After', '900')
        return ctx.response.tooManyRequests({
          message: 'Trop de téléchargements. Réessayez plus tard.',
        })
      }
    }
    try {
      return await next()
    } finally {
      if (ctx.request.url() === '/api/admin/gallery' && ctx.request.method() === 'POST') {
        await Promise.all(
          uploads(ctx.request.allFiles())
            .filter((file) => file.tmpPath)
            .map((file) => rm(file.tmpPath!, { force: true }))
        )
      }
    }
  }
}
