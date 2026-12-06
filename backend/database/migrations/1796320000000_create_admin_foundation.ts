import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('users', (table) => {
      table.boolean('is_admin').notNullable().defaultTo(false)
    })
    this.schema.createTable('sessions', (table) => {
      table.string('id').primary()
      table.text('data', 'longtext').notNullable()
      table.timestamp('expires_at').notNullable().index()
      table.string('user_id').nullable().index()
    })
    this.schema.createTable('admin_rate_limits', (table) => {
      table.string('key', 64).primary()
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('expires_at').notNullable().index()
    })
  }

  async down() {
    this.schema.dropTable('admin_rate_limits')
    this.schema.dropTable('sessions')
    this.schema.alterTable('users', (table) => table.dropColumn('is_admin'))
  }
}
