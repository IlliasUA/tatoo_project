import type { ApplicationService } from '@adonisjs/core/types'
import logger from '@adonisjs/core/services/logger'
import TelegramNotifications, { telegramSettings } from '#services/telegram_notifications'

export default class TelegramProvider {
  private timer?: NodeJS.Timeout
  private startup?: NodeJS.Timeout
  private running?: Promise<void>
  private lastAlertCheck = 0
  constructor(protected app: ApplicationService) {}

  private tick() {
    if (this.running) return
    this.running = (async () => {
      const worker = new TelegramNotifications()
      if (Date.now() - this.lastAlertCheck > 60000) {
        await worker.collectAlerts()
        this.lastAlertCheck = Date.now()
      }
      await worker.deliverPending()
    })()
      .catch(() => {
        logger.error({ event: 'telegram_worker_failed', code: 'worker_unavailable' })
      })
      .finally(() => {
        this.running = undefined
      })
  }
  async ready() {
    if (this.app.getEnvironment() !== 'web' || !telegramSettings().enabled) return
    this.startup = setTimeout(() => this.tick(), 0).unref()
    this.timer = setInterval(() => this.tick(), 10000).unref()
  }
  async shutdown() {
    if (this.startup) clearTimeout(this.startup)
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
