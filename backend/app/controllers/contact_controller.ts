import { createHash, createHmac } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import { contactValidator } from '#validators/contact'
import ContactNotification, { contactEnabled } from '#services/contact_notification'
import ContactAttachments from '#services/contact_attachments'

export default class ContactController {
  config({ response }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    return { enabled: contactEnabled() }
  }
  async store({ request, response }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    if (request.input('website'))
      return response.created({ message: 'Votre demande a bien été enregistrée.' })
    const data = await request.validateUsing(contactValidator)
    const { requestId: id, ...contact } = data
    const uploaded = request.allFiles()
    const imageValues = uploaded.images ? [uploaded.images].flat() : []
    if (
      Object.keys(uploaded).some((field) => field !== 'images') ||
      imageValues.some((file) => !file?.isMultipartFile)
    ) {
      return response.unprocessableEntity({ message: 'Champ de fichier non accepté.' })
    }
    const files = request.files('images', { size: '5mb', extnames: ['jpg', 'jpeg', 'png', 'webp'] })
    const images = await ContactAttachments.prepare(files)
    const payloadHash = createHash('sha256')
      .update(JSON.stringify({ ...contact, images: images.map((image) => image.sourceHash) }))
      .digest('hex')
    const existing = await db.from('contact_requests').where('id', id).first()
    if (existing) {
      if (existing.payload_hash !== payloadHash)
        return response.conflict({ message: 'Veuillez réessayer avec une nouvelle demande.' })
      return response.created({ message: 'Votre demande a bien été enregistrée.' })
    }
    const ip = request.header('x-real-ip') || request.ip()
    const bucket = Math.floor(Date.now() / 3600000)
    const key = createHmac('sha256', env.get('APP_KEY').release())
      .update(`${ip}:${bucket}`)
      .digest('hex')
    const written: string[] = []
    let committed = false
    let saved = false
    try {
      saved = await db.transaction(async (trx) => {
        await trx
          .table('contact_rate_limits')
          .insert({ key, attempts: 0, expires_at: new Date((bucket + 2) * 3600000) })
          .onConflict('key')
          .ignore()
        const allowed = await trx
          .from('contact_rate_limits')
          .where('key', key)
          .where('attempts', '<', 5)
          .increment('attempts', 1)
        if (!allowed) return false
        await trx
          .table('contact_requests')
          .insert({ id, payload_hash: payloadHash, ...contact, phone: contact.phone || null })

        const attachments = await ContactAttachments.save(images, id, written)
        if (attachments.length) await trx.table('contact_attachments').insert(attachments)
        return true
      })
      committed = saved
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
        const duplicate = await db.from('contact_requests').where('id', id).first()
        if (duplicate?.payload_hash === payloadHash)
          return response.created({ message: 'Votre demande a bien été enregistrée.' })
        if (duplicate)
          return response.conflict({ message: 'Veuillez réessayer avec une nouvelle demande.' })
      }
      throw error
    } finally {
      if (!committed && written.length) {
        // If the commit outcome is uncertain, preserve any potentially referenced files.
        try {
          const rows = await db
            .from('contact_attachments')
            .whereIn('storage_key', written)
            .select('storage_key')
          const referenced = new Set(rows.map((row) => row.storage_key))
          await ContactAttachments.discard(written.filter((fileKey) => !referenced.has(fileKey)))
        } catch {
          /* Leave files for later reconciliation when the database is reachable. */
        }
      }
    }
    if (!saved) {
      response.header('Retry-After', '3600')
      return response.tooManyRequests({
        message: 'Trop de demandes. Veuillez réessayer plus tard ou utiliser WhatsApp.',
      })
    }
    await new ContactNotification().deliver(id)
    return response.created({ message: 'Votre demande a bien été enregistrée.' })
  }
}
