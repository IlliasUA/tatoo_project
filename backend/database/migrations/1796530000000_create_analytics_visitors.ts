import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('analytics_visitors', (table) => {
      table.date('day').notNullable()
      table.string('environment', 12).notNullable()
      table.string('visitor_hash', 64).notNullable()
      table.primary(['day', 'environment', 'visitor_hash'])
    })
  }
  async down() {
    this.schema.dropTable('analytics_visitors')
  }
}
