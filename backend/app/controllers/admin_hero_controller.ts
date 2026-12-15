import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { administrator } from '#services/admin_security'
import { firstHeroPhoto } from '#services/hero_first_photo'

const coordinates = ['mobileX', 'mobileY', 'desktopX', 'desktopY'] as const
const columns = ['mobile_x', 'mobile_y', 'desktop_x', 'desktop_y'] as const
const denied = (ctx: HttpContext) =>
  ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
const invalid = (ctx: HttpContext) =>
  ctx.response.unprocessableEntity({ message: 'Gardez de 1 à 24 photos et vérifiez le cadrage.' })

export default class AdminHeroController {
  async catalogue(ctx: HttpContext) {
    ctx.response.header('Cache-Control', 'no-store')
    // One joined statement keeps the revision and list in the same DB snapshot.
    const rows = await db
      .from('hero_settings as settings')
      .leftJoin('hero_slides as slide', 'settings.id', 'settings.id')
      .leftJoin('gallery_images as photo', 'photo.id', 'slide.gallery_image_id')
      .where('settings.id', 1)
      .orderBy('slide.position')
      .select(
        'settings.revision',
        'slide.*',
        'photo.storage_key',
        'photo.original_src as gallery_src',
        'photo.alt as gallery_alt'
      )
    return {
      revision: Number(rows[0]?.revision || 1),
      items: rows
        .filter((row) => row.id)
        .map((row) => ({
          id: row.id,
          galleryId: row.gallery_image_id,
          src: row.storage_key
            ? `/api/gallery/images/${row.storage_key}`
            : `/${row.gallery_src || row.original_src}`,
          alt: row.gallery_alt || row.alt,
          width: row.width,
          height: row.height,
          mobileX: row.mobile_x,
          mobileY: row.mobile_y,
          desktopX: row.desktop_x,
          desktopY: row.desktop_y,
        })),
    }
  }
  async first(ctx: HttpContext) {
    const data = await this.catalogue(ctx)
    if (!data.items.length) return ctx.response.notFound({ message: 'Photographie indisponible.' })
    const match = /^\/api\/gallery\/images\/([a-f\d-]+\.webp)$/i.exec(data.items[0].src)
    if (match) {
      const image = await firstHeroPhoto(match[1])
      if (image) {
        ctx.response.header('Content-Type', 'image/webp')
        return ctx.response.send(image)
      }
    }
    // Bundled static photos and missing uploads keep the existing fallback route.
    return ctx.response.redirect().status(302).toPath(data.items[0].src)
  }
  async index(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    return this.catalogue(ctx)
  }
  async update(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const items = ctx.request.input('items')
    const revision = ctx.request.input('revision')
    if (
      !Number.isSafeInteger(revision) ||
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > 24
    )
      return invalid(ctx)
    const keys = new Set<string>()
    for (const item of items) {
      if (!item || typeof item !== 'object') return invalid(ctx)
      const key =
        Number.isSafeInteger(item.id) && item.id > 0
          ? `id:${item.id}`
          : Number.isSafeInteger(item.galleryId) && item.galleryId > 0
            ? `gallery:${item.galleryId}`
            : ''
      if (
        !key ||
        keys.has(key) ||
        !coordinates.every(
          (field) =>
            typeof item[field] === 'number' &&
            Number.isFinite(item[field]) &&
            item[field] >= 0 &&
            item[field] <= 100
        )
      )
        return invalid(ctx)
      keys.add(key)
    }
    const result = await db.transaction(async (trx) => {
      const settings = await trx.from('hero_settings').where('id', 1).forUpdate().firstOrFail()
      if (settings.revision !== revision) return 'conflict'
      const current = await trx.from('hero_slides').select('*')
      const next = []
      const galleryIds = new Set<number>()
      for (const [position, item] of items.entries()) {
        let source
        if (item.id) source = current.find((row) => row.id === item.id)
        else {
          const photo = await trx
            .from('gallery_images')
            .where('id', item.galleryId)
            .forUpdate()
            .first()
          if (photo)
            source = {
              gallery_image_id: photo.id,
              original_src: null,
              alt: photo.alt,
              width: photo.width,
              height: photo.height,
            }
        }
        if (!source) return 'invalid'
        if (source.gallery_image_id) {
          if (galleryIds.has(source.gallery_image_id)) return 'invalid'
          galleryIds.add(source.gallery_image_id)
        }
        const row: Record<string, unknown> = {
          gallery_image_id: source.gallery_image_id,
          original_src: source.original_src,
          alt: source.alt,
          width: source.width,
          height: source.height,
          position,
        }
        coordinates.forEach((field, i) => {
          row[columns[i]] = item[field]
        })
        next.push(row)
      }
      await trx.from('hero_slides').delete()
      await trx.table('hero_slides').insert(next)
      await trx
        .from('hero_settings')
        .where('id', 1)
        .update({ revision: revision + 1 })
      return 'saved'
    })
    if (result === 'conflict')
      return ctx.response.conflict({
        message: 'Le diaporama a changé. Rechargez avant de sauvegarder.',
      })
    if (result === 'invalid') return invalid(ctx)
    const data = await this.catalogue(ctx)
    const first = /^\/api\/gallery\/images\/([a-f\d-]+\.webp)$/i.exec(data.items[0]?.src || '')
    if (first) await firstHeroPhoto(first[1])
    return data
  }
}
