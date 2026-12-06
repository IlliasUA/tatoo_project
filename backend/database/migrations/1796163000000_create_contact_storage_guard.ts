import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('contact_storage_guard', (table) => {
      table.integer('id').primary()
    })
    this.defer(async (client) => {
      await client.table('contact_storage_guard').insert({ id: 1 })
    })
  }

  async down() {
    this.schema.dropTable('contact_storage_guard')
  }
}
