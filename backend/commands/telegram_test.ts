import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class TelegramTest extends BaseCommand {
  static commandName = 'telegram:test'
  static description = 'Queue a test Telegram notification for each configured recipient'
  static options: CommandOptions = { startApp: true }
  async run() {
    try {
      const { default: Notifications } = await import('#services/telegram_notifications')
      await new Notifications().enqueueTest()
      this.logger.info('Test queued. The web worker will send it within the next few ticks.')
    } catch {
      this.logger.error(
        'Test unavailable. Check Telegram settings and migrations; no secrets were logged.'
      )
      this.exitCode = 1
    }
  }
}
