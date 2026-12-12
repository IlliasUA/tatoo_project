import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { galleryPhoto, HeicDecoderBusy } from '#services/gallery_photo'
import { Exception } from '@adonisjs/core/exceptions'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { administrator } from '#services/admin_security'
import ContactStorage, { contactStorageFailure } from '#services/contact_storage'
import {
  drainGalleryFiles,
  galleryDirectory,
  galleryItem,
  readGalleryFile,
  validGalleryKey,
} from '#services/gallery_storage'

const denied = (ctx: HttpContext) =>
  ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
const missing = (ctx: HttpContext) =>
  ctx.response.notFound({ message: 'Cette photographie n’est plus disponible.' })
const validId = (id: string) => /^[1-9]\d{0,9}$/.test(id)

export default class AdminGalleryController {
  async catalogue(ctx: HttpContext) {
    ctx.response.header('Cache-Control', 'no-store')
    const rows = await db.from('gallery_images').orderBy('position').orderBy('id').limit(500)
    return rows.map(galleryItem)
  }
  async index(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const rows = await db
      .from('gallery_images')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(500)
    return { items: rows.map(galleryItem) }
  }
  async image(ctx: HttpContext) {
    const key = String(ctx.params.filename)
    if (!validGalleryKey(key)) return missing(ctx)
    const row = await db.from('gallery_images').where('storage_key', key).first()
    const file = row ? await readGalleryFile(key) : null
    if (!file) return missing(ctx)
    ctx.response.header('Cache-Control', 'no-store')
    ctx.response.header('Content-Type', 'image/webp')
    return ctx.response.send(file)
  }
  async store(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const file = ctx.request.file('photo', {
      size: '20mb',
      extnames: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'],
    })
    const files = Object.values(ctx.request.allFiles()).flat()
    const uploadId = ctx.request.input('uploadId')
    const temp = file?.tmpPath
    try {
      if (
        files.length !== 1 ||
        !file?.isValid ||
        !temp ||
        typeof uploadId !== 'string' ||
        !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(uploadId)
      ) {
        return ctx.response.unprocessableEntity({
          message: 'Choisissez une photo JPG, PNG, WebP ou HEIC de 20 Mo maximum.',
        })
      }
      const input = await readFile(temp)
      const sourceHash = createHash('sha256').update(input).digest('hex')
      const existing = await db.from('gallery_images').where('upload_id', uploadId).first()
      if (existing)
        return existing.source_hash === sourceHash
          ? { item: galleryItem(existing) }
          : ctx.response.conflict({ message: 'Sélectionnez à nouveau la photographie.' })
      let output: { data: Buffer; info: { width: number; height: number } }
      try {
        output = await galleryPhoto(input, temp)
      } catch (error) {
        if (error instanceof HeicDecoderBusy) {
          ctx.response.header('Retry-After', '5')
          return ctx.response.tooManyRequests({
            message: 'Une photo HEIC est en cours de traitement. Réessayez dans quelques secondes.',
          })
        }
        return ctx.response.unprocessableEntity({
          message:
            'Photo illisible ou trop grande. Utilisez JPG, PNG, WebP ou HEIC (72 mégapixels maximum).',
        })
      }
      const key = `${randomUUID()}.webp`
      try {
        const row = await db.transaction(async (trx) => {
          await ContactStorage.check(trx, galleryDirectory(), output.data.length)
          const duplicate = await trx.from('gallery_images').where('upload_id', uploadId).first()
          if (duplicate) return duplicate
          const count = await trx.from('gallery_images').count('* as total').first()
          if (Number(count?.total) >= 500)
            throw new Exception('La galerie contient déjà 500 photos.', {
              status: 422,
              code: 'E_GALLERY_FULL',
            })
          const last = await trx.from('gallery_images').max('position as position').first()
          await writeFile(join(galleryDirectory(), key), output.data, { flag: 'wx', mode: 0o600 })
          await trx.table('gallery_images').insert({
            storage_key: key,
            upload_id: uploadId,
            source_hash: sourceHash,
            alt: 'Tatouage réalisé par Alina Storonina',
            width: output.info.width,
            height: output.info.height,
            position: Number(last?.position || 0) + 1,
            pinned: false,
          })
          return trx.from('gallery_images').where('upload_id', uploadId).firstOrFail()
        })
        if (row.source_hash !== sourceHash)
          return ctx.response.conflict({ message: 'Sélectionnez à nouveau la photographie.' })
        return ctx.response.created({ item: galleryItem(row) })
      } catch (error) {
        // Do not unlink a file that might have been committed if the DB response was lost.
        try {
          if (!(await db.from('gallery_images').where('storage_key', key).first()))
            await rm(join(galleryDirectory(), key), { force: true })
        } catch {
          /* Leave uncertain files intact. */
        }
        if (contactStorageFailure(error))
          return ctx.response
            .status(507)
            .send({ message: 'Stockage indisponible. Réessayez plus tard.' })
        throw error
      }
    } finally {
      if (temp) await rm(temp, { force: true })
    }
  }
  async update(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const id = String(ctx.params.id)
    const pinned = ctx.request.input('pinned')
    if (!validId(id)) return missing(ctx)
    if (typeof pinned !== 'boolean')
      return ctx.response.badRequest({ message: 'Choisissez où afficher la photo.' })
    const row = await db.transaction(async (trx) => {
      await trx.from('gallery_images').orderBy('id').forUpdate()
      const current = await trx.from('gallery_images').where('id', id).first()
      if (!current) return null
      if (Boolean(current.pinned) === pinned) return current
      if (pinned) {
        const selected = await trx
          .from('gallery_images')
          .where('pinned', true)
          .orderBy('home_position')
        if (selected.length >= 9) return 'full'
        await trx
          .from('gallery_images')
          .where('id', id)
          .update({ pinned: true, home_position: selected.length + 1 })
      } else {
        await trx
          .from('gallery_images')
          .where('id', id)
          .update({ pinned: false, home_position: null })
        const selected = await trx
          .from('gallery_images')
          .where('pinned', true)
          .orderBy('home_position')
        for (const [index, item] of selected.entries())
          await trx
            .from('gallery_images')
            .where('id', item.id)
            .update({ home_position: index + 1 })
      }
      return trx.from('gallery_images').where('id', id).first()
    })
    if (row === 'full')
      return ctx.response.unprocessableEntity({
        message: 'Neuf photos maximum sur l’accueil. Retirez-en une avant d’en ajouter une autre.',
      })
    if (!row) return missing(ctx)
    return { item: galleryItem(row) }
  }
  async home(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const ids = ctx.request.input('ids')
    if (
      !Array.isArray(ids) ||
      ids.length > 9 ||
      new Set(ids.map(String)).size !== ids.length ||
      !ids.every((id) => validId(String(id)))
    )
      return ctx.response.badRequest({ message: 'Choisissez au maximum neuf photos distinctes.' })
    const result = await db.transaction(async (trx) => {
      await trx.from('gallery_images').orderBy('id').forUpdate()
      const rows = ids.length ? await trx.from('gallery_images').whereIn('id', ids.map(String)) : []
      if (rows.length !== ids.length) return null
      await trx
        .from('gallery_images')
        .where('pinned', true)
        .update({ pinned: false, home_position: null })
      for (const [index, id] of ids.entries())
        await trx
          .from('gallery_images')
          .where('id', String(id))
          .update({ pinned: true, home_position: index + 1 })
      return trx
        .from('gallery_images')
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(500)
    })
    if (!result)
      return ctx.response.notFound({
        message: 'Une photographie sélectionnée n’est plus disponible.',
      })
    return { items: result.map(galleryItem) }
  }
  async destroy(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const id = String(ctx.params.id)
    if (!validId(id)) return missing(ctx)
    if (String(ctx.request.input('confirmation')) !== id)
      return ctx.response.badRequest({ message: 'Confirmez la suppression.' })
    const removed = await db.transaction(async (trx) => {
      const row = await trx.from('gallery_images').where('id', id).forUpdate().first()
      if (!row) return null
      if (await trx.from('hero_slides').where('gallery_image_id', id).first()) return 'in-slideshow'
      if (row.storage_key)
        await trx
          .table('gallery_file_deletions')
          .insert({ storage_key: row.storage_key })
          .onConflict('storage_key')
          .ignore()
      await trx.from('gallery_images').where('id', id).delete()
      if (row.pinned) {
        const selected = await trx
          .from('gallery_images')
          .where('pinned', true)
          .orderBy('home_position')
        for (const [index, item] of selected.entries())
          await trx
            .from('gallery_images')
            .where('id', item.id)
            .update({ home_position: index + 1 })
      }
      return row
    })
    if (removed === 'in-slideshow')
      return ctx.response.conflict({
        message: 'Retirez cette photo du diaporama avant de la supprimer.',
      })
    if (!removed) return missing(ctx)
    try {
      await drainGalleryFiles()
    } catch {
      /* The worker retries queued deletions. */
    }
    return { deleted: true }
  }
}
