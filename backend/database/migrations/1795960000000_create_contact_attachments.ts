import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('contact_attachments', (table) => {
      table.uuid('id').primary()
      table
        .uuid('contact_request_id')
        .notNullable()
        .references('id')
        .inTable('contact_requests')
        .onDelete('CASCADE')
      table.string('storage_key', 50).notNullable().unique()
      table.string('filename', 50).notNullable()
      table.string('source_hash', 64).notNullable()
      table.integer('size').unsigned().notNullable()
    })
  }
  async down() {
    this.schema.dropTable('contact_attachments')
  }
}
