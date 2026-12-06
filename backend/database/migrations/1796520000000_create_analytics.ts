import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('analytics_locks', (table) => {
      table.string('environment', 12).primary()
    })
    this.schema.createTable('analytics_daily', (table) => {
      table.date('day').notNullable()
      table.string('environment', 12).notNullable()
      table.string('event', 24).notNullable()
      table.string('page', 24).notNullable()
      table.string('source', 16).notNullable()
      table.integer('photo').unsigned().notNullable().defaultTo(0)
      table.integer('total').unsigned().notNullable().defaultTo(0)
      table.primary(['day', 'environment', 'event', 'page', 'source', 'photo'])
    })
    this.schema.createTable('analytics_receipts', (table) => {
      table.string('key', 64).primary()
      table.boolean('claimed').notNullable().defaultTo(false)
      table.timestamp('expires_at').notNullable().index()
    })
  }
  async down() {
    this.schema.dropTable('analytics_receipts')
    this.schema.dropTable('analytics_daily')
    this.schema.dropTable('analytics_locks')
  }
}
