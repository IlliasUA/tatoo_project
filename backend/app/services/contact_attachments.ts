import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import app from '@adonisjs/core/services/app'
import { Exception } from '@adonisjs/core/exceptions'
import type { MultipartFile } from '@adonisjs/core/bodyparser'

export const attachmentDirectory = () =>
  app.inTest ? app.tmpPath('contact-images') : app.makePath('storage/contact')
const invalid = (message: string) =>
  new Exception(message, { status: 422, code: 'E_CONTACT_IMAGES' })
export interface PreparedImage {
  content: Buffer
  sourceHash: string
  filename: string
}

export default class ContactAttachments {
  static async prepare(files: MultipartFile[]): Promise<PreparedImage[]> {
    if (files.length > 3) throw invalid('Vous pouvez joindre 3 images maximum.')
    if (files.reduce((total, file) => total + file.size, 0) > 15 * 1024 * 1024) {
      throw invalid('Les images ne doivent pas dépasser 15 Mo au total.')
    }
    const images: PreparedImage[] = []
    for (const [index, file] of files.entries()) {
      if (!file.isValid || !file.tmpPath || file.size > 5 * 1024 * 1024) {
        throw invalid('Formats acceptés : JPG, PNG et WebP, 5 Mo maximum par image.')
      }
      try {
        const input = await readFile(file.tmpPath)
        const image = sharp(input, { limitInputPixels: 24000000, failOn: 'error' })
        const metadata = await image.metadata()
        if (!['jpeg', 'png', 'webp'].includes(metadata.format || '') || (metadata.pages || 1) > 1) {
          throw new Error('Unsupported image')
        }
        const content = await image
          .rotate()
          .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 85 })
          .toBuffer()
        images.push({
          content,
          filename: `reference-${index + 1}.jpg`,
          sourceHash: createHash('sha256').update(input).digest('hex'),
        })
      } catch {
        throw invalid(
          'Une image est illisible, animée ou trop grande en pixels. Utilisez une image JPG, PNG ou WebP de 24 mégapixels maximum.'
        )
      }
    }
    return images
  }

  static async save(images: PreparedImage[], requestId: string, written: string[]) {
    await mkdir(attachmentDirectory(), { recursive: true })
    const rows = []
    for (const image of images) {
      const key = `${randomUUID()}.jpg`
      written.push(key)
      await writeFile(join(attachmentDirectory(), key), image.content, { flag: 'wx', mode: 0o600 })
      rows.push({
        id: randomUUID(),
        contact_request_id: requestId,
        storage_key: key,
        filename: image.filename,
        source_hash: image.sourceHash,
        size: image.content.length,
      })
    }
    return rows
  }

  static async discard(keys: string[]) {
    await Promise.all(keys.map((key) => rm(join(attachmentDirectory(), key), { force: true })))
  }

  static async emailContent(rows: { storage_key: string; filename: string }[]) {
    return Promise.all(
      rows.map(async (row) => ({
        filename: row.filename,
        content: await readFile(join(attachmentDirectory(), row.storage_key), 'base64'),
      }))
    )
  }
}
