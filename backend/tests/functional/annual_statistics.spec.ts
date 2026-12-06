import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import app from '@adonisjs/core/services/app'
import User from '#models/user'
import { annualAnalytics } from '#services/annual_analytics'

const now = DateTime.fromISO('2026-06-15T12:00:00', { zone: 'Europe/Paris' })
async function daily(day: string, visits: number, views: number, environment = 'preview') {
  await db.table('analytics_daily').insert(
    ['visit', 'page_view'].map((event) => ({
      day,
      environment,
      event,
      page: 'home',
      source: 'direct',
      photo: 0,
      total: event === 'visit' ? visits : views,
    }))
  )
}
async function visitor(day: string, name: string) {
  await db
    .table('analytics_visitors')
    .insert({ day, environment: 'preview', visitor_hash: name.padEnd(64, '0') })
}

test.group('Annual statistics', (group) => {
  group.each.setup(async () => {
    if (!app.inTest || !env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Isolated database required')
    await db.from('analytics_daily').delete()
    await db.from('analytics_visitors').delete()
    await db.from('admin_rate_limits').delete()
  })
  group.each.teardown(async () => {
    await db.from('analytics_daily').delete()
    await db.from('analytics_visitors').delete()
  })

  test('January compares with December; each month and the whole year deduplicate visitors', async ({
    assert,
  }) => {
    await daily('2025-12-10', 100, 200)
    await daily('2026-01-10', 120, 250)
    await daily('2026-02-10', 90, 100)
    await daily('2026-07-10', 999, 999)
    await daily('2026-01-10', 10000, 10000, 'production')
    await visitor('2025-12-10', 'alice')
    await visitor('2026-01-10', 'alice')
    await visitor('2026-01-11', 'alice')
    await visitor('2026-01-10', 'bob')
    await visitor('2026-02-10', 'alice')
    const result = await annualAnalytics(2026, 'preview', now)
    assert.lengthOf(result.months, 12)
    assert.deepEqual(
      result.months.map((month) => month.month),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    )
    assert.deepEqual(result.months[0].totals, { visits: 120, pageViews: 250, uniqueVisitors: 2 })
    assert.deepEqual(result.months[0].changes, { visits: 20, pageViews: 25, uniqueVisitors: 100 })
    assert.equal(result.months[1].changes.visits, -25)
    assert.equal(result.months[1].changes.uniqueVisitors, -50)
    assert.deepEqual(result.totals, { visits: 210, pageViews: 350, uniqueVisitors: 2 })
    assert.equal(result.months[5].state, 'current')
    assert.equal(result.months[6].state, 'future')
    assert.isNull(result.months[6].totals)
    const production = await annualAnalytics(2026, 'production', now)
    assert.equal(production.totals.visits, 10000)
    assert.notInclude(JSON.stringify(result), 'alice')
  })

  test('retention gaps and zero baselines never produce invented percentages', async ({
    assert,
  }) => {
    await daily('2025-05-10', 999, 999)
    await daily('2025-06-10', 10, 20)
    await daily('2026-05-10', 100, 200)
    const older = await annualAnalytics(2025, 'preview', now)
    assert.equal(older.months[0].state, 'unavailable')
    assert.isNull(older.months[0].totals)
    assert.deepEqual(older.totals, { visits: 10, pageViews: 20, uniqueVisitors: 0 })
    assert.isNull(older.months[5].changes.visits)
    const current = await annualAnalytics(2026, 'preview', now)
    assert.isNull(current.months[4].changes.visits)
    assert.equal(current.months[5].changes.visits, -100)
    assert.deepEqual(current.years, [2026, 2025])
  })

  test('annual endpoint requires an administrator and accepts only retained calendar years and environments', async ({
    assert,
  }) => {
    const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
    const guest = await fetch(`${origin}/api/admin/statistics/year?year=2026`)
    assert.equal(guest.status, 401)
    const user = await User.create({
      email: 'annual-admin@example.com',
      password: 'Test-Only-Annual-Password-12345!',
    })
    const turnstile = env.get('TURNSTILE_ENABLED')
    let cookie = ''
    const call = async (path: string, body?: unknown, csrf = '') => {
      const response = await fetch(`${origin}/api/admin/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Cookie': cookie,
          'Origin': origin,
          'Content-Type': 'application/json',
          'X-Admin-CSRF': csrf,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const next = response.headers
        .getSetCookie()
        .find((item) => item.startsWith('adonis-session='))
      if (next) cookie = next.split(';')[0]
      return response
    }
    try {
      env.set('TURNSTILE_ENABLED', false)
      await db.from('users').where('id', user.id).update({ is_admin: true })
      const bootstrap = await call('session')
      const session = (await bootstrap.json()) as { csrfToken: string }
      const login = await call(
        'login',
        { email: user.email, password: 'Test-Only-Annual-Password-12345!' },
        session.csrfToken
      )
      assert.equal(login.status, 200)
      const year = DateTime.now().setZone('Europe/Paris').year
      const good = await call(`statistics/year?year=${year}&environment=preview`)
      assert.equal(good.status, 200)
      assert.equal(good.headers.get('cache-control'), 'no-store')
      for (const query of [
        `year=${year + 1}`,
        `year=${year - 2}`,
        'year=nope',
        'year=2026-01',
        'year[]=2026',
        `year=${year}&environment=wrong`,
      ]) {
        const bad = await call('statistics/year?' + query)
        assert.equal(bad.status, 400)
      }
      await db.from('users').where('id', user.id).update({ is_admin: false })
      const revoked = await call(`statistics/year?year=${year}`)
      assert.equal(revoked.status, 401)
    } finally {
      env.set('TURNSTILE_ENABLED', turnstile as never)
      await db.from('sessions').delete()
      await user.delete()
    }
  })
})
