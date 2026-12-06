import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('contact_requests', (table) => {
      table.timestamp('archived_at').nullable()
      table.index(['archived_at', 'created_at'], 'contact_requests_archive_retention_idx')
    })
  }

  async down() {
    this.schema.alterTable('contact_requests', (table) => {
      table.dropIndex(['archived_at', 'created_at'], 'contact_requests_archive_retention_idx')
      table.dropColumn('archived_at')
    })
  }
}
