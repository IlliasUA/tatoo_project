import type { HttpContext } from '@adonisjs/core/http'
import { analyticsEnvironment, analyticsVisitorHash, collectEvents } from '#services/site_analytics'
export default class AnalyticsController {
  async store(ctx: HttpContext) {
    const host = (ctx.request.header('x-forwarded-host') || ctx.request.header('host') || '')
      .toLowerCase()
      .split(':')[0]
    const environment = analyticsEnvironment(host)
    if (!environment) return ctx.response.noContent()
    const body = ctx.request.body()
    if (
      Object.keys(body).some((key) => key !== 'events') ||
      !(await collectEvents(environment, body.events, analyticsVisitorHash(ctx, environment)))
    )
      return ctx.response.badRequest({ message: 'Événements incorrects.' })
    return ctx.response.noContent()
  }
}
