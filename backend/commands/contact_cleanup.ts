import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ContactCleanup extends BaseCommand {
  static commandName = 'contact:cleanup'
  static description = 'Preview contact cleanup; explicitly pass --apply to delete expired data'
  static options: CommandOptions = { startApp: true }

  @flags.boolean({
    description: 'Permanently remove expired requests and drain queued file deletions',
  })
  declare apply: boolean

  async run() {
    try {
      const { default: Cleanup } = await import('#services/contact_cleanup')
      const result = await new Cleanup().run({ apply: this.apply === true })
      this.logger.info(JSON.stringify(result, null, 2))
      if (
        'pendingFiles' in result &&
        (result.pendingFiles || result.skippedSending || result.skippedInvalidKeys)
      )
        this.exitCode = 1
    } catch {
      this.logger.error(
        this.apply
          ? 'Cleanup interrupted. Some work may have completed; queued file deletions can be retried with --apply.'
          : 'Preview unavailable. No data was changed.'
      )
      this.exitCode = 1
    }
  }
}
