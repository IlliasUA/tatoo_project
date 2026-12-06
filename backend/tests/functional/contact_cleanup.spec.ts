import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ContactCleanup from '#services/contact_cleanup'
import { attachmentDirectory } from '#services/contact_attachments'

const now = DateTime.fromISO('2026-12-02T12:00', { zone: 'Europe/Paris' }).toJSDate()
const cutoff = DateTime.fromJSDate(now, { zone: 'Europe/Paris' }).minus({ months: 6 }).toMillis()
const exists = async (path: string) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
async function request(notificationStatus = 'sent', offset = -1000) {
  const id = randomUUID()
  await db.table('contact_requests').insert({
    id,
    payload_hash: 'c'.repeat(64),
    name: 'Private Cleanup Client',
    email: 'cleanup@example.com',
    phone: '+33612345678',
    topic: 'tattoo',
    message: 'Private cleanup test message',
    notification_status: notificationStatus,
    archived_at: now,
    created_at: new Date(cutoff + offset),
  })
  return id
}
async function attachment(id: string) {
  const key = `${randomUUID()}.jpg`
  await db.table('contact_attachments').insert({
    id: randomUUID(),
    contact_request_id: id,
    storage_key: key,
    filename: 'reference.jpg',
    source_hash: 'd'.repeat(64),
    size: 7,
  })
  await mkdir(attachmentDirectory(), { recursive: true })
  await writeFile(join(attachmentDirectory(), key), 'private')
  return key
}

test.group('Contact cleanup', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Cleanup tests require isolated test storage and database')
    await db.from('contact_file_deletions').delete()
    await db.from('contact_requests').delete()
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })
  group.each.teardown(async () => {
    await db.from('contact_file_deletions').delete()
    await db.from('contact_requests').delete()
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('default mode changes neither old requests nor queued files', async ({ assert }) => {
    const id = await request()
    const key = await attachment(id)
    const queued = `${randomUUID()}.jpg`
    await writeFile(join(attachmentDirectory(), queued), 'queued')
    await db.table('contact_file_deletions').insert({ storage_key: queued })
    const report = await new ContactCleanup().run({ now })
    assert.equal(report.mode, 'preview')
    assert.isTrue('deletionEnabled' in report && !report.deletionEnabled)
    assert.isTrue('deletionQueue' in report && report.deletionQueue.pendingFiles === 1)
    assert.isTrue(Boolean(await db.from('contact_requests').where('id', id).first()))
    assert.isTrue(await exists(join(attachmentDirectory(), key)))
    assert.isTrue(await exists(join(attachmentDirectory(), queued)))
    const task = await db.from('contact_file_deletions').firstOrFail()
    assert.equal(task.attempts, 0)
  })

  test('apply removes expired archived statuses at the boundary, preserving active, fresh and sending requests', async ({
    assert,
  }) => {
    const old = []
    for (const status of ['sent', 'pending', 'failed', 'needs_attention']) {
      const id = await request(status, 0)
      old.push({ id, key: await attachment(id) })
    }
    const fresh = await request('sent', 1000)
    const freshKey = await attachment(fresh)
    const active = await request('failed', -100000)
    await db.from('contact_requests').where('id', active).update({ archived_at: null })
    const activeKey = await attachment(active)
    const busy = await request('sending')
    const busyKey = await attachment(busy)
    const orphan = `${randomUUID()}.jpg`
    await writeFile(join(attachmentDirectory(), orphan), 'unrelated')
    const report = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('deletedRequests' in report && report.deletedRequests === 4)
    assert.isTrue('deletedFiles' in report && report.deletedFiles === 4)
    assert.isTrue('skippedSending' in report && report.skippedSending === 1)
    for (const item of old) {
      assert.isNull(await db.from('contact_requests').where('id', item.id).first())
      assert.isFalse(await exists(join(attachmentDirectory(), item.key)))
    }
    assert.isTrue(await exists(join(attachmentDirectory(), freshKey)))
    assert.exists(await db.from('contact_requests').where('id', active).first())
    assert.isTrue(await exists(join(attachmentDirectory(), activeKey)))
    assert.isTrue(await exists(join(attachmentDirectory(), busyKey)))
    assert.isTrue(await exists(join(attachmentDirectory(), orphan)))
    await db.from('contact_requests').where('id', busy).update({ notification_status: 'sent' })
    const next = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('deletedRequests' in next && next.deletedRequests === 1)
    assert.isFalse(await exists(join(attachmentDirectory(), busyKey)))
    const output = JSON.stringify(report)
    for (const secret of [
      'cleanup@example.com',
      'Private Cleanup Client',
      '+33612345678',
      'Private cleanup test message',
      freshKey,
      busy,
      ...old.map((item) => item.id),
    ])
      assert.notInclude(output, secret)
  })

  test('a request restored after candidate selection is not removed by cleanup', async ({
    assert,
  }) => {
    const id = await request()
    const key = await attachment(id)
    const transaction = db.transaction.bind(db)
    let restored = false
    db.transaction = (async (callback: (trx: TransactionClientContract) => Promise<unknown>) => {
      if (!restored) {
        restored = true
        await db.from('contact_requests').where('id', id).update({ archived_at: null })
      }
      return transaction(callback)
    }) as typeof db.transaction
    try {
      const report = await new ContactCleanup().run({ apply: true, now })
      assert.isTrue('deletedRequests' in report && report.deletedRequests === 0)
    } finally {
      db.transaction = transaction
    }
    assert.exists(await db.from('contact_requests').where('id', id).first())
    assert.isTrue(await exists(join(attachmentDirectory(), key)))
  })

  test('database rollback preserves requests, files and does not commit deletion tasks', async ({
    assert,
  }) => {
    const id = await request()
    const key = await attachment(id)
    const transaction = db.transaction.bind(db)
    db.transaction = ((callback: (trx: TransactionClientContract) => Promise<unknown>) =>
      transaction(async (trx) => {
        await callback(trx)
        throw new Error('Simulated commit failure')
      })) as typeof db.transaction
    try {
      await assert.rejects(() => new ContactCleanup().run({ apply: true, now }))
    } finally {
      db.transaction = transaction
    }
    assert.isTrue(Boolean(await db.from('contact_requests').where('id', id).first()))
    assert.isTrue(await exists(join(attachmentDirectory(), key)))
    assert.isNull(await db.from('contact_file_deletions').first())
  })

  test('unmounted storage blocks apply before any request is removed', async ({ assert }) => {
    const id = await request()
    await assert.rejects(() => new ContactCleanup().run({ apply: true, now }))
    assert.isTrue(Boolean(await db.from('contact_requests').where('id', id).first()))
    assert.isNull(await db.from('contact_file_deletions').first())
  })

  test('file failure remains queued and a later apply completes without the parent record', async ({
    assert,
  }) => {
    const id = await request()
    const key = await attachment(id)
    const path = join(attachmentDirectory(), key)
    await rm(path)
    await mkdir(path)
    const first = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('pendingFiles' in first && first.pendingFiles === 1)
    assert.isNull(await db.from('contact_requests').where('id', id).first())
    const queued = await db.from('contact_file_deletions').where('storage_key', key).firstOrFail()
    assert.equal(queued.error_code, 'unexpected_entry_type')
    await rm(path, { recursive: true })
    await writeFile(path, 'private')
    const retry = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('pendingFiles' in retry && retry.pendingFiles === 0)
    assert.isFalse(await exists(path))
  })

  test('a crash after unlink resumes safely when the file is already absent', async ({
    assert,
  }) => {
    const id = await request()
    const key = await attachment(id)
    const transaction = db.transaction.bind(db)
    let calls = 0
    db.transaction = ((callback: (trx: TransactionClientContract) => Promise<unknown>) =>
      transaction(async (trx) => {
        const result = await callback(trx)
        if (++calls === 2) throw new Error('Simulated crash after unlink')
        return result
      })) as typeof db.transaction
    try {
      await assert.rejects(() => new ContactCleanup().run({ apply: true, now }))
    } finally {
      db.transaction = transaction
    }
    assert.isFalse(await exists(join(attachmentDirectory(), key)))
    assert.isTrue(
      Boolean(await db.from('contact_file_deletions').where('storage_key', key).first())
    )
    const retry = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('alreadyMissing' in retry && retry.alreadyMissing === 1)
    assert.isNull(await db.from('contact_file_deletions').first())
  })

  test('unsafe paths, symbolic links and still-referenced queue entries are never unlinked', async ({
    assert,
  }) => {
    const id = await request()
    const key = await attachment(id)
    await db
      .from('contact_attachments')
      .where('storage_key', key)
      .update({ storage_key: '../outside.jpg' })
    const linkedRequest = await request()
    const linkKey = await attachment(linkedRequest)
    const path = join(attachmentDirectory(), linkKey)
    await rm(path)
    await symlink(key, path)
    const fresh = await request('sent', 1000)
    const freshKey = await attachment(fresh)
    await db
      .table('contact_file_deletions')
      .insert([{ storage_key: freshKey }, { storage_key: '../outside.jpg' }])
    const report = await new ContactCleanup().run({ apply: true, now })
    assert.isTrue('skippedInvalidKeys' in report && report.skippedInvalidKeys === 1)
    assert.equal(await readFile(join(attachmentDirectory(), key), 'utf8'), 'private')
    assert.equal(await readFile(join(attachmentDirectory(), freshKey), 'utf8'), 'private')
    const tasks = await db.from('contact_file_deletions').select('error_code')
    assert.deepEqual(tasks.map((row) => row.error_code).sort(), [
      'invalid_storage_key',
      'still_referenced',
      'unexpected_entry_type',
    ])
  })

  test('concurrent cleanups delete each request and file only once', async ({ assert }) => {
    const id = await request()
    const key = await attachment(id)
    const reports = await Promise.all([
      new ContactCleanup().run({ apply: true, now }),
      new ContactCleanup().run({ apply: true, now }),
    ])
    assert.equal(
      reports.reduce(
        (n, report) => n + ('deletedRequests' in report ? report.deletedRequests : 0),
        0
      ),
      1
    )
    assert.isFalse(await exists(join(attachmentDirectory(), key)))
    assert.isNull(await db.from('contact_file_deletions').first())
  })
})
