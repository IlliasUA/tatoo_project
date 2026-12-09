import app from '@adonisjs/core/services/app'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'

export const runtimeMetricsFile = () =>
  app.inTest
    ? app.tmpPath('runtime-metrics/snapshot.json')
    : app.makePath('runtime-metrics/snapshot.json')

const bounded = (value: unknown, maximum: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum

export async function readRuntimeMetrics() {
  const file = await open(runtimeMetricsFile(), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > 8192) throw new Error('metrics')
    const raw = JSON.parse(await file.readFile('utf8'))
    const at = typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt) : NaN
    if (
      raw.schemaVersion !== 1 ||
      raw.windowSeconds !== 300 ||
      raw.sampleSeconds !== 10 ||
      typeof raw.ready !== 'boolean' ||
      !bounded(raw.observedSeconds, 300) ||
      !Number.isFinite(at) ||
      Date.now() - at > 45000 ||
      at > Date.now() + 5000
    )
      throw new Error('metrics')
    const cpu = raw.cpu
    if (
      cpu !== null &&
      (!cpu ||
        !bounded(cpu.averagePercent, 100) ||
        !bounded(cpu.peakPercent, 100) ||
        cpu.averagePercent > cpu.peakPercent)
    )
      throw new Error('metrics')
    const traffic = raw.traffic
    if (
      traffic !== null &&
      (!traffic ||
        !['requests', 'serverErrors', 'clientErrors'].every(
          (key) => Number.isSafeInteger(traffic[key]) && traffic[key] >= 0
        ) ||
        traffic.serverErrors + traffic.clientErrors > traffic.requests ||
        !bounded(traffic.requestsPerSecond, Number.MAX_SAFE_INTEGER) ||
        !bounded(traffic.serverErrorPercent, 100) ||
        !bounded(traffic.clientErrorPercent, 100))
    )
      throw new Error('metrics')
    // Missing RAM in an older collector snapshot must not hide CPU/error metrics.
    const memory = raw.memory ?? null
    if (
      memory !== null &&
      (!memory ||
        !['totalBytes', 'availableBytes', 'usedBytes'].every(
          (key) => Number.isSafeInteger(memory[key]) && memory[key] >= 0
        ) ||
        memory.totalBytes <= 0 ||
        memory.availableBytes > memory.totalBytes ||
        memory.usedBytes !== memory.totalBytes - memory.availableBytes ||
        !bounded(memory.usedPercent, 100) ||
        Math.abs(memory.usedPercent - (100 * memory.usedBytes) / memory.totalBytes) > 0.02)
    )
      throw new Error('metrics')
    // Return only aggregate allowlisted fields, never arbitrary host JSON.
    return {
      sampleSeconds: 10,
      windowSeconds: 300,
      observedSeconds: raw.observedSeconds,
      ready: raw.ready,
      updatedAt: new Date(at).toISOString(),
      memory:
        memory === null
          ? null
          : {
              totalBytes: memory.totalBytes,
              availableBytes: memory.availableBytes,
              usedBytes: memory.usedBytes,
              usedPercent: memory.usedPercent,
            },
      cpu:
        cpu === null ? null : { averagePercent: cpu.averagePercent, peakPercent: cpu.peakPercent },
      traffic:
        traffic === null
          ? null
          : {
              requests: traffic.requests,
              requestsPerSecond: traffic.requestsPerSecond,
              serverErrors: traffic.serverErrors,
              clientErrors: traffic.clientErrors,
              serverErrorPercent: traffic.serverErrorPercent,
              clientErrorPercent: traffic.clientErrorPercent,
            },
    }
  } finally {
    await file.close()
  }
}
