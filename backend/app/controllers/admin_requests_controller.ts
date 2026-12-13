import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { administrator } from '#services/admin_security'
import { attachmentDirectory } from '#services/contact_attachments'
import ContactCleanup from '#services/contact_cleanup'

const uuid = (value: string) => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
const safeKey = (value: string) => uuid(value.replace(/\.jpg$/, '')) && value.endsWith('.jpg')
const unauthorized = (ctx: HttpContext) =>
  ctx.response.unauthorized({ message: 'Votre session a expiré. Reconnectez-vous.' })
const missing = (ctx: HttpContext) =>
  ctx.response.notFound({ message: 'Cette demande ou cette image n’est plus disponible.' })
const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null)

export default class AdminRequestsController {
  async unreadCount(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const row = await db
      .from('contact_requests')
      .whereNull('read_at')
      .whereNull('archived_at')
      .count('* as total')
      .first()
    return { unread: Number(row?.total || 0) }
  }

  async markRead(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const id = String(ctx.params.id)
    if (!uuid(id)) return missing(ctx)
    const changed = await db
      .from('contact_requests')
      .where('id', id)
      .whereNull('read_at')
      .update({ read_at: new Date() })
    if (!changed && !(await db.from('contact_requests').where('id', id).first()))
      return missing(ctx)
    return { read: true }
  }

  async index(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const {
      page = '1',
      from = '',
      to = '',
      status = '',
      notification = '',
      view = 'all',
    } = ctx.request.qs()
    if (
      !/^\d{1,6}$/.test(String(page)) ||
      Number(page) < 1 ||
      ![from, to, status, notification, view].every((value) => typeof value === 'string') ||
      !['all', 'received', 'archive', 'not_sent'].includes(view) ||
      (status && !/^[a-z_]{1,30}$/.test(status)) ||
      (notification &&
        !['pending', 'sending', 'sent', 'failed', 'needs_attention', 'not_sent'].includes(
          notification
        ))
    ) {
      return ctx.response.badRequest({ message: 'Vérifiez les filtres sélectionnés.' })
    }
    const parseDate = (value: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) ? DateTime.fromISO(value, { zone: 'Europe/Paris' }) : null
    const start = from ? parseDate(from) : null
    const end = to ? parseDate(to) : null
    if ((from && !start?.isValid) || (to && !end?.isValid) || (start && end && start > end)) {
      return ctx.response.badRequest({ message: 'Vérifiez les dates de début et de fin.' })
    }
    const query = db.from('contact_requests')
    if (view === 'archive') query.whereNotNull('archived_at')
    else if (view !== 'all') query.whereNull('archived_at')
    if (view === 'not_sent') query.whereNot('notification_status', 'sent')
    if (start) query.where('created_at', '>=', start.startOf('day').toJSDate())
    if (end) query.where('created_at', '<', end.plus({ days: 1 }).startOf('day').toJSDate())
    if (status) query.where('status', status)
    if (notification === 'not_sent') query.whereNot('notification_status', 'sent')
    else if (notification) query.where('notification_status', notification)
    const count = await query.clone().count('* as total').first()
    const total = Number(count?.total || 0)
    const pages = Math.max(1, Math.ceil(total / 10))
    const currentPage = Math.min(Number(page), pages)
    const rows = await query
      .select(
        'id',
        'name',
        'topic',
        'status',
        'created_at',
        'notification_status',
        'message',
        'read_at',
        'archived_at',
        'notified_at'
      )
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .offset((currentPage - 1) * 10)
      .limit(10)
    const statuses = await db
      .from('contact_requests')
      .distinct('status')
      .orderBy('status')
      .limit(50)
    return {
      items: rows.map(({ message, ...row }) => ({
        ...row,
        preview: message.slice(0, 120),
        created_at: iso(row.created_at),
        read_at: iso(row.read_at),
        archived_at: iso(row.archived_at),
        notified_at: iso(row.notified_at),
      })),
      total,
      page: currentPage,
      pages,
      statuses: statuses.map((row) => row.status),
    }
  }

  async show(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const id = String(ctx.params.id)
    if (!uuid(id)) return missing(ctx)
    const row = await db
      .from('contact_requests')
      .where('id', id)
      .select(
        'id',
        'name',
        'email',
        'contact_method',
        'phone',
        'instagram',
        'topic',
        'message',
        'status',
        'created_at',
        'archived_at',
        'notification_status',
        'notification_attempts',
        'notification_error_code',
        'notification_stop_reason',
        'notification_next_attempt_at',
        'notified_at'
      )
      .first()
    if (!row) return missing(ctx)
    const attachments = await db
      .from('contact_attachments')
      .where('contact_request_id', id)
      .select('id', 'size')
      .orderBy('id')
    return {
      ...row,
      created_at: iso(row.created_at),
      archived_at: iso(row.archived_at),
      archive_expired:
        new Date(row.created_at) <=
        DateTime.now().setZone('Europe/Paris').minus({ months: 6 }).toJSDate(),
      notified_at: iso(row.notified_at),
      notification_next_attempt_at: iso(row.notification_next_attempt_at),
      attachments: attachments.map((file) => ({
        id: file.id,
        size: Number(file.size),
        url: `/api/admin/requests/${id}/attachments/${file.id}`,
      })),
    }
  }

  async attachment(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const id = String(ctx.params.id)
    const attachment = String(ctx.params.attachment)
    if (!uuid(id) || !uuid(attachment)) return missing(ctx)
    const row = await db
      .from('contact_attachments')
      .where('id', attachment)
      .where('contact_request_id', id)
      .first()
    if (!row || !safeKey(row.storage_key)) return missing(ctx)
    try {
      const root = await lstat(attachmentDirectory())
      if (!root.isDirectory() || root.isSymbolicLink()) return missing(ctx)
      const file = await open(
        join(attachmentDirectory(), row.storage_key),
        constants.O_RDONLY | constants.O_NOFOLLOW
      )
      try {
        const info = await file.stat()
        if (!info.isFile() || info.size > 10 * 1024 ** 2) return missing(ctx)
        ctx.response.header('Content-Type', 'image/jpeg')
        ctx.response.header('Content-Disposition', 'inline; filename="reference.jpg"')
        return ctx.response.send(await file.readFile())
      } finally {
        await file.close()
      }
    } catch {
      return missing(ctx)
    }
  }

  async archive(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const id = String(ctx.params.id)
    if (!uuid(id)) return missing(ctx)
    const archived = ctx.request.input('archived')
    if (typeof archived !== 'boolean')
      return ctx.response.badRequest({ message: 'Choisissez une action d’archivage valide.' })
    const outcome = await db.transaction(async (trx) => {
      const row = await trx.from('contact_requests').where('id', id).forUpdate().first()
      if (!row) return { state: 'missing' as const }
      const expired =
        new Date(row.created_at) <=
        DateTime.now().setZone('Europe/Paris').minus({ months: 6 }).toJSDate()
      if (archived && !row.archived_at && expired && ctx.request.input('confirmation') !== id)
        return { state: 'confirmation' as const }
      const archivedAt = archived ? row.archived_at || new Date() : null
      await trx.from('contact_requests').where('id', id).update({ archived_at: archivedAt })
      return { state: 'updated' as const, archivedAt }
    })
    if (outcome.state === 'missing') return missing(ctx)
    if (outcome.state === 'confirmation')
      return ctx.response.conflict({
        message:
          'Cette demande a plus de six mois. Confirmez son archivage avant le prochain nettoyage.',
      })
    return { archived_at: iso(outcome.archivedAt) }
  }

  async destroy(ctx: HttpContext) {
    if (!(await administrator(ctx))) return unauthorized(ctx)
    const id = String(ctx.params.id)
    if (!uuid(id)) return missing(ctx)
    if (ctx.request.input('confirmation') !== id)
      return ctx.response.badRequest({ message: 'Confirmez la suppression de cette demande.' })
    const outcome = await db.transaction(async (trx) => {
      const row = await trx.from('contact_requests').where('id', id).forUpdate().first()
      if (!row) return { state: 'missing' as const, keys: [] }
      if (row.notification_status === 'sending') return { state: 'sending' as const, keys: [] }
      const files = await trx
        .from('contact_attachments')
        .where('contact_request_id', id)
        .forUpdate()
        .select('storage_key')
      if (files.some((file) => !safeKey(file.storage_key)))
        return { state: 'unsafe' as const, keys: [] }
      const keys: string[] = files.map((file) => file.storage_key)
      if (keys.length)
        await trx
          .table('contact_file_deletions')
          .insert(keys.map((storage_key) => ({ storage_key })))
          .onConflict('storage_key')
          .ignore()
      await trx.from('contact_requests').where('id', id).delete()
      return { state: 'deleted' as const, keys }
    })
    if (outcome.state === 'missing') return missing(ctx)
    if (outcome.state !== 'deleted')
      return ctx.response.conflict({
        message:
          outcome.state === 'sending'
            ? 'Un e-mail est en cours d’envoi. Réessayez dans quelques instants.'
            : 'La suppression est suspendue : le stockage doit être vérifié.',
      })
    // Queue survives DB commit or a failed unlink; never run age-based cleanup here.
    try {
      const root = await lstat(attachmentDirectory())
      if (root.isDirectory() && !root.isSymbolicLink())
        await new ContactCleanup().drainFiles(outcome.keys)
    } catch {
      /* The durable queue will be retried by scheduled cleanup. */
    }
    const pending = outcome.keys.length
      ? await db
          .from('contact_file_deletions')
          .whereIn('storage_key', outcome.keys)
          .count('* as total')
          .first()
      : null
    return { deleted: true, pendingFiles: Number(pending?.total || 0) }
  }
}
