import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('contact_requests', (table) => {
      table.timestamp('read_at').nullable().index()
    })
  }

  async down() {
    this.schema.alterTable('contact_requests', (table) => {
      table.dropIndex('read_at')
      table.dropColumn('read_at')
    })
  }
}
