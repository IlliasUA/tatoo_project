import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import User from '#models/user'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const password = 'Test-only-long-password-2026'
let cookie = ''
let token = ''

async function call(path: string, data?: unknown, overrides: Record<string, string> = {}) {
  const response = await fetch(`${origin}/api/admin/${path}`, {
    method: data ? 'POST' : 'GET',
    headers: {
      'Cookie': cookie,
      'Origin': origin,
      'Content-Type': 'application/json',
      'X-Admin-CSRF': token,
      ...overrides,
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  })
  const setCookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('adonis-session='))
  if (setCookie) cookie = setCookie.split(';')[0]
  const body = (await response.json()) as {
    csrfToken?: string
    user?: { name: string } | null
    message?: string
  }
  if (body.csrfToken) token = body.csrfToken
  return { response, body }
}

async function status(path: string, data?: unknown) {
  const result = await call(path, data)
  return result.response.status
}

test.group('Admin session', (group) => {
  group.each.setup(async () => {
    env.set('TURNSTILE_ENABLED', false)
    if (!env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Separate test database required')
    cookie = ''
    token = ''
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').delete()
    const user = await User.create({ email: 'admin@example.com', password, fullName: 'Alina' })
    await db.from('users').where('id', user.id).update({ is_admin: true })
  })

  test('public API requests neither issue admin cookies nor replace a logged-in session', async ({
    assert,
  }) => {
    await call('session')
    const login = await call('login', { email: 'admin@example.com', password })
    assert.equal(login.response.status, 200)
    const adminCookie = cookie
    const before = await db.from('sessions').count('* as total').first()

    for (const path of [
      '/api/health',
      '/api/contact/config',
      '/api/gallery',
      '/api/analytics/config',
    ]) {
      for (const headers of [{}, { Cookie: adminCookie }]) {
        const response = await fetch(`${origin}${path}`, { headers })
        assert.equal(response.status, 200)
        assert.isFalse(
          response.headers.getSetCookie().some((value) => value.startsWith('adonis-session='))
        )
        await response.arrayBuffer()
      }
    }

    const after = await db.from('sessions').count('* as total').first()
    assert.equal(Number(after!.total), Number(before!.total))
    assert.equal(cookie, adminCookie)
    const restored = await call('session')
    assert.equal(restored.body.user?.name, 'Alina')
    assert.equal(await status('dashboard'), 200)
  })

  test('statistics validate custom dates and return a bounded previous period', async ({
    assert,
  }) => {
    await call('session')
    await call('login', { email: 'admin@example.com', password })
    for (const range of [
      'from=2026-99-01&to=2026-12-06',
      'from=2026-12-06&to=2026-01-01',
      'from=2000-01-01&to=2999-01-01',
      'from=&to=',
    ]) {
      assert.equal(await status(`statistics?period=custom&${range}`), 400)
    }
    const now = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })
    const response = await fetch(
      `${origin}/api/admin/statistics?period=custom&from=${now}&to=${now}`,
      { headers: { Cookie: cookie } }
    )
    assert.equal(response.status, 200)
    const data = (await response.json()) as {
      previous: { from: string; to: string; hourly: { chart: unknown[] } }
      hourly: { chart: unknown[] }
      chart: unknown[]
    }
    assert.lengthOf(data.chart, 1)
    assert.isAtLeast(data.hourly.chart.length, 23)
    assert.isAtMost(data.hourly.chart.length, 25)
    assert.isAtLeast(data.previous.hourly.chart.length, 23)
    assert.isString(data.previous.from)
    assert.equal(data.previous.from, data.previous.to)
    assert.equal(await status('statistics?period=all'), 200)
  })

  test('guests see no private dashboard and bootstrap uses private, HTTP-only cookies', async ({
    assert,
  }) => {
    const dashboard = await call('dashboard')
    assert.equal(dashboard.response.status, 401)
    const bootstrap = await call('session')
    assert.equal(bootstrap.response.status, 200)
    assert.isNull(bootstrap.body.user)
    assert.match(token, /^[a-f0-9]{64}$/)
    assert.equal(bootstrap.response.headers.get('cache-control'), 'no-store')
    const header = bootstrap.response.headers.getSetCookie().join(';').toLowerCase()
    assert.include(header, 'httponly')
    assert.include(header, 'samesite=lax')
    assert.include(header, 'path=/api/admin')
    const rows = await db.from('sessions').select('data')
    assert.lengthOf(rows, 1)
    assert.notInclude(rows[0].data, token)
  })

  test('login rotates the session and CSRF token; logout invalidates copied cookies', async ({
    assert,
  }) => {
    await call('session')
    const guestCookie = cookie
    const guestToken = token
    const login = await call('login', { email: 'ADMIN@example.com', password })
    assert.equal(login.response.status, 200)
    assert.deepEqual(login.body.user, { name: 'Alina' })
    assert.notEqual(cookie, guestCookie)
    assert.notEqual(token, guestToken)
    assert.equal(await status('dashboard'), 200)
    const activeCookie = cookie
    assert.equal(await status('logout', {}), 200)
    cookie = activeCookie
    assert.equal(await status('dashboard'), 401)
    cookie = guestCookie
    assert.equal(await status('dashboard'), 401)
  })

  test('missing, malformed and cross-origin CSRF requests are refused', async ({ assert }) => {
    await call('session')
    const invalidHeaders: Record<string, string>[] = [
      { 'X-Admin-CSRF': '' },
      { 'X-Admin-CSRF': 'é'.repeat(64) },
      { Origin: 'https://foreign.example' },
      { Origin: '' },
    ]
    for (const overrides of invalidHeaders) {
      const result = await call('login', { email: 'admin@example.com', password }, overrides)
      assert.equal(result.response.status, 403)
    }
    assert.equal(await status('dashboard'), 401)
  })

  test('wrong password, unknown email and a regular account never grant admin access', async ({
    assert,
  }) => {
    await User.create({ email: 'regular@example.com', password })
    await call('session')
    for (const data of [
      { email: 'admin@example.com', password: 'wrong-password' },
      { email: 'unknown@example.com', password },
      { email: 'regular@example.com', password },
    ]) {
      const result = await call('login', data)
      assert.equal(result.response.status, 401)
      assert.equal(result.body.message, 'E-mail ou mot de passe incorrect.')
    }
    assert.equal(await status('dashboard'), 401)
  })

  test('account rate limit blocks the sixth login attempt and survives fresh sessions', async ({
    assert,
  }) => {
    await call('session')
    for (let index = 0; index < 5; index++) {
      assert.equal(await status('login', { email: 'admin@example.com', password: 'wrong' }), 401)
    }
    cookie = ''
    await call('session')
    const blocked = await call('login', { email: 'admin@example.com', password })
    assert.equal(blocked.response.status, 429)
    assert.equal(blocked.response.headers.get('retry-after'), '900')
  })

  test('IP limit covers attempts against different accounts', async ({ assert }) => {
    await call('session')
    for (let index = 0; index < 10; index++) {
      assert.equal(await status('login', { email: `missing${index}@example.com`, password }), 401)
    }
    assert.equal(await status('login', { email: 'admin@example.com', password }), 429)
  })

  test('expired sessions and revoked administrator permissions lose access', async ({ assert }) => {
    await call('session')
    await call('login', { email: 'admin@example.com', password })
    await db.from('users').where('email', 'admin@example.com').update({ is_admin: false })
    assert.equal(await status('dashboard'), 401)
    await db.from('users').where('email', 'admin@example.com').update({ is_admin: true })
    await db.from('sessions').update({ expires_at: new Date(Date.now() - 60000) })
    assert.equal(await status('dashboard'), 401)
  })

  test('an active session still expires eight hours after login', async ({ assert }) => {
    await call('session')
    await call('login', { email: 'admin@example.com', password, sessionOnly: true })
    const now = Date.now
    try {
      const started = now()
      for (let hour = 1; hour <= 7; hour++) {
        Date.now = () => started + hour * 3600000
        assert.equal(await status('dashboard'), 200)
      }
      Date.now = () => started + 8 * 3600000 + 1
      assert.equal(await status('dashboard'), 401)
    } finally {
      Date.now = now
    }
  })

  test('saved login persists the next day, renews activity and expires after thirty idle days', async ({
    assert,
  }) => {
    await call('session')
    const login = await call('login', { email: 'admin@example.com', password })
    const persistentCookie = login.response.headers
      .getSetCookie()
      .find((value) => value.startsWith('adonis-session='))!
    assert.match(persistentCookie, /Max-Age=2592000/i)
    const originalNow = Date.now
    const started = originalNow()
    try {
      Date.now = () => started + 86400000
      assert.equal(await status('dashboard'), 200)
      Date.now = () => started + 30 * 86400000
      assert.equal(await status('dashboard'), 200)
      Date.now = () => started + 61 * 86400000
      assert.equal(await status('dashboard'), 401)
    } finally {
      Date.now = originalNow
    }
  })

  test('session-only login uses a browser-session cookie and expires after two idle hours', async ({
    assert,
  }) => {
    await call('session')
    const login = await call('login', { email: 'admin@example.com', password, sessionOnly: true })
    const sessionCookie = login.response.headers
      .getSetCookie()
      .find((value) => value.startsWith('adonis-session='))!
    assert.notMatch(sessionCookie, /Max-Age=|Expires=/i)
    const now = Date.now
    try {
      Date.now = () => now() + 2 * 3600000 + 1
      assert.equal(await status('dashboard'), 401)
    } finally {
      Date.now = now
    }
    cookie = ''
    await call('session')
    const persistent = await call('login', { email: 'admin@example.com', password })
    assert.match(
      persistent.response.headers
        .getSetCookie()
        .find((value) => value.startsWith('adonis-session='))!,
      /Max-Age=2592000/i
    )
  })

  test('login rejects an ambiguous persistence choice', async ({ assert }) => {
    await call('session')
    assert.equal(
      await status('login', { email: 'admin@example.com', password, sessionOnly: 'true' }),
      400
    )
  })

  test('disk status is admin-only and contains real capacity and a timestamp', async ({
    assert,
  }) => {
    assert.equal(await status('system/disk'), 401)
    await call('session')
    await call('login', { email: 'admin@example.com', password })
    const response = await fetch(`${origin}/api/admin/system/disk`, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { disk } = (await response.json()) as {
      disk: { totalBytes: number; freeBytes: number; usedPercent: number; checkedAt: string }
    }
    assert.isAbove(disk.totalBytes, 0)
    assert.isAtLeast(disk.freeBytes, 0)
    assert.isAtMost(disk.freeBytes, disk.totalBytes)
    assert.approximately(disk.usedPercent, (1 - disk.freeBytes / disk.totalBytes) * 100, 0.1)
    assert.isTrue(Number.isFinite(Date.parse(disk.checkedAt)))
    assert.equal(await status('logout', {}), 200)
    assert.equal(await status('system/disk'), 401)
  })

  test('session bootstrap is rate limited before another session is persisted', async ({
    assert,
  }) => {
    for (let index = 0; index < 60; index++) {
      cookie = ''
      assert.equal(await status('session'), 200)
    }
    cookie = ''
    assert.equal(await status('session'), 429)
    const count = await db.from('sessions').count('* as total').first()
    assert.equal(Number(count?.total), 60)
  })
})
