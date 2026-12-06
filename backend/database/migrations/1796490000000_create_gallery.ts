import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('gallery_images', (table) => {
      table.increments('id')
      table.string('original_src', 254).nullable()
      table.string('storage_key', 50).nullable().unique()
      table.string('upload_id', 36).nullable().unique()
      table.string('source_hash', 64).nullable()
      table.string('alt', 254).notNullable()
      table.integer('width').unsigned().notNullable()
      table.integer('height').unsigned().notNullable()
      table.boolean('pinned').notNullable().defaultTo(false)
      table.integer('position').unsigned().notNullable()
      table.timestamp('created_at').notNullable().defaultTo(this.now())
    })
    this.schema.createTable('gallery_file_deletions', (table) => {
      table.string('storage_key', 50).primary()
    })
    this.defer(async (db) => {
      await db.table('gallery_images').insert(SEED)
    })
  }
  async down() {
    const pending = await this.db.from('gallery_file_deletions').count('* as total').first()
    if (Number(pending?.total))
      throw new Error('Pending gallery file deletions must be resolved first')
    this.schema.dropTable('gallery_file_deletions')
    this.schema.dropTable('gallery_images')
  }
}
const SEED = [
  {
    id: 1,
    original_src: 'images/reel-preview-01.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 1',
    width: 676,
    height: 1194,
    pinned: true,
    position: 0,
  },
  {
    id: 2,
    original_src: 'images/reel-preview-02.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 2',
    width: 676,
    height: 1194,
    pinned: true,
    position: 1,
  },
  {
    id: 3,
    original_src: 'images/reel-preview-03.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 3',
    width: 816,
    height: 1448,
    pinned: true,
    position: 2,
  },
  {
    id: 4,
    original_src: 'images/reel-preview-04.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 4',
    width: 816,
    height: 1448,
    pinned: true,
    position: 3,
  },
  {
    id: 5,
    original_src: 'images/reel-preview-05.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 5',
    width: 676,
    height: 1194,
    pinned: true,
    position: 4,
  },
  {
    id: 6,
    original_src: 'images/reel-preview-06.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 6',
    width: 676,
    height: 1194,
    pinned: true,
    position: 5,
  },
  {
    id: 7,
    original_src: 'images/reel-preview-07.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 7',
    width: 768,
    height: 1364,
    pinned: true,
    position: 6,
  },
  {
    id: 8,
    original_src: 'images/reel-preview-08.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 8',
    width: 702,
    height: 1252,
    pinned: true,
    position: 7,
  },
  {
    id: 9,
    original_src: 'images/reel-preview-09.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 9',
    width: 676,
    height: 1194,
    pinned: true,
    position: 8,
  },
  {
    id: 10,
    original_src: 'images/reel-preview-10.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 10',
    width: 816,
    height: 1448,
    pinned: true,
    position: 9,
  },
  {
    id: 11,
    original_src: 'images/reel-preview-11.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 11',
    width: 816,
    height: 1448,
    pinned: true,
    position: 10,
  },
  {
    id: 12,
    original_src: 'images/reel-preview-12.webp',
    alt: 'Tatouage réalisé par Alina — réalisation 12',
    width: 676,
    height: 1194,
    pinned: true,
    position: 11,
  },
  {
    id: 13,
    original_src: 'images/reel-preview-13.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 13',
    width: 867,
    height: 1538,
    pinned: true,
    position: 12,
  },
  {
    id: 14,
    original_src: 'images/reel-preview-14.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 14',
    width: 816,
    height: 1448,
    pinned: true,
    position: 13,
  },
  {
    id: 15,
    original_src: 'images/reel-preview-15.jpg',
    alt: 'Tatouage réalisé par Alina — réalisation 15',
    width: 848,
    height: 1506,
    pinned: true,
    position: 14,
  },
]
