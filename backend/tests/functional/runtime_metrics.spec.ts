import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import User from '#models/user'
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { runtimeMetricsFile } from '#services/runtime_metrics'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const password = 'Test-only-runtime-metrics-password'
let cookie = ''
const fixture = () => ({
  schemaVersion: 1,
  sampleSeconds: 10,
  windowSeconds: 300,
  observedSeconds: 300,
  ready: true,
  updatedAt: new Date().toISOString(),
  memory: {
    totalBytes: 4 * 1024 ** 3,
    availableBytes: 3 * 1024 ** 3,
    usedBytes: 1024 ** 3,
    usedPercent: 25,
  },
  cpu: { averagePercent: 12.5, peakPercent: 35.2 },
  traffic: {
    requests: 600,
    requestsPerSecond: 2,
    serverErrors: 3,
    clientErrors: 6,
    serverErrorPercent: 0.5,
    clientErrorPercent: 1,
  },
})
const read = () => fetch(`${origin}/api/admin/system/load`, { headers: { Cookie: cookie } })
async function login() {
  const guest = await fetch(`${origin}/api/admin/session`)
  const csrf = ((await guest.json()) as { csrfToken: string }).csrfToken
  const guestCookie = guest.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))!
    .split(';')[0]
  const response = await fetch(`${origin}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Cookie': guestCookie,
      'Origin': origin,
      'X-Admin-CSRF': csrf,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: 'metrics@example.com', password }),
  })
  if (response.status !== 200) throw new Error('test login failed')
  cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))!
    .split(';')[0]
}

test.group('Runtime metrics', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated test DB required')
    env.set('TURNSTILE_ENABLED', false)
    cookie = ''
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({ email: 'metrics@example.com', password })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    await mkdir(dirname(runtimeMetricsFile()), { recursive: true })
    await writeFile(runtimeMetricsFile(), JSON.stringify(fixture()))
  })
  group.each.teardown(async () => {
    await rm(dirname(runtimeMetricsFile()), { recursive: true, force: true })
  })

  test('only authorized admins receive aggregate metrics without arbitrary file fields', async ({
    assert,
  }) => {
    assert.equal((await read()).status, 401)
    await login()
    await writeFile(
      runtimeMetricsFile(),
      JSON.stringify({ ...fixture(), private: 'do-not-echo-this' })
    )
    const response = await read()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const text = await response.text()
    assert.notInclude(text, 'do-not-echo-this')
    const { metrics } = JSON.parse(text)
    assert.equal(metrics.cpu.averagePercent, 12.5)
    assert.equal(metrics.cpu.peakPercent, 35.2)
    assert.equal(metrics.traffic.requestsPerSecond, 2)
    assert.equal(metrics.traffic.serverErrors, 3)
    assert.equal(metrics.memory.usedPercent, 25)
    assert.equal(metrics.memory.availableBytes, 3 * 1024 ** 3)
    await db.from('users').where('email', 'metrics@example.com').update({ is_admin: false })
    assert.equal((await read()).status, 401)
  })

  test('stale future malformed and oversized snapshots return a safe unavailable response', async ({
    assert,
  }) => {
    await login()
    const valid = fixture()
    for (const value of [
      { ...valid, updatedAt: new Date(Date.now() - 46000).toISOString() },
      { ...valid, updatedAt: new Date(Date.now() + 10000).toISOString() },
      { ...valid, cpu: { averagePercent: 101, peakPercent: 200 } },
      { ...valid, traffic: { ...valid.traffic, serverErrors: 1000 } },
      { ...valid, observedSeconds: -1 },
      { ...valid, memory: { ...valid.memory, availableBytes: -1 } },
      { ...valid, memory: { ...valid.memory, usedBytes: 0 } },
      { ...valid, memory: { ...valid.memory, usedPercent: 100 } },
      { ...valid, private: 'secret-marker'.repeat(1000) },
      null,
    ]) {
      await writeFile(runtimeMetricsFile(), JSON.stringify(value))
      const response = await read()
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), {
        message: 'Mesures du serveur indisponibles. Réessayez.',
      })
    }
  })

  test('older collector snapshots expose missing RAM explicitly without hiding CPU', async ({
    assert,
  }) => {
    await login()
    const legacy: Record<string, unknown> = fixture()
    delete legacy.memory
    await writeFile(runtimeMetricsFile(), JSON.stringify(legacy))
    const response = await read()
    assert.equal(response.status, 200)
    const body = (await response.json()) as {
      metrics: { memory: unknown; cpu: { averagePercent: number } }
    }
    assert.isNull(body.metrics.memory)
    assert.equal(body.metrics.cpu.averagePercent, 12.5)
  })

  test('warmup and missing traffic stay explicit; missing files and symlinks are refused', async ({
    assert,
  }) => {
    await login()
    await writeFile(
      runtimeMetricsFile(),
      JSON.stringify({ ...fixture(), ready: false, observedSeconds: 10, traffic: null })
    )
    const response = await read()
    assert.equal(response.status, 200)
    const { metrics } = (await response.json()) as { metrics: { ready: boolean; traffic: unknown } }
    assert.isFalse(metrics.ready)
    assert.isNull(metrics.traffic)
    await rm(runtimeMetricsFile())
    assert.equal((await read()).status, 503)
    const other = app.tmpPath('runtime-metrics/other.json')
    await writeFile(other, JSON.stringify(fixture()))
    await symlink(other, runtimeMetricsFile())
    assert.equal((await read()).status, 503)
  })
})
