import { lstat, readdir, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { attachmentDirectory } from '#services/contact_attachments'

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

export default class ContactRetentionPreview {
  async generate(now = new Date()) {
    const checkedAt = DateTime.fromJSDate(now, { zone: 'Europe/Paris' })
    if (!checkedAt.isValid) throw new Error('Invalid preview date')
    // Calendar months from receipt; only archived requests are eligible.
    const cutoff = checkedAt.minus({ months: 6 }).toJSDate()
    const { groups, attachments } = await db.transaction(async (trx) => {
      const requestGroups = await trx
        .from('contact_requests')
        .select('status', 'notification_status')
        .count('* as total')
        .select(
          db.raw(
            'SUM(CASE WHEN archived_at IS NOT NULL AND created_at <= ? THEN 1 ELSE 0 END) AS past_retention',
            [cutoff]
          )
        )
        .groupBy('status', 'notification_status')
        .orderBy('status')
        .orderBy('notification_status')
      const attachmentRows = await trx
        .from('contact_attachments')
        .join('contact_requests', 'contact_requests.id', 'contact_attachments.contact_request_id')
        .select(
          'storage_key',
          'size',
          'contact_requests.created_at',
          'contact_requests.archived_at'
        )
      return { groups: requestGroups, attachments: attachmentRows }
    })
    const byStatus = groups.map((row) => ({
      status: row.status as string,
      notificationStatus: row.notification_status as string,
      total: Number(row.total),
      pastRetention: Number(row.past_retention),
    }))
    const referenced = new Set(attachments.map((row) => row.storage_key as string))
    const pastRetention = attachments.filter(
      (row) => row.archived_at && new Date(row.created_at) <= cutoff
    )
    const pastRetentionKeys = new Set(pastRetention.map((row) => row.storage_key as string))
    const directory = attachmentDirectory()
    const warnings = new Set<string>()
    const diskFiles = new Set<string>()
    let fileBytes = 0
    let pastRetentionFileBytes = 0
    let unreferencedCount = 0
    let unreferencedBytes = 0
    let skippedEntries = 0
    let entries: string[] = []
    try {
      entries = await readdir(directory)
    } catch (error) {
      if (!missing(error)) throw error
      warnings.add('storage_directory_missing')
    }
    for (const name of entries) {
      let info
      try {
        info = await lstat(join(directory, name))
      } catch (error) {
        if (!missing(error)) throw error
        warnings.add('storage_changed_during_scan')
        continue
      }
      // Do not traverse directories or follow symbolic links.
      if (!info.isFile()) {
        skippedEntries++
        continue
      }
      diskFiles.add(name)
      fileBytes += info.size
      if (pastRetentionKeys.has(name)) pastRetentionFileBytes += info.size
      if (!referenced.has(name)) {
        unreferencedCount++
        unreferencedBytes += info.size
      }
    }
    let capacityBytes: number | null = null
    let availableBytes: number | null = null
    try {
      const disk = await statfs(directory)
      capacityBytes = disk.blocks * disk.bsize
      availableBytes = disk.bavail * disk.bsize
    } catch (error) {
      if (!missing(error)) throw error
      warnings.add('storage_directory_missing')
    }
    return {
      mode: 'preview',
      deletionEnabled: false,
      policy: {
        months: 6,
        timezone: 'Europe/Paris',
        dateBasis: 'created_at',
        checkedAt: checkedAt.toISO(),
        cutoffInclusive: cutoff.toISOString(),
        allStatusesIncluded: true,
        archivedOnly: true,
      },
      requests: {
        total: byStatus.reduce((n, row) => n + row.total, 0),
        pastRetention: byStatus.reduce((n, row) => n + row.pastRetention, 0),
        byStatus,
      },
      attachments: {
        referencedCount: attachments.length,
        declaredBytes: attachments.reduce((n, row) => n + Number(row.size), 0),
        pastRetentionCount: pastRetention.length,
        pastRetentionDeclaredBytes: pastRetention.reduce((n, row) => n + Number(row.size), 0),
        diskFileCount: diskFiles.size,
        diskFileBytes: fileBytes,
        pastRetentionFileBytes,
        missingReferencedCount: attachments.filter((row) => !diskFiles.has(row.storage_key)).length,
        unreferencedCount,
        unreferencedBytes,
        skippedEntries,
      },
      storage: { capacityBytes, availableBytes },
      warnings: [...warnings],
      note: 'Read-only snapshot. Concurrent submissions may change file counts. Unreferenced files require review. Email copies are not inspected.',
    }
  }
}
