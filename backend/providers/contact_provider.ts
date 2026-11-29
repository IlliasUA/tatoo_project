import type { ApplicationService } from '@adonisjs/core/types'
export default class ContactProvider {
  private timer?: NodeJS.Timeout
  private busy = false
  constructor(protected app: ApplicationService) {}
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    const { default: ContactNotification } = await import('#services/contact_notification')
    this.timer = setInterval(async () => {
      if (this.busy) return
      this.busy = true
      try {
        await new ContactNotification().retryPending()
      } catch {
        /* Retry after an unavailable database without logging personal data. */
      } finally {
        this.busy = false
      }
    }, 60000).unref()
  }
  async shutdown() {
    if (this.timer) clearInterval(this.timer)
  }
}
