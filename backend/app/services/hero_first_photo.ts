import { constants } from 'node:fs'
import { lstat, open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import {
  galleryDirectory,
  heroVariantKey,
  readGalleryFile,
  validGalleryKey,
} from '#services/gallery_storage'

async function readVariant(key: string) {
  try {
    const root = await lstat(galleryDirectory())
    if (!root.isDirectory() || root.isSymbolicLink()) return null
    const file = await open(
      join(galleryDirectory(), heroVariantKey(key)),
      constants.O_RDONLY | constants.O_NOFOLLOW
    )
    try {
      const info = await file.stat()
      return info.isFile() && info.size > 0 && info.size <= 20 * 1024 ** 2
        ? await file.readFile()
        : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** Preserve the gallery file; cache a smaller WebP for the first hero image. */
export async function firstHeroPhoto(key: string) {
  if (!validGalleryKey(key)) return null
  const cached = await readVariant(key)
  if (cached) return cached
  const original = await readGalleryFile(key)
  if (!original) return null
  try {
    const optimized = await sharp(original)
      .resize({ width: 1440, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 5 })
      .toBuffer()
    // Keep the smaller of the two, including for unusually simple source images.
    const result = optimized.length < original.length ? optimized : original
    try {
      await writeFile(join(galleryDirectory(), heroVariantKey(key)), result, {
        flag: 'wx',
        mode: 0o600,
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return (await readVariant(key)) || result
      // Storage failure must not make the first photograph disappear.
    }
    return result
  } catch {
    return original
  }
}
