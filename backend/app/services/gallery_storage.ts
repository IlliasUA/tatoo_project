import { lstat, mkdir, open, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'

export const galleryDirectory = () =>
  app.inTest ? app.tmpPath('gallery-images') : app.makePath('storage/gallery')
export const validGalleryKey = (key: string) =>
  /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}\.webp$/i.test(key)
export const heroVariantKey = (key: string) => key.replace(/\.webp$/i, '-hero.webp')
export const galleryItem = (row: Record<string, any>) => ({
  id: row.id,
  src: row.storage_key ? `api/gallery/images/${row.storage_key}` : row.original_src,
  alt: row.alt,
  width: row.width,
  height: row.height,
  pinned: Boolean(row.pinned),
  homePosition:
    row.home_position === null || row.home_position === undefined
      ? null
      : Number(row.home_position),
  published: true,
})

export async function readGalleryFile(key: string) {
  if (!validGalleryKey(key)) return null
  try {
    const root = await lstat(galleryDirectory())
    if (!root.isDirectory() || root.isSymbolicLink()) return null
    const file = await open(
      join(galleryDirectory(), key),
      constants.O_RDONLY | constants.O_NOFOLLOW
    )
    try {
      const stat = await file.stat()
      return stat.isFile() && stat.size <= 20 * 1024 ** 2 ? await file.readFile() : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

export async function drainGalleryFiles() {
  await mkdir(galleryDirectory(), { recursive: true })
  const root = await lstat(galleryDirectory())
  if (!root.isDirectory() || root.isSymbolicLink()) return
  const tasks = await db.from('gallery_file_deletions').select('storage_key').limit(100)
  for (const task of tasks) {
    if (!validGalleryKey(task.storage_key)) continue
    await db.transaction(async (trx) => {
      const queued = await trx
        .from('gallery_file_deletions')
        .where('storage_key', task.storage_key)
        .forUpdate()
        .first()
      if (
        !queued ||
        (await trx.from('gallery_images').where('storage_key', task.storage_key).first())
      )
        return
      for (const name of [task.storage_key, heroVariantKey(task.storage_key)]) {
        try {
          const path = join(galleryDirectory(), name)
          const stat = await lstat(path)
          if (!stat.isFile()) return
          await unlink(path)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return
        }
      }
      await trx.from('gallery_file_deletions').where('storage_key', task.storage_key).delete()
    })
  }
}
