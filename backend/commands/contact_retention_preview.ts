import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ContactRetentionPreview extends BaseCommand {
  static commandName = 'contact:retention-preview'
  static description = 'Preview six-month contact retention and attachment storage without changes'
  static options: CommandOptions = { startApp: true }

  async run() {
    try {
      const { default: Preview } = await import('#services/contact_retention_preview')
      this.logger.info(JSON.stringify(await new Preview().generate(), null, 2))
    } catch {
      // Do not expose SQL bindings, file names, contact data or credentials.
      this.logger.error(
        'Preview unavailable: database or storage could not be read. No data was changed.'
      )
      this.exitCode = 1
    }
  }
}
