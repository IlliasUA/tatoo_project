import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('contact_requests', (table) => {
      table.uuid('id').primary()
      table.string('payload_hash', 64).notNullable()
      table.string('name', 100).notNullable()
      table.string('email', 254).notNullable()
      table.string('phone', 30).nullable()
      table.string('topic', 20).notNullable()
      table.text('message').notNullable()
      table.string('source', 50).notNullable().defaultTo('website-contact-form')
      table.string('status', 20).notNullable().defaultTo('new')
      table.string('notification_status', 20).notNullable().defaultTo('pending').index()
      table.integer('notification_attempts').notNullable().defaultTo(0)
      table.timestamp('notification_claimed_at').nullable()
      table.string('notification_id', 100).nullable()
      table.timestamp('notified_at').nullable()
      table.timestamp('created_at').notNullable().defaultTo(this.now())
    })
    this.schema.createTable('contact_rate_limits', (table) => {
      table.string('key', 64).primary()
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('expires_at').notNullable().index()
    })
  }
  async down() {
    this.schema.dropTable('contact_rate_limits')
    this.schema.dropTable('contact_requests')
  }
}
