import { lstat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { attachmentDirectory } from '#services/contact_attachments'
import ContactRetentionPreview from '#services/contact_retention_preview'

const validKey = (key: string) => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}\.jpg$/i.test(key)
const batchSize = 100

export default class ContactCleanup {
  async run({ apply = false, now = new Date() } = {}) {
    if (!apply) {
      const report = await new ContactRetentionPreview().generate(now)
      const schemaReady = await db.connection().schema.hasTable('contact_file_deletions')
      const pending = schemaReady
        ? await db.from('contact_file_deletions').count('* as total').first()
        : null
      return {
        ...report,
        deletionQueue: { schemaReady, pendingFiles: pending ? Number(pending.total) : null },
      }
    }
    const date = DateTime.fromJSDate(now, { zone: 'Europe/Paris' })
    if (!date.isValid) throw new Error('Invalid cleanup date')
    if (!(await db.connection().schema.hasTable('contact_file_deletions')))
      throw new Error('Cleanup migration is required')
    // Fail before deleting records if the private volume is not mounted here.
    const root = await lstat(attachmentDirectory())
    if (!root.isDirectory() || root.isSymbolicLink())
      throw new Error('Private storage is unavailable')
    const cutoff = date.minus({ months: 6 }).toJSDate()
    let deletedRequests = 0
    let scheduledFiles = 0
    let skippedSending = 0
    let skippedInvalidKeys = 0
    let cursor = ''
    for (;;) {
      const candidates = await db
        .from('contact_requests')
        .select('id')
        .whereNotNull('archived_at')
        .where('created_at', '<=', cutoff)
        .where('id', '>', cursor)
        .orderBy('id')
        .limit(batchSize)
      if (!candidates.length) break
      cursor = candidates.at(-1)!.id
      const batch = await db.transaction(async (trx) => {
        // Lock the same parent rows used by mail claims before touching their attachments.
        const rows = await trx
          .from('contact_requests')
          .select('id', 'notification_status')
          .whereIn(
            'id',
            candidates.map((row) => row.id)
          )
          .where('created_at', '<=', cutoff)
          .whereNotNull('archived_at')
          .orderBy('id')
          .forUpdate()
        const idle = rows.filter((row) => row.notification_status !== 'sending')
        const attachments = idle.length
          ? await trx
              .from('contact_attachments')
              .select('contact_request_id', 'storage_key')
              .whereIn(
                'contact_request_id',
                idle.map((row) => row.id)
              )
              .forUpdate()
          : []
        const unsafe = new Set(
          attachments
            .filter((row) => !validKey(row.storage_key))
            .map((row) => row.contact_request_id)
        )
        const ids = idle.filter((row) => !unsafe.has(row.id)).map((row) => row.id)
        const keys = attachments
          .filter((row) => !unsafe.has(row.contact_request_id))
          .map((row) => ({ storage_key: row.storage_key }))
        if (keys.length)
          await trx.table('contact_file_deletions').insert(keys).onConflict('storage_key').ignore()
        // The foreign key removes attachment metadata; queued keys survive that cascade.
        const deleted = ids.length
          ? await trx.from('contact_requests').whereIn('id', ids).delete()
          : 0
        return { deleted, files: keys.length, busy: rows.length - idle.length, unsafe: unsafe.size }
      })
      deletedRequests += Number(batch.deleted)
      scheduledFiles += batch.files
      skippedSending += batch.busy
      skippedInvalidKeys += batch.unsafe
    }
    const { deletedFiles, alreadyMissing, failedFiles, pendingFiles } = await this.drainFiles()
    const result = {
      mode: 'apply',
      months: 6,
      dateBasis: 'created_at',
      archivedOnly: true,
      cutoffInclusive: cutoff.toISOString(),
      deletedRequests,
      scheduledFiles,
      deletedFiles,
      alreadyMissing,
      failedFiles,
      pendingFiles,
      skippedSending,
      skippedInvalidKeys,
    }
    logger.info({ event: 'contact_cleanup_finished', ...result })
    return result
  }
  // Drain only queued files; this method never deletes contact request rows.
  async drainFiles(keys?: string[]) {
    let deletedFiles = 0
    let alreadyMissing = 0
    let failedFiles = 0
    let cursor = ''
    for (;;) {
      const tasks = await db
        .from('contact_file_deletions')
        .select('storage_key')
        .where('storage_key', '>', cursor)
        .if(keys !== undefined, (query) => query.whereIn('storage_key', keys || []))
        .orderBy('storage_key')
        .limit(batchSize)
      if (!tasks.length) break
      cursor = tasks.at(-1)!.storage_key
      for (const task of tasks) {
        const outcome = await db.transaction(async (trx) => {
          const queued = await trx
            .from('contact_file_deletions')
            .where('storage_key', task.storage_key)
            .forUpdate()
            .first()
          if (!queued) return 'claimed_elsewhere'
          let code: string | null = validKey(queued.storage_key) ? null : 'invalid_storage_key'
          if (!code) {
            // This indexed lock also prevents a key from being reattached while unlinking.
            const referenced = await trx
              .from('contact_attachments')
              .where('storage_key', queued.storage_key)
              .forUpdate()
              .first()
            if (referenced) code = 'still_referenced'
          }
          let absent = false
          if (!code) {
            try {
              const path = join(attachmentDirectory(), queued.storage_key)
              const info = await lstat(path)
              if (!info.isFile()) code = 'unexpected_entry_type'
              else await unlink(path)
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') absent = true
              else code = 'file_delete_failed'
            }
          }
          if (code) {
            await trx
              .from('contact_file_deletions')
              .where('storage_key', queued.storage_key)
              .update({ attempts: db.raw('attempts + 1'), error_code: code })
            // Do not log paths, identifiers, exception objects or request content.
            logger.warn({ event: 'contact_cleanup_file_pending', code })
            return 'failed'
          }
          await trx.from('contact_file_deletions').where('storage_key', queued.storage_key).delete()
          return absent ? 'missing' : 'deleted'
        })
        if (outcome === 'deleted') deletedFiles++
        if (outcome === 'missing') alreadyMissing++
        if (outcome === 'failed') failedFiles++
      }
    }
    const pending = await db.from('contact_file_deletions').count('* as total').first()
    return { deletedFiles, alreadyMissing, failedFiles, pendingFiles: Number(pending?.total || 0) }
  }
}
