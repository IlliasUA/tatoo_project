import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('contact_file_deletions', (table) => {
      table.string('storage_key', 50).primary()
      table.integer('attempts').unsigned().notNullable().defaultTo(0)
      table.string('error_code', 40).nullable()
      table.timestamp('created_at').notNullable().defaultTo(this.now())
    })
  }

  async down() {
    // A rollback must not discard unfinished deletion tasks.
    const pending = await this.db.from('contact_file_deletions').count('* as total').first()
    if (Number(pending?.total))
      throw new Error('Pending contact file deletions must be resolved first')
    this.schema.dropTable('contact_file_deletions')
  }
}
