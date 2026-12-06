import { test } from '@japa/runner'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import ContactStorage, { ContactStorageUnavailable } from '#services/contact_storage'
import { attachmentDirectory } from '#services/contact_attachments'

test.group('Contact storage capacity', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test')) {
      throw new Error('Storage tests require isolated database and storage')
    }
    env.set('CONTACT_STORAGE_MAX_BYTES', 10)
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', 1)
    await rm(attachmentDirectory(), { recursive: true, force: true })
    await mkdir(attachmentDirectory(), { recursive: true })
  })
  group.each.teardown(async () => {
    env.set('CONTACT_STORAGE_MAX_BYTES', 1024 ** 3)
    env.set('CONTACT_STORAGE_MIN_FREE_BYTES', 512 * 1024 ** 2)
    await rm(attachmentDirectory(), { recursive: true, force: true })
  })

  test('counts files without database metadata, preserves them and accepts the exact boundary', async ({
    assert,
  }) => {
    await writeFile(join(attachmentDirectory(), 'unreferenced.jpg'), '12345678')
    await db.transaction((trx) => ContactStorage.check(trx, attachmentDirectory(), 2))
    try {
      await db.transaction((trx) => ContactStorage.check(trx, attachmentDirectory(), 3))
      assert.fail('Quota must reject the extra byte')
    } catch (error) {
      assert.instanceOf(error, ContactStorageUnavailable)
      assert.equal((error as ContactStorageUnavailable).reason, 'quota')
    }
    // The full image quota does not block a request without images.
    await db.transaction((trx) => ContactStorage.check(trx, attachmentDirectory(), 0))
    assert.equal(
      await readFile(join(attachmentDirectory(), 'unreferenced.jpg'), 'utf8'),
      '12345678'
    )
  })

  test('serializes competing writes before checking physical usage', async ({ assert }) => {
    const results = await Promise.allSettled(
      [1, 2].map((id) =>
        db.transaction(async (trx) => {
          await ContactStorage.check(trx, attachmentDirectory(), 10)
          await writeFile(join(attachmentDirectory(), `${id}.jpg`), '1234567890')
        })
      )
    )
    assert.lengthOf(
      results.filter((result) => result.status === 'fulfilled'),
      1
    )
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    assert.instanceOf(rejected.reason, ContactStorageUnavailable)
    assert.equal(rejected.reason.reason, 'quota')
  })

  test('fails closed for invalid configuration and unexpected filesystem entries', async ({
    assert,
  }) => {
    for (const limit of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      env.set('CONTACT_STORAGE_MAX_BYTES', limit)
      await assert.rejects(
        () => db.transaction((trx) => ContactStorage.check(trx, attachmentDirectory(), 1)),
        ContactStorageUnavailable
      )
    }
    env.set('CONTACT_STORAGE_MAX_BYTES', 10)
    await symlink('/tmp', join(attachmentDirectory(), 'unexpected'))
    await assert.rejects(
      () => db.transaction((trx) => ContactStorage.check(trx, attachmentDirectory(), 1)),
      ContactStorageUnavailable
    )
  })
})
