import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    // UTC ISO strings keep repeated Paris hours distinct without MySQL timezone tables.
    this.schema.createTable('analytics_hourly', (table) => {
      table.string('hour', 20).notNullable()
      table.string('environment', 12).notNullable()
      table.string('event', 24).notNullable()
      table.integer('total').unsigned().notNullable().defaultTo(0)
      table.primary(['hour', 'environment', 'event'])
    })
    this.schema.createTable('analytics_hourly_visitors', (table) => {
      table.string('hour', 20).notNullable()
      table.string('environment', 12).notNullable()
      table.string('visitor_hash', 64).notNullable()
      table.primary(['hour', 'environment', 'visitor_hash'])
    })
    this.schema.createTable('analytics_hourly_coverage', (table) => {
      table.integer('id').primary()
      table.string('started_at', 24).notNullable()
    })
    this.defer(async (db) => {
      await db
        .table('analytics_hourly_coverage')
        .insert({ id: 1, started_at: new Date().toISOString() })
    })
  }

  async down() {
    this.schema.dropTable('analytics_hourly_coverage')
    this.schema.dropTable('analytics_hourly_visitors')
    this.schema.dropTable('analytics_hourly')
  }
}
