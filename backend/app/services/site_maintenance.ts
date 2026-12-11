import { mkdir, writeFile, rename, unlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const maintenanceDirectory = () =>
  process.env.SITE_MAINTENANCE_DIR || join(process.cwd(), 'site-state')

export async function maintenanceState() {
  try {
    const file = await stat(join(maintenanceDirectory(), 'maintenance.flag'))
    if (!file.isFile()) throw new Error('Invalid maintenance flag')
    return { enabled: true, since: file.mtime.toISOString() }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { enabled: false, since: null }
    throw error
  }
}

export async function setMaintenance(enabled: boolean) {
  const directory = maintenanceDirectory()
  await mkdir(directory, { recursive: true, mode: 0o755 })
  const flag = join(directory, 'maintenance.flag')
  if (enabled) {
    const temporary = join(directory, `.maintenance-${randomUUID()}`)
    try {
      await writeFile(temporary, 'enabled\n', { mode: 0o644, flag: 'wx' })
      await rename(temporary, flag)
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
  } else {
    await unlink(flag).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
  return maintenanceState()
}
