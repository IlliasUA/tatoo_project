import type { ApplicationService } from '@adonisjs/core/types'
import { deliverPasswordResets } from '#services/admin_password_reset'
import logger from '@adonisjs/core/services/logger'

export default class AdminPasswordProvider {
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(protected app: ApplicationService) {}
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    this.timer = setInterval(() => {
      if (this.running) return
      this.running = deliverPasswordResets()
        .catch(() => {
          logger.warn({ event: 'admin_reset_worker_failed' })
        })
        .finally(() => {
          this.running = undefined
        })
    }, 10000).unref()
  }
  async shutdown() {
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
