import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('hero_settings', (table) => {
      table.integer('id').primary()
      table.integer('revision').unsigned().notNullable().defaultTo(1)
    })
    this.schema.createTable('hero_slides', (table) => {
      table.increments('id')
      table
        .integer('gallery_image_id')
        .unsigned()
        .nullable()
        .references('id')
        .inTable('gallery_images')
        .onDelete('RESTRICT')
      table.string('original_src', 254).nullable()
      table.string('alt', 254).notNullable().defaultTo('')
      table.integer('width').unsigned().notNullable()
      table.integer('height').unsigned().notNullable()
      table.integer('position').unsigned().notNullable()
      for (const column of ['mobile_x', 'mobile_y', 'desktop_x', 'desktop_y'])
        table.float(column).notNullable().defaultTo(50)
    })
    this.defer(async (db) => {
      await db.table('hero_settings').insert({ id: 1, revision: 1 })
      await db.table('hero_slides').insert(
        Array.from({ length: 9 }, (_, i) => ({
          original_src: i
            ? `images/hero-photo-${String(i).padStart(2, '0')}.webp`
            : 'images/hero-photo-artist.webp',
          width: i ? 1350 : 1084,
          height: i ? 1800 : 1451,
          position: i,
          alt: '',
          mobile_x: 50,
          mobile_y: 50,
          desktop_x: 50,
          desktop_y: 43,
        }))
      )
    })
  }
  async down() {
    this.schema.dropTable('hero_slides')
    this.schema.dropTable('hero_settings')
  }
}
