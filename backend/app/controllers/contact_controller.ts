import { createHash, createHmac } from 'node:crypto'
import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import { contactValidator } from '#validators/contact'
import ContactNotification, { contactEnabled } from '#services/contact_notification'
import ContactAttachments from '#services/contact_attachments'
import { turnstileSettings } from '#services/contact_turnstile'
import ContactStorage from '#services/contact_storage'
import TelegramNotifications from '#services/telegram_notifications'
import AdminPush from '#services/admin_push'
import { attachmentDirectory } from '#services/contact_attachments'

export default class ContactController {
  config({ response }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    const turnstile = turnstileSettings()
    return {
      enabled: contactEnabled() && (!turnstile.required || turnstile.configured),
      turnstile: {
        required: turnstile.required,
        siteKey: turnstile.configured ? turnstile.siteKey : null,
      },
    }
  }
  async store({ request, response }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    if (request.input('website'))
      return response.created({ message: 'Votre demande a bien été enregistrée.' })
    const data = await request.validateUsing(contactValidator)
    const contactMethod = request.input('contactMethod')
    const privacyAccepted = request.input('privacyAccepted')
    if (!['whatsapp', 'instagram', 'email'].includes(contactMethod))
      return response.unprocessableEntity({ errors: [{ field: 'contactMethod' }] })
    if (privacyAccepted !== 'on' && privacyAccepted !== true)
      return response.unprocessableEntity({ errors: [{ field: 'privacyAccepted' }] })
    if (
      (contactMethod === 'whatsapp' && (!data.phone || data.email || data.instagram)) ||
      (contactMethod === 'instagram' && (!data.instagram || data.email || data.phone)) ||
      (contactMethod === 'email' && (!data.email || data.phone || data.instagram))
    )
      return response.unprocessableEntity({ errors: [{ field: contactMethod === 'whatsapp' ? 'phone' : contactMethod }] })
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
    const day = DateTime.now().setZone('Europe/Paris').startOf('day')
    const nextDay = day.plus({ days: 1 })
    const dailyKey = createHash('sha256').update(`contact:daily:${day.toISODate()}`).digest('hex')
    let dailyLimitReached = false
    const written: string[] = []
    let committed = false
    let saved = false
    try {
      saved = await db.transaction(async (trx) => {
        // Lock the shared daily counter first so concurrent requests cannot exceed the quota.
        await trx
          .table('contact_rate_limits')
          .insert({ key: dailyKey, attempts: 0, expires_at: nextDay.plus({ days: 1 }).toJSDate() })
          .onConflict('key')
          .merge({ key: dailyKey })
        const daily = await trx
          .from('contact_rate_limits')
          .where('key', dailyKey)
          .forUpdate()
          .firstOrFail()
        let dailyUsed = Number(daily.attempts)
        if (dailyUsed === 0) {
          // Include requests accepted earlier today, before this limit was introduced.
          const existingToday = await trx
            .from('contact_requests')
            .whereRaw('created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)', [
              day.toSeconds(),
              nextDay.toSeconds(),
            ])
            .count('* as total')
            .first()
          dailyUsed = Number(existingToday?.total || 0)
          if (dailyUsed)
            await trx
              .from('contact_rate_limits')
              .where('key', dailyKey)
              .update({ attempts: dailyUsed })
        }
        if (dailyUsed >= 50) {
          dailyLimitReached = true
          return false
        }
        await trx
          .table('contact_rate_limits')
          .insert({ key, attempts: 0, expires_at: new Date((bucket + 2) * 3600000) })
          .onConflict('key')
          .ignore()
        const allowed = await trx
          .from('contact_rate_limits')
          .where('key', key)
          .where('attempts', '<', 3)
          .increment('attempts', 1)
        if (!allowed) return false
        await trx
          .from('contact_rate_limits')
          .where('key', dailyKey)
          .update({ attempts: dailyUsed + 1 })
        await ContactStorage.check(
          trx,
          attachmentDirectory(),
          images.reduce((total, image) => total + image.content.length, 0)
        )
        await trx.table('contact_requests').insert({
          id,
          payload_hash: payloadHash,
          ...contact,
          contact_method: contactMethod,
          email: contact.email || null,
          phone: contact.phone || null,
          instagram: contact.instagram || null,
        })

        const attachments = await ContactAttachments.save(images, id, written)
        if (attachments.length) await trx.table('contact_attachments').insert(attachments)
        await new TelegramNotifications().received(trx, { id, topic: contact.topic })
        await new AdminPush().received(trx, id)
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
      const retryAt = dailyLimitReached ? nextDay.toSeconds() : (bucket + 1) * 3600
      response.header('Retry-After', String(Math.max(1, Math.ceil(retryAt - Date.now() / 1000))))
      return response.tooManyRequests({
        message: dailyLimitReached
          ? 'La limite quotidienne de demandes est atteinte. Réessayez demain ou contactez Alina sur WhatsApp.'
          : 'Trop de demandes. Veuillez réessayer plus tard ou utiliser WhatsApp.',
      })
    }
    await new ContactNotification().deliver(id)
    return response.created({ message: 'Votre demande a bien été enregistrée.' })
  }
}
