import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import SessionMiddleware from '@adonisjs/session/session_middleware'

/** Keep public requests from replacing the cookie scoped to /api/admin. */
export default class AdminSessionMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (!ctx.request.url().startsWith('/api/admin/')) return next()

    const session = await ctx.containerResolver.make(SessionMiddleware)
    return session.handle(ctx, async () => {
      // Session config comes from a shared provider: never mutate its cookie object.
      ctx.session.config = { ...ctx.session.config, cookie: { ...ctx.session.config.cookie } }
      const result = await next()
      if (ctx.session.get('admin_persistent') !== true) {
        ctx.session.config.cookie.maxAge = undefined
        ctx.session.config.cookie.expires = undefined
      }
      return result
    })
  }
}
