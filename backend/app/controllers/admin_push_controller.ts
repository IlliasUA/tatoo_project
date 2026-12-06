import { randomUUID } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import encryption from '@adonisjs/core/services/encryption'
import db from '@adonisjs/lucid/services/db'
import { administrator, takeAttempt } from '#services/admin_security'
import AdminPush, {
  parsePushSubscription,
  pushEndpointHash,
  pushSettings,
} from '#services/admin_push'

export default class AdminPushController {
  async config(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    const settings = pushSettings()
    return { enabled: settings.enabled, publicKey: settings.enabled ? settings.publicKey : null }
  }
  async subscribe(ctx: HttpContext) {
    const user = await administrator(ctx)
    if (!user) return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    if (!pushSettings().enabled)
      return ctx.response.serviceUnavailable({
        message: 'Les notifications ne sont pas encore configurées.',
      })
    const subscription = parsePushSubscription(ctx.request.input('subscription'))
    if (!subscription)
      return ctx.response.unprocessableEntity({
        message: 'Abonnement aux notifications incorrect.',
      })
    if (!(await takeAttempt('push-subscribe', String(user.id), 30)))
      return ctx.response.tooManyRequests({ message: 'Réessayez plus tard.' })
    const endpointHash = pushEndpointHash(subscription.endpoint)
    const result = await db.transaction(async (trx) => {
      const role = await trx
        .from('users')
        .where('id', user.id)
        .where('is_admin', true)
        .forUpdate()
        .first()
      if (
        !role ||
        Number(role.admin_auth_version) !== Number(ctx.session.get('admin_auth_version'))
      )
        return 'unauthorized'
      const existing = await trx
        .from('admin_push_subscriptions')
        .where('endpoint_hash', endpointHash)
        .first()
      if (existing && Number(existing.user_id) !== user.id) return 'owned'
      const total = await trx
        .from('admin_push_subscriptions')
        .where('user_id', user.id)
        .count('* as total')
        .first()
      if (!existing && Number(total?.total) >= 10) return 'limit'
      const data = {
        user_id: user.id,
        auth_version: Number(role.admin_auth_version),
        subscription: encryption.encrypt(subscription),
        updated_at: new Date(),
      }
      if (existing) await trx.from('admin_push_subscriptions').where('id', existing.id).update(data)
      else
        await trx
          .table('admin_push_subscriptions')
          .insert({ id: randomUUID(), endpoint_hash: endpointHash, ...data })
      return 'ok'
    })
    if (result === 'unauthorized')
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    if (result !== 'ok')
      return ctx.response.conflict({
        message: 'Impossible d’activer les notifications sur cet appareil.',
      })
    return { subscribed: true }
  }
  async unsubscribe(ctx: HttpContext) {
    const user = await administrator(ctx)
    if (!user) return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    const endpoint = ctx.request.input('endpoint')
    if (typeof endpoint !== 'string' || endpoint.length > 2048)
      return ctx.response.badRequest({ message: 'Abonnement incorrect.' })
    await db
      .from('admin_push_subscriptions')
      .where('user_id', user.id)
      .where('endpoint_hash', pushEndpointHash(endpoint))
      .delete()
    return { subscribed: false }
  }
  async test(ctx: HttpContext) {
    const user = await administrator(ctx)
    if (!user) return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    if (!pushSettings().enabled)
      return ctx.response.serviceUnavailable({
        message: 'Les notifications ne sont pas encore configurées.',
      })
    const endpoint = ctx.request.input('endpoint')
    if (typeof endpoint !== 'string' || endpoint.length > 2048)
      return ctx.response.badRequest({ message: 'Abonnement incorrect.' })
    const subscription = await db
      .from('admin_push_subscriptions')
      .where('user_id', user.id)
      .where('auth_version', Number(ctx.session.get('admin_auth_version')))
      .where('endpoint_hash', pushEndpointHash(endpoint))
      .first()
    if (!subscription)
      return ctx.response.notFound({ message: 'Activez les notifications sur cet appareil.' })
    if (!(await takeAttempt('push-test', String(user.id), 3)))
      return ctx.response.tooManyRequests({ message: 'Réessayez plus tard.' })
    await new AdminPush().test(subscription.id)
    return { queued: true }
  }
}
