import type { HttpContext } from '@adonisjs/core/http'
import app from '@adonisjs/core/services/app'
import { statfs } from 'node:fs/promises'
import { administrator } from '#services/admin_security'
import { readRuntimeMetrics } from '#services/runtime_metrics'

export default class AdminSystemController {
  async load(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    try {
      return { metrics: await readRuntimeMetrics() }
    } catch {
      return ctx.response.serviceUnavailable({
        message: 'Mesures du serveur indisponibles. Réessayez.',
      })
    }
  }

  async disk(ctx: HttpContext) {
    if (!(await administrator(ctx)))
      return ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })
    try {
      // The persistent storage volume is on the host's root filesystem on preprod.
      // Reading the container overlay instead could report a different capacity.
      const info = await statfs(app.inTest ? app.tmpPath() : app.makePath('storage'), {
        bigint: true,
      })
      const totalBytes = Number(info.blocks * info.bsize)
      const freeBytes = Number(info.bavail * info.bsize)
      if (
        !Number.isSafeInteger(totalBytes) ||
        !Number.isSafeInteger(freeBytes) ||
        totalBytes <= 0 ||
        freeBytes < 0 ||
        freeBytes > totalBytes
      )
        throw new Error('disk')
      return {
        disk: {
          totalBytes,
          freeBytes,
          usedPercent: Math.round((1 - freeBytes / totalBytes) * 1000) / 10,
          checkedAt: new Date().toISOString(),
        },
      }
    } catch {
      return ctx.response.serviceUnavailable({ message: 'État du disque indisponible. Réessayez.' })
    }
  }
}
