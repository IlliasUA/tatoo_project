import type { ApplicationService } from '@adonisjs/core/types'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'

export default class ContactCleanupProvider {
  private timer?: NodeJS.Timeout
  private startup?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(protected app: ApplicationService) {}

  private tick() {
    if (this.running) return
    this.running = (async () => {
      try {
        const { default: Schedule } = await import('#services/contact_cleanup_schedule')
        await new Schedule().tick()
      } catch {
        logger.error({ event: 'contact_cleanup_worker_failed', code: 'worker_unavailable' })
      }
    })().finally(() => {
      this.running = undefined
    })
  }

  async ready() {
    if (this.app.getEnvironment() !== 'web' || !env.get('CONTACT_CLEANUP_ENABLED')) return
    logger.info({ event: 'contact_cleanup_schedule_enabled', timezone: 'Europe/Paris', months: 6 })
    this.startup = setTimeout(() => this.tick(), 0).unref()
    this.timer = setInterval(() => this.tick(), 60000).unref()
  }

  async shutdown() {
    if (this.startup) clearTimeout(this.startup)
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
