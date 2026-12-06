import type { ApplicationService } from '@adonisjs/core/types'
import { drainGalleryFiles } from '#services/gallery_storage'
import logger from '@adonisjs/core/services/logger'
export default class GalleryProvider {
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(protected app: ApplicationService) {}
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    this.timer = setInterval(() => {
      if (this.running) return
      this.running = drainGalleryFiles()
        .catch(() => {
          logger.warn({ event: 'gallery_cleanup_failed' })
        })
        .finally(() => {
          this.running = undefined
        })
    }, 60000).unref()
  }
  async shutdown() {
    if (this.timer) clearInterval(this.timer)
    await this.running
  }
}
