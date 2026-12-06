import type { ApplicationService } from '@adonisjs/core/types'
import logger from '@adonisjs/core/services/logger'
import AdminPush, { pushSettings } from '#services/admin_push'

export default class AdminPushProvider {
  private timer?: NodeJS.Timeout
  private startup?: NodeJS.Timeout
  private running?: Promise<unknown>
  constructor(protected app: ApplicationService) {}
  private tick() {
    if (this.running) return
    this.running = new AdminPush()
      .deliverPending()
      .catch(() => {
        logger.error({ event: 'admin_push_worker_failed', code: 'worker_unavailable' })
      })
      .finally(() => {
        this.running = undefined
      })
  }
  async ready() {
    if (this.app.getEnvironment() !== 'web' || !pushSettings().enabled) return
    this.startup = setTimeout(() => this.tick(), 0).unref()
    this.timer = setInterval(() => this.tick(), 10000).unref()
  }
  async shutdown() {
    if (this.startup) clearTimeout(this.startup)
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
