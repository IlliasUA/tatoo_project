import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('contact_requests', (table) => {
      table.string('email', 254).nullable().alter()
      table.string('contact_method', 20).nullable()
    })
  }

  async down() {
    if (await this.db.from('contact_requests').whereNull('email').first()) {
      throw new Error('Cannot restore required email while requests without email exist')
    }
    this.schema.alterTable('contact_requests', (table) => {
      table.dropColumn('contact_method')
      table.string('email', 254).notNullable().alter()
    })
  }
}
