import type { HttpContext } from '@adonisjs/core/http'
import { administrator } from '#services/admin_security'
import { maintenanceState, setMaintenance } from '#services/site_maintenance'

export default class AdminMaintenanceController {
  async show(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    try {
      return { maintenance: await maintenanceState() }
    } catch {
      return ctx.response.serviceUnavailable({ message: 'État du site indisponible. Réessayez.' })
    }
  }

  async update(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    const enabled = ctx.request.input('enabled')
    const confirmation = ctx.request.input('confirmation')
    if (typeof enabled !== 'boolean' || confirmation !== (enabled ? 'close-site' : 'open-site'))
      return ctx.response.badRequest({
        message: 'Confirmez le changement de disponibilité du site.',
      })
    try {
      return { maintenance: await setMaintenance(enabled) }
    } catch {
      return ctx.response.serviceUnavailable({
        message: 'Modification impossible. L’état du site doit être vérifié.',
      })
    }
  }
}
