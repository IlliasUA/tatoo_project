import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import {
  access,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import ContactRetentionPreview from '#services/contact_retention_preview'
import { attachmentDirectory } from '#services/contact_attachments'

const directory = () => attachmentDirectory()
async function fileSnapshot() {
  const result = []
  const names = await readdir(directory())
  for (const name of names.sort()) {
    const path = join(directory(), name)
    const info = await lstat(path)
    let content: string | null = null
    if (info.isFile()) {
      const data = await readFile(path)
      content = data.toString('hex')
    } else if (info.isSymbolicLink()) content = await readlink(path)
    result.push({ name, size: info.size, modified: info.mtimeMs, content })
  }
  return result
}

test.group('Contact retention preview', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Retention tests require the isolated test database and storage')
    await db.from('contact_requests').delete()
    await rm(directory(), { recursive: true, force: true })
  })
  group.each.teardown(async () => {
    await db.from('contact_requests').delete()
    await rm(directory(), { recursive: true, force: true })
  })

  test('uses six calendar months in Paris and does not create missing storage', async ({
    assert,
  }) => {
    const preview = new ContactRetentionPreview()
    const report = await preview.generate(
      DateTime.fromISO('2026-12-02T12:00', { zone: 'Europe/Paris' }).toJSDate()
    )
    assert.equal(report.policy.cutoffInclusive, '2026-06-02T10:00:00.000Z')
    const monthEnd = await preview.generate(
      DateTime.fromISO('2026-03-31T12:00', { zone: 'Europe/Paris' }).toJSDate()
    )
    assert.equal(monthEnd.policy.cutoffInclusive, '2025-09-30T10:00:00.000Z')
    assert.equal(report.mode, 'preview')
    assert.isFalse(report.deletionEnabled)
    assert.equal(report.requests.total, 0)
    assert.equal(report.attachments.diskFileCount, 0)
    assert.include(report.warnings, 'storage_directory_missing')
    let exists = true
    try {
      await access(directory())
    } catch {
      exists = false
    }
    assert.isFalse(exists)
  })

  test('counts only archived requests at the boundary, preserves active requests and never changes data', async ({
    assert,
  }) => {
    const now = DateTime.fromISO('2026-12-02T12:00', { zone: 'Europe/Paris' })
    const cutoff = now.minus({ months: 6 }).toMillis()
    const states = [
      ['closed', 'sent'],
      ['new', 'pending'],
      ['new', 'failed'],
      ['new', 'needs_attention'],
      ['new', 'sending'],
      ['new', 'sent'],
    ]
    const rows = states.map(([status, notificationStatus], index) => ({
      id: randomUUID(),
      payload_hash: 'a'.repeat(64),
      name: 'Private Test Client',
      email: 'private-client@example.com',
      phone: '+33612345678',
      topic: 'tattoo',
      message: 'Private test message that must never appear in the report',
      status,
      notification_status: notificationStatus,
      archived_at: now.toJSDate(),
      created_at: new Date(cutoff + (index === 5 ? 1000 : index === 3 ? 0 : -1000)),
    }))
    await db.table('contact_requests').insert(rows)
    await db.table('contact_requests').insert({ ...rows[0]!, id: randomUUID(), archived_at: null })
    const attachments = [
      { request: rows[1]!, key: 'private-old.jpg', content: 'old!', size: 4 },
      { request: rows[5]!, key: 'private-recent.jpg', content: 'recent', size: 6 },
      { request: rows[2]!, key: 'private-missing.jpg', content: null, size: 8 },
    ]
    await mkdir(directory(), { recursive: true })
    for (const item of attachments) {
      await db.table('contact_attachments').insert({
        id: randomUUID(),
        contact_request_id: item.request.id,
        storage_key: item.key,
        filename: 'private-original.jpg',
        source_hash: 'b'.repeat(64),
        size: item.size,
      })
      if (item.content) await writeFile(join(directory(), item.key), item.content)
    }
    await writeFile(join(directory(), 'private-orphan.jpg'), 'loose')
    await mkdir(join(directory(), 'unexpected-directory'))
    await symlink('private-recent.jpg', join(directory(), 'private-link.jpg'))
    const beforeRequests = await db.from('contact_requests').select('*').orderBy('id')
    const beforeAttachments = await db.from('contact_attachments').select('*').orderBy('id')
    const beforeFiles = await fileSnapshot()
    const report = await new ContactRetentionPreview().generate(now.toJSDate())
    assert.equal(report.requests.total, 7)
    assert.equal(report.requests.pastRetention, 5)
    assert.isTrue(report.policy.archivedOnly)
    for (const status of ['pending', 'failed', 'needs_attention', 'sending']) {
      assert.equal(
        report.requests.byStatus.find((row) => row.notificationStatus === status)?.pastRetention,
        1
      )
    }
    assert.equal(report.attachments.referencedCount, 3)
    assert.equal(report.attachments.declaredBytes, 18)
    assert.equal(report.attachments.pastRetentionCount, 2)
    assert.equal(report.attachments.pastRetentionDeclaredBytes, 12)
    assert.equal(report.attachments.diskFileCount, 3)
    assert.equal(report.attachments.diskFileBytes, 15)
    assert.equal(report.attachments.pastRetentionFileBytes, 4)
    assert.equal(report.attachments.missingReferencedCount, 1)
    assert.equal(report.attachments.unreferencedCount, 1)
    assert.equal(report.attachments.unreferencedBytes, 5)
    assert.equal(report.attachments.skippedEntries, 2)
    const output = JSON.stringify(report)
    for (const secret of [
      rows[0]!.email,
      rows[0]!.name,
      rows[0]!.phone,
      rows[0]!.message,
      ...rows.map((row) => row.id),
      ...attachments.map((item) => item.key),
      'private-orphan.jpg',
      'private-original.jpg',
    ]) {
      assert.notInclude(output, secret)
    }
    assert.deepEqual(await db.from('contact_requests').select('*').orderBy('id'), beforeRequests)
    assert.deepEqual(
      await db.from('contact_attachments').select('*').orderBy('id'),
      beforeAttachments
    )
    assert.deepEqual(await fileSnapshot(), beforeFiles)
  })
})
