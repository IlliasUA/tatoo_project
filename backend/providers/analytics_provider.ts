import type { ApplicationService } from '@adonisjs/core/types'
import { cleanAnalytics } from '#services/site_analytics'
import logger from '@adonisjs/core/services/logger'
export default class AnalyticsProvider {
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(protected app: ApplicationService) {}
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    this.timer = setInterval(() => {
      if (this.running) return
      this.running = cleanAnalytics()
        .catch(() => {
          logger.warn({ event: 'analytics_cleanup_failed' })
        })
        .finally(() => {
          this.running = undefined
        })
    }, 3600000).unref()
  }
  async shutdown() {
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
