import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('contact_requests', (table) => {
      table.timestamp('notification_next_attempt_at').nullable().index()
      table.string('notification_error_code', 40).nullable()
      table.string('notification_stop_reason', 32).nullable()
    })
  }

  async down() {
    this.schema.alterTable('contact_requests', (table) => {
      table.dropIndex('notification_next_attempt_at')
      table.dropColumns(
        'notification_next_attempt_at',
        'notification_error_code',
        'notification_stop_reason'
      )
    })
  }
}
