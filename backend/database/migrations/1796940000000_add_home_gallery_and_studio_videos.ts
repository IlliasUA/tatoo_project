import { BaseSchema } from '@adonisjs/lucid/schema'

const initialVideos = [
  'clip_5',
  'clip_1',
  'clip_2',
  'top',
  'clip_3',
  'clip_4',
  'clip_6',
  'clip_7',
  'clip_8',
]

export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('gallery_images', (table) => {
      table.integer('home_position').unsigned().nullable()
    })
    this.schema.createTable('studio_videos', (table) => {
      table.increments('id')
      table.string('original_src', 254).nullable()
      table.string('original_poster', 254).nullable()
      table.string('storage_key', 50).nullable().unique()
      table.string('poster_key', 50).nullable().unique()
      table.string('upload_id', 36).nullable().unique()
      table.string('source_hash', 64).nullable()
      table.integer('position').unsigned().notNullable()
      table.timestamp('created_at').notNullable().defaultTo(this.now())
    })
    this.schema.createTable('studio_file_deletions', (table) => {
      table.string('storage_key', 50).primary()
    })
    this.defer(async (db) => {
      const selected = await db
        .from('gallery_images')
        .where('pinned', true)
        .orderBy('position')
        .orderBy('id')
      for (const [index, row] of selected.entries()) {
        await db
          .from('gallery_images')
          .where('id', row.id)
          .update({
            pinned: index < 9,
            home_position: index < 9 ? index + 1 : null,
          })
      }
      await db.table('studio_videos').insert(
        initialVideos.map((name, position) => ({
          original_src: `videos/studio/${name}.mp4`,
          original_poster: `videos/studio/${name}.jpg`,
          position,
        }))
      )
    })
  }

  async down() {
    this.schema.dropTable('studio_file_deletions')
    this.schema.dropTable('studio_videos')
    this.schema.alterTable('gallery_images', (table) => table.dropColumn('home_position'))
  }
}
