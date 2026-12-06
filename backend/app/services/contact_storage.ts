import { lstat, mkdir, readdir, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import env from '#start/env'

export class ContactStorageUnavailable extends Error {
  constructor(public reason: 'quota' | 'free_space' | 'unavailable') {
    super('Contact attachment storage unavailable')
  }
}

export function contactStorageFailure(error: unknown) {
  if (error instanceof ContactStorageUnavailable) return error.reason
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'ENOSPC' || error.code === 'EDQUOT') return 'free_space'
  }
  return null
}

export default class ContactStorage {
  static async check(trx: TransactionClientContract, directory: string, incomingBytes: number) {
    // Keep this lock until the request transaction commits, including all file writes.
    await trx.from('contact_storage_guard').where('id', 1).forUpdate().firstOrFail()
    const quota = env.get('CONTACT_STORAGE_MAX_BYTES') ?? 1024 ** 3
    const reserve = env.get('CONTACT_STORAGE_MIN_FREE_BYTES') ?? 512 * 1024 ** 2
    if (![quota, reserve].every((value) => Number.isSafeInteger(value) && value > 0)) {
      throw new ContactStorageUnavailable('unavailable')
    }
    try {
      await mkdir(directory, { recursive: true })
      const root = await lstat(directory)
      if (!root.isDirectory() || root.isSymbolicLink()) {
        throw new ContactStorageUnavailable('unavailable')
      }
      if (incomingBytes) {
        // Count actual files, including unreferenced files and queued deletions.
        const entries = await readdir(directory)
        let used = 0
        for (let offset = 0; offset < entries.length; offset += 32) {
          const sizes = await Promise.all(
            entries.slice(offset, offset + 32).map(async (name) => {
              try {
                const entry = await lstat(join(directory, name))
                if (!entry.isFile()) throw new ContactStorageUnavailable('unavailable')
                return entry.size
              } catch (error) {
                // Cleanup may remove a file while we count it.
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
                throw error
              }
            })
          )
          used += sizes.reduce((total, size) => total + size, 0)
          if (used + incomingBytes > quota) throw new ContactStorageUnavailable('quota')
        }
        if (used + incomingBytes > quota) throw new ContactStorageUnavailable('quota')
      }
      const disk = await statfs(directory, { bigint: true })
      if (disk.bavail * disk.bsize < BigInt(reserve) + BigInt(incomingBytes)) {
        throw new ContactStorageUnavailable('free_space')
      }
    } catch (error) {
      if (error instanceof ContactStorageUnavailable) throw error
      throw new ContactStorageUnavailable('unavailable')
    }
  }
}
