import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('telegram_notifications', (table) => {
      table.uuid('id').primary()
      table.string('event_key', 100).notNullable()
      table.string('chat_id', 24).notNullable()
      table.string('kind', 32).notNullable()
      table
        .uuid('request_id')
        .nullable()
        .references('id')
        .inTable('contact_requests')
        .onDelete('CASCADE')
      table.string('topic', 20).nullable()
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('next_attempt_at').notNullable().defaultTo(this.now())
      table.uuid('claim_token').nullable()
      table.timestamp('claimed_at').nullable()
      table.timestamp('sent_at').nullable()
      table.string('last_error', 40).nullable()
      table.timestamp('expires_at').notNullable()
      table.timestamp('created_at').notNullable().defaultTo(this.now())
      table.unique(['event_key', 'chat_id'])
      table.index(['sent_at', 'next_attempt_at'])
    })
  }
  async down() {
    this.schema.dropTable('telegram_notifications')
  }
}
