import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import type { ApplicationService } from '@adonisjs/core/types'
import Schedule from '#services/contact_cleanup_schedule'
import Cleanup from '#services/contact_cleanup'
import CleanupProvider from '#providers/contact_cleanup_provider'
import { attachmentDirectory } from '#services/contact_attachments'

const now = new Date('2026-12-02T11:00:00Z')
const nextDay = new Date('2026-12-02T23:00:00Z')
async function stateOf(result: ReturnType<Schedule['tick']>) {
  const report = await result
  return report.state
}
async function expired() {
  const id = randomUUID()
  const key = `${randomUUID()}.jpg`
  await db.table('contact_requests').insert({
    id,
    payload_hash: 'a'.repeat(64),
    name: 'Private Client',
    email: 'private@example.com',
    topic: 'tattoo',
    message: 'A private message',
    created_at: new Date('2026-05-01T10:00:00Z'),
    archived_at: now,
  })
  await db.table('contact_attachments').insert({
    id: randomUUID(),
    contact_request_id: id,
    storage_key: key,
    filename: 'reference.jpg',
    source_hash: 'b'.repeat(64),
    size: 3,
  })
  await writeFile(join(attachmentDirectory(), key), 'img')
  return { id, key }
}

test.group('Daily contact cleanup', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Schedule tests require isolated database and storage')
    env.set('CONTACT_CLEANUP_ENABLED', true)
    await db.from('contact_file_deletions').delete()
    await db.from('contact_requests').delete()
    await db.from('contact_cleanup_schedule').where('id', 1).update({
      last_attempt_day: null,
      last_success_day: null,
      started_at: null,
      finished_at: null,
      error_code: null,
    })
    await rm(attachmentDirectory(), { recursive: true, force: true })
    await mkdir(attachmentDirectory(), { recursive: true })
  })
  group.each.teardown(async () => {
    env.set('CONTACT_CLEANUP_ENABLED', false)
    await db.from('contact_file_deletions').delete()
    await db.from('contact_requests').delete()
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('disabled flag prevents automatic deletion', async ({ assert }) => {
    const item = await expired()
    env.set('CONTACT_CLEANUP_ENABLED', false)
    assert.equal(await stateOf(new Schedule().tick(now)), 'disabled')
    assert.isTrue(Boolean(await db.from('contact_requests').where('id', item.id).first()))
    await access(join(attachmentDirectory(), item.key))
    const row = await db.from('contact_cleanup_schedule').where('id', 1).firstOrFail()
    assert.isNull(row.last_attempt_day)
  })

  test('daily run removes expired data once and persists across restart using the Paris date', async ({
    assert,
  }) => {
    const first = await expired()
    assert.equal(await stateOf(new Schedule().tick(now)), 'complete')
    assert.isNull(await db.from('contact_requests').where('id', first.id).first())
    const second = await expired()
    assert.equal(
      await stateOf(new Schedule().tick(new Date('2026-12-02T22:59:00Z'))),
      'already_ran'
    )
    assert.isTrue(Boolean(await db.from('contact_requests').where('id', second.id).first()))
    assert.equal(await stateOf(new Schedule().tick(nextDay)), 'complete')
    assert.isNull(await db.from('contact_requests').where('id', second.id).first())
    const row = await db.from('contact_cleanup_schedule').where('id', 1).firstOrFail()
    assert.equal(row.last_attempt_day, '2026-12-03')
    assert.equal(row.last_success_day, '2026-12-03')
    assert.isNull(row.error_code)
  })

  test('concurrent schedulers skip a running job rather than applying cleanup twice', async ({
    assert,
  }) => {
    let entered!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    const runner: Pick<Cleanup, 'run'> = {
      run: async (options) => {
        calls++
        entered()
        await gate
        return new Cleanup().run(options)
      },
    }
    const first = new Schedule(runner).tick(now)
    try {
      await started
      assert.equal(await stateOf(new Schedule(runner).tick(now)), 'busy_or_not_ready')
    } finally {
      release()
    }
    assert.equal(await stateOf(first), 'complete')
    assert.equal(calls, 1)
  })

  test('failure records a safe code, does not loop each minute and retries on the next day', async ({
    assert,
  }) => {
    const messages: unknown[] = []
    const error = logger.error
    logger.error = ((...args: unknown[]) => {
      messages.push(args)
    }) as typeof logger.error
    try {
      const runner = {
        run: async () => {
          throw new Error('private@example.com Secret personal information')
        },
      }
      assert.equal(await stateOf(new Schedule(runner).tick(now)), 'failed')
      let row = await db.from('contact_cleanup_schedule').where('id', 1).firstOrFail()
      assert.equal(row.error_code, 'cleanup_failed')
      assert.isNull(row.last_success_day)
      assert.equal(
        await stateOf(new Schedule(runner).tick(new Date(now.getTime() + 60000))),
        'already_ran'
      )
      assert.notInclude(JSON.stringify(messages), 'private@example.com')
      assert.notInclude(JSON.stringify(messages), 'Secret personal information')
      assert.equal(await stateOf(new Schedule().tick(nextDay)), 'complete')
      row = await db.from('contact_cleanup_schedule').where('id', 1).firstOrFail()
      assert.isNull(row.error_code)
      assert.equal(row.last_success_day, '2026-12-03')
    } finally {
      logger.error = error
    }
  })

  test('unfinished file deletions remain visible and are retried on the next day', async ({
    assert,
  }) => {
    await db.table('contact_file_deletions').insert({ storage_key: '../invalid.jpg' })
    assert.equal(await stateOf(new Schedule().tick(now)), 'partial')
    assert.equal(await stateOf(new Schedule().tick(now)), 'already_ran')
    let row = await db.from('contact_cleanup_schedule').where('id', 1).firstOrFail()
    assert.equal(row.error_code, 'cleanup_incomplete')
    assert.isNull(row.last_success_day)
    assert.equal(await stateOf(new Schedule().tick(nextDay)), 'partial')
    row = await db.from('contact_file_deletions').firstOrFail()
    assert.equal(row.attempts, 2)
  })

  test('console commands never start the automatic cleanup provider', async ({ assert }) => {
    const info = logger.info
    let logs = 0
    logger.info = (() => {
      logs++
    }) as typeof logger.info
    const provider = new CleanupProvider({
      getEnvironment: () => 'console',
    } as unknown as ApplicationService)
    try {
      await provider.ready()
      assert.equal(logs, 0)
    } finally {
      await provider.shutdown()
      logger.info = info
    }
  })
})
