import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('users', (table) => {
      table.integer('admin_auth_version').unsigned().notNullable().defaultTo(0)
    })
    this.schema.createTable('admin_password_resets', (table) => {
      table.uuid('id').primary()
      table.integer('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE')
      table.string('token_hash', 64).notNullable().unique()
      table.text('delivery_token').nullable()
      table.timestamp('expires_at').notNullable().index()
      table.timestamp('sent_at').nullable()
      table.timestamp('sending_at').nullable()
      table.timestamp('next_attempt_at').notNullable()
      table.integer('attempts').notNullable().defaultTo(0)
    })
  }
  async down() {
    this.schema.dropTable('admin_password_resets')
    this.schema.alterTable('users', (table) => table.dropColumn('admin_auth_version'))
  }
}
