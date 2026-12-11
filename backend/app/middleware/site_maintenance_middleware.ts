import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { maintenanceState } from '#services/site_maintenance'

/** Also protect public mutations when the backend is reached without nginx. */
export default class SiteMaintenanceMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const path = ctx.request.url()
    if (
      path.startsWith('/api/admin/') ||
      path === '/api/health' ||
      path === '/api/site/status' ||
      path.startsWith('/api/gallery/images/')
    )
      return next()
    try {
      const state = await maintenanceState()
      if (!state.enabled) return next()
    } catch {
      // Do not accept new public data if maintenance state cannot be checked.
    }
    ctx.response.header('Cache-Control', 'no-store')
    ctx.response.header('Retry-After', '300')
    return ctx.response.serviceUnavailable({
      message: 'Le site est temporairement en maintenance.',
    })
  }
}
