import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('contact_cleanup_schedule', (table) => {
      table.integer('id').primary()
      table.string('last_attempt_day', 10).nullable()
      table.string('last_success_day', 10).nullable()
      table.timestamp('started_at').nullable()
      table.timestamp('finished_at').nullable()
      table.string('error_code', 40).nullable()
    })
    this.defer(async (client) => {
      await client.table('contact_cleanup_schedule').insert({ id: 1 })
    })
  }

  async down() {
    this.schema.dropTable('contact_cleanup_schedule')
  }
}
