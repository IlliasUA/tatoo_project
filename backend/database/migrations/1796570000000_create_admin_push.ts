import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('admin_push_subscriptions', (table) => {
      table.uuid('id').primary()
      table
        .integer('user_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE')
      table.integer('auth_version').notNullable()
      table.string('endpoint_hash', 64).notNullable().unique()
      table.text('subscription').notNullable()
      table.timestamp('updated_at').notNullable().defaultTo(this.now())
    })
    this.schema.createTable('admin_push_notifications', (table) => {
      table.uuid('id').primary()
      table
        .uuid('subscription_id')
        .notNullable()
        .references('id')
        .inTable('admin_push_subscriptions')
        .onDelete('CASCADE')
      table.string('event_key', 100).notNullable()
      table
        .uuid('request_id')
        .nullable()
        .references('id')
        .inTable('contact_requests')
        .onDelete('CASCADE')
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('next_attempt_at').notNullable().defaultTo(this.now())
      table.uuid('claim_token').nullable()
      table.timestamp('claimed_at').nullable()
      table.timestamp('sent_at').nullable()
      table.timestamp('expires_at').notNullable()
      table.unique(['subscription_id', 'event_key'])
      table.index(['sent_at', 'next_attempt_at'])
    })
  }
  async down() {
    this.schema.dropTable('admin_push_notifications')
    this.schema.dropTable('admin_push_subscriptions')
  }
}
