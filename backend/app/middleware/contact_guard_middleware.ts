import { rm } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { contactEnabled } from '#services/contact_notification'
import { verifyContactTurnstile } from '#services/contact_turnstile'

function temporaryUploads(value: unknown): { tmpPath?: string }[] {
  if (!value || typeof value !== 'object') return []
  if ('isMultipartFile' in value) return [value as { tmpPath?: string }]
  return Object.values(value).flatMap(temporaryUploads)
}

export default class ContactGuardMiddleware {
  async handle({ request, response, route }: HttpContext, next: NextFn) {
    if (request.method() !== 'POST' || route?.pattern !== '/api/contact') return next()
    response.header('Cache-Control', 'no-store')
    try {
      if (
        new URL(request.header('origin') || '').host !==
        (request.header('x-forwarded-host') || request.header('host'))
      ) {
        return response.forbidden({ message: 'Origine non autorisée.' })
      }
    } catch {
      return response.forbidden({ message: 'Origine non autorisée.' })
    }
    const type = request.header('content-type') || ''
    if (
      request.header('x-requested-with') !== 'XMLHttpRequest' ||
      !(type.startsWith('application/json') || type.startsWith('multipart/form-data;'))
    ) {
      return response.unsupportedMediaType({ message: 'Format non accepté.' })
    }
    if (!contactEnabled())
      return response.serviceUnavailable({
        message:
          'Le formulaire sera disponible prochainement. Contactez Alina sur WhatsApp ou Instagram.',
      })
    // Bound file parsing/decoding attempts as well as successfully stored requests.
    const bucket = Math.floor(Date.now() / 3600000)
    const ip = request.header('x-real-ip') || request.ip()
    const key = createHmac('sha256', env.get('APP_KEY').release())
      .update(`parse:${ip}:${bucket}`)
      .digest('hex')
    const allowed = await db.transaction(async (trx) => {
      await trx
        .table('contact_rate_limits')
        .insert({ key, attempts: 0, expires_at: new Date((bucket + 2) * 3600000) })
        .onConflict('key')
        .ignore()
      return trx
        .from('contact_rate_limits')
        .where('key', key)
        .where('attempts', '<', 20)
        .increment('attempts', 1)
    })
    if (!allowed) {
      response.header('Retry-After', '3600')
      return response.tooManyRequests({
        message:
          'Trop de tentatives. Réessayez plus tard ou contactez Alina sur WhatsApp ou Instagram.',
      })
    }
    const verification = await verifyContactTurnstile(request.header('x-turnstile-token'), ip)
    if (verification === 'unavailable') {
      return response.serviceUnavailable({
        message: 'La vérification de sécurité est indisponible. Réessayez plus tard.',
      })
    }
    if (verification !== 'accepted') {
      return response.forbidden({
        message: 'Veuillez recommencer la vérification de sécurité.',
      })
    }
    try {
      return await next()
    } finally {
      const files = temporaryUploads(request.allFiles())
      await Promise.all(
        files.filter((file) => file.tmpPath).map((file) => rm(file.tmpPath!, { force: true }))
      )
    }
  }
}
