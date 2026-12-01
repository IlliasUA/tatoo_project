import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('contact_requests', (table) => {
      table.string('instagram', 254).nullable()
    })
  }

  async down() {
    this.schema.alterTable('contact_requests', (table) => {
      table.dropColumn('instagram')
    })
  }
}
