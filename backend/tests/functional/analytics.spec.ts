import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import User from '#models/user'
import {
  analyticsStatistics,
  cleanAnalytics,
  collectEvents,
  hourlyStatistics,
} from '#services/site_analytics'
import { DateTime } from 'luxon'
const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const consent = () =>
  `alina_analytics_consent=${encodeURIComponent(JSON.stringify({ version: 3, analytics: 'granted', timestamp: Date.now() }))}`
const event = (name = 'page_view', extra = {}) => ({
  id: randomUUID(),
  event: name,
  page: 'home',
  ...extra,
})
async function send(events: unknown[], headers: Record<string, string> = {}) {
  return fetch(`${origin}/api/analytics/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': origin,
      'Cookie': consent(),
      ...headers,
    },
    body: JSON.stringify({ events }),
  })
}
async function total() {
  const result = await db.from('analytics_daily').sum('total as total').first()
  return Number(result?.total || 0)
}

test.group('First-party analytics', (group) => {
  group.each.setup(async () => {
    if (!env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Separate test database required')
    env.set('TURNSTILE_ENABLED', false)
    env.set('ANALYTICS_PREVIEW_HOSTS', env.get('HOST'))
    env.set('ANALYTICS_PRODUCTION_HOSTS', 'production.test')
    env.set('ANALYTICS_PRODUCTION_ENABLED', false)
    await db.from('analytics_hourly').delete()
    await db.from('analytics_hourly_visitors').delete()
    await db.from('analytics_hourly_coverage').update({ started_at: '2020-01-01T00:00:00.000Z' })
    await db.from('analytics_visitors').delete()
    await db.from('analytics_daily').delete()
    await db.from('analytics_receipts').delete()
    await db.from('admin_rate_limits').delete()
  })
  test('collects only after current consent and validates same origin', async ({ assert }) => {
    const noConsent = await send([event()], { Cookie: '' })
    assert.equal(noConsent.status, 204)
    assert.equal(await total(), 0)
    const old = await send([event()], {
      Cookie: `alina_analytics_consent=${encodeURIComponent(JSON.stringify({ version: 2, analytics: 'granted', timestamp: Date.now() }))}`,
    })
    assert.equal(old.status, 204)
    assert.equal(await total(), 0)
    const expired = await send([event()], {
      Cookie: `alina_analytics_consent=${encodeURIComponent(JSON.stringify({ version: 3, analytics: 'granted', timestamp: Date.now() - 181 * 86400000 }))}`,
    })
    assert.equal(expired.status, 204)
    const cross = await send([event()], { Origin: 'https://evil.test' })
    assert.equal(cross.status, 403)
    const good = await send([event()])
    assert.equal(good.status, 204)
    assert.equal(await total(), 1)
  })
  test('retries and concurrent duplicate batches count exactly once', async ({ assert }) => {
    const events = [
      event('visit', { source: 'google' }),
      event('instagram_click'),
      event('form_submit'),
    ]
    const responses = await Promise.all([send(events), send(events), send(events)])
    assert.isTrue(responses.every((response) => response.status === 204))
    assert.equal(await total(), 3)
    const stats = await analyticsStatistics('7', 'preview')
    assert.equal(stats.visits, 1)
    assert.equal(stats.instagram, 1)
    assert.equal(stats.totals.form_submit, 1)
    assert.equal(stats.chart.length, 7)
    assert.equal(
      stats.chart.reduce((sum, row) => sum + row.total, 0),
      1
    )
  })
  test('rejects unknown fields, personal data, unbounded dimensions and nonexistent photos atomically', async ({
    assert,
  }) => {
    for (const bad of [
      event('unknown'),
      event('page_view', { page: '/admin/?email=private' }),
      event('visit', { source: 'email@example.com' }),
      event('form_open', { email: 'private@example.com' }),
      event('gallery_open', { photo: 999999999 }),
    ]) {
      const response = await send([event(), bad])
      assert.equal(response.status, 400)
    }
    assert.equal(await total(), 0)
    const oversized = await send(Array.from({ length: 11 }, () => event()))
    assert.equal(oversized.status, 400)
  })
  test('preview and production are separated; production is disabled until explicitly enabled', async ({
    assert,
  }) => {
    const preview = await send([event('visit', { source: 'instagram' })])
    assert.equal(preview.status, 204)
    let stats = await analyticsStatistics('all', 'production')
    assert.equal(stats.visits, 0)
    env.set('ANALYTICS_PREVIEW_HOSTS', '')
    env.set('ANALYTICS_PRODUCTION_HOSTS', env.get('HOST'))
    const blocked = await send([event('visit', { source: 'direct' })])
    assert.equal(blocked.status, 204)
    assert.equal(await total(), 1)
    env.set('ANALYTICS_PRODUCTION_ENABLED', true)
    const accepted = await send([event('visit', { source: 'direct' })])
    assert.equal(accepted.status, 204)
    stats = await analyticsStatistics('all', 'production')
    assert.equal(stats.visits, 1)
    const testStats = await analyticsStatistics('all', 'preview')
    assert.equal(testStats.visits, 1)
  })
  test('administrator devices are excluded with a signed cookie; statistics require authentication', async ({
    assert,
  }) => {
    const guest = await fetch(`${origin}/api/admin/statistics?period=all`)
    assert.equal(guest.status, 401)
    await db.from('users').where('email', 'analytics-admin@example.com').delete()
    const user = await User.create({
      email: 'analytics-admin@example.com',
      password: 'Test-long-password-2026',
      fullName: 'Alina',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
    const session = await fetch(`${origin}/api/admin/session`)
    const body = (await session.json()) as { csrfToken: string }
    const cookie = session.headers
      .getSetCookie()
      .find((value) => value.startsWith('adonis-session='))!
      .split(';')[0]
    const login = await fetch(`${origin}/api/admin/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': origin,
        'Cookie': cookie,
        'X-Admin-CSRF': body.csrfToken,
      },
      body: JSON.stringify({ email: user.email, password: 'Test-long-password-2026' }),
    })
    assert.equal(login.status, 200)
    const exclusion = login.headers
      .getSetCookie()
      .find((value) => value.startsWith('alina_analytics_admin='))!
    assert.include(exclusion, 'HttpOnly')
    assert.include(exclusion, 'Path=/api/analytics')
    const response = await send([event()], { Cookie: consent() + '; ' + exclusion.split(';')[0] })
    assert.equal(response.status, 204)
    assert.equal(await total(), 0)
    const config = await fetch(`${origin}/api/analytics/config`, {
      headers: { Cookie: exclusion.split(';')[0] },
    })
    const settings = (await config.json()) as { enabled: boolean }
    assert.isFalse(settings.enabled)
  })
  test('retention removes old aggregates and receipts while preserving current counts', async ({
    assert,
  }) => {
    await send([event()])
    await db.table('analytics_daily').insert({
      day: DateTime.now().minus({ months: 14 }).toISODate(),
      environment: 'preview',
      event: 'visit',
      page: 'home',
      source: 'direct',
      photo: 0,
      total: 10,
    })
    await db.from('analytics_receipts').update({ expires_at: new Date(Date.now() - 1000) })
    await cleanAnalytics()
    assert.equal(await total(), 1)
    const receipts = await db.from('analytics_receipts')
    assert.lengthOf(receipts, 0)
  })
  test('simultaneous different batches preserve all counters despite overlapping dimensions', async ({
    assert,
  }) => {
    const batches = Array.from({ length: 5 }, () =>
      Array.from({ length: 6 }, (_, index) =>
        event(index % 2 ? 'instagram_click' : 'whatsapp_click')
      )
    )
    const responses = await Promise.all(batches.map((batch) => send(batch)))
    assert.isTrue(responses.every((response) => response.status === 204))
    assert.equal(await total(), 30)
  })
  test('gallery ranking and source/page breakdown count views and date boundaries in Paris', async ({
    assert,
  }) => {
    await db.table('gallery_images').insert({
      original_src: 'images/analytics-test.webp',
      alt: 'Test work',
      width: 100,
      height: 100,
      position: 0,
    })
    const photo = await db.from('gallery_images').firstOrFail()
    await send([
      event('gallery_open', { photo: Number(photo.id) }),
      event('visit', { source: 'google' }),
      event('page_view', { page: 'portfolio' }),
    ])
    const now = DateTime.now().setZone('Europe/Paris')
    await db.table('analytics_daily').insert({
      day: now.minus({ days: 1 }).toISODate(),
      environment: 'preview',
      event: 'visit',
      page: 'home',
      source: 'direct',
      photo: 0,
      total: 4,
    })
    const today = await analyticsStatistics('1', 'preview')
    const week = await analyticsStatistics('7', 'preview')
    assert.equal(today.visits, 1)
    assert.equal(week.visits, 5)
    assert.equal(today.chart[0].date, now.toISODate())
    assert.deepEqual(today.sources, [{ name: 'google', total: 1 }])
    assert.deepEqual(today.pages, [{ name: 'portfolio', total: 1 }])
    assert.equal(today.photos[0].id, photo.id)
    assert.equal(today.photos[0].total, 1)
  })
  test('unique browser cookie requires new consent and is signed, fixed-lifetime and HttpOnly', async ({
    assert,
  }) => {
    const none = await fetch(`${origin}/api/analytics/config`)
    assert.isFalse(
      none.headers.getSetCookie().some((value) => value.startsWith('alina_analytics_visitor='))
    )
    const old = await fetch(`${origin}/api/analytics/config`, {
      headers: {
        Cookie: `alina_analytics_consent=${encodeURIComponent(JSON.stringify({ version: 2, analytics: 'granted', timestamp: Date.now() }))}`,
      },
    })
    assert.isFalse(
      old.headers.getSetCookie().some((value) => value.startsWith('alina_analytics_visitor='))
    )
    const response = await fetch(`${origin}/api/analytics/config`, {
      headers: { Cookie: consent() },
    })
    const header = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('alina_analytics_visitor='))!
    assert.include(header, 'HttpOnly')
    assert.include(header, 'Path=/api/analytics')
    assert.include(header, 'Max-Age=15552000')
    const reused = await fetch(`${origin}/api/analytics/config`, {
      headers: { Cookie: consent() + '; ' + header.split(';')[0] },
    })
    assert.isFalse(
      reused.headers.getSetCookie().some((value) => value.startsWith('alina_analytics_visitor='))
    )
    const originalNow = Date.now
    try {
      Date.now = () => originalNow() + 180 * 86400000 + 1
      const expired = await fetch(`${origin}/api/analytics/config`, {
        headers: { Cookie: consent() + '; ' + header.split(';')[0] },
      })
      assert.isTrue(
        expired.headers.getSetCookie().some((value) => value.startsWith('alina_analytics_visitor='))
      )
    } finally {
      Date.now = originalNow
    }
  })
  test('custom ranges bound pageviews and unique counts to both dates and environment', async ({
    assert,
  }) => {
    const today = DateTime.now().setZone('Europe/Paris').startOf('day')
    const yesterday = today.minus({ days: 1 }).toISODate()!
    const date = today.toISODate()!
    await db.table('analytics_daily').multiInsert([
      {
        day: yesterday,
        environment: 'preview',
        event: 'page_view',
        page: 'home',
        source: 'direct',
        photo: 0,
        total: 4,
      },
      {
        day: date,
        environment: 'preview',
        event: 'page_view',
        page: 'home',
        source: 'direct',
        photo: 0,
        total: 7,
      },
      {
        day: yesterday,
        environment: 'production',
        event: 'page_view',
        page: 'home',
        source: 'direct',
        photo: 0,
        total: 50,
      },
    ])
    await db.table('analytics_visitors').multiInsert([
      { day: yesterday, environment: 'preview', visitor_hash: 'a'.repeat(64) },
      { day: date, environment: 'preview', visitor_hash: 'a'.repeat(64) },
    ])
    const past = await analyticsStatistics('custom', 'preview', { from: yesterday, to: yesterday })
    assert.equal(past.pageViews, 4)
    assert.deepEqual(past.pageViewsChart, [{ date: yesterday, total: 4 }])
    const both = await analyticsStatistics('custom', 'preview', { from: yesterday, to: date })
    assert.equal(both.pageViews, 11)
    assert.equal(both.uniqueVisitors, 1)
    assert.equal(
      both.uniqueChart.reduce((sum, point) => sum + point.total, 0),
      2
    )
  })

  test('unique visitors are distinct browsers across tabs and days, not the sum of daily uniques', async ({
    assert,
  }) => {
    async function browser() {
      const response = await fetch(`${origin}/api/analytics/config`, {
        headers: { Cookie: consent() },
      })
      return (
        consent() +
        '; ' +
        response.headers
          .getSetCookie()
          .find((value) => value.startsWith('alina_analytics_visitor='))!
          .split(';')[0]
      )
    }
    const first = await browser()
    const second = await browser()
    await Promise.all([
      send([event()], { Cookie: first }),
      send([event()], { Cookie: first }),
      send([event()], { Cookie: second }),
    ])
    let stats = await analyticsStatistics('7', 'preview')
    assert.equal(stats.uniqueVisitors, 2)
    const rows = await db.from('analytics_visitors')
    assert.lengthOf(rows, 2)
    assert.match(rows[0].visitor_hash, /^[a-f0-9]{64}$/)
    assert.notInclude(JSON.stringify(rows), 'alina_analytics_visitor')
    const yesterday = DateTime.now().setZone('Europe/Paris').minus({ days: 1 }).toISODate()
    await db
      .table('analytics_visitors')
      .insert({ day: yesterday, environment: 'preview', visitor_hash: rows[0].visitor_hash })
    stats = await analyticsStatistics('7', 'preview')
    assert.equal(stats.uniqueVisitors, 2)
    assert.equal(
      stats.uniqueChart.reduce((sum, point) => sum + point.total, 0),
      3
    )
    const monthly = await analyticsStatistics('all', 'preview')
    const currentMonth = DateTime.now().setZone('Europe/Paris').toFormat('yyyy-MM')
    assert.equal(monthly.uniqueChart.find((point) => point.date === currentMonth)?.total, 2)
    assert.equal(monthly.uniqueVisitors, 2)
    const today = await analyticsStatistics('1', 'preview')
    assert.equal(today.uniqueVisitors, 2)
    const production = await analyticsStatistics('all', 'production')
    assert.equal(production.uniqueVisitors, 0)
    const malformed = await send([event()], {
      Cookie: consent() + '; alina_analytics_visitor=forged',
    })
    assert.equal(malformed.status, 204)
    const after = await analyticsStatistics('7', 'preview')
    assert.equal(after.uniqueVisitors, 2)
  })
  test('withdrawal clears browser cookie without collecting an event and rejects foreign origin', async ({
    assert,
  }) => {
    const foreign = await fetch(`${origin}/api/analytics/forget`, {
      method: 'POST',
      headers: { Origin: 'https://evil.test' },
    })
    assert.equal(foreign.status, 403)
    const response = await fetch(`${origin}/api/analytics/forget`, {
      method: 'POST',
      headers: { Origin: origin },
    })
    assert.equal(response.status, 204)
    const cleared = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('alina_analytics_visitor='))!
    assert.include(cleared, 'Path=/api/analytics')
    assert.match(cleared, /Expires=Thu, 01 Jan 1970|Max-Age=0/)
    assert.equal(await total(), 0)
  })
  test('large payloads and abusive attempts are bounded', async ({ assert }) => {
    const large = await send([event('page_view', { extra: 'a'.repeat(9000) })])
    assert.equal(large.status, 413)
    for (let i = 0; i < 120; i++) {
      const response = await send([event()])
      assert.equal(response.status, 204)
    }
    const blocked = await send([event()])
    assert.equal(blocked.status, 429)
  })
  test('hourly counters deduplicate retries and browsers without changing daily totals', async ({
    assert,
  }) => {
    const batch = [event('visit', { source: 'direct' }), event(), event()]
    const hash = 'a'.repeat(64)
    await Promise.all([
      collectEvents('preview', batch, hash),
      collectEvents('preview', batch, hash),
    ])
    await collectEvents('preview', [event()], hash)
    await collectEvents('production', [event()], 'b'.repeat(64))
    const stats = await analyticsStatistics('1', 'preview')
    assert.exists(stats.hourly)
    assert.equal(stats.visits, 1)
    assert.equal(stats.pageViews, 3)
    assert.equal(stats.uniqueVisitors, 1)
    assert.equal(
      stats.hourly!.chart.reduce((sum, point) => sum + (point.total || 0), 0),
      1
    )
    assert.equal(
      stats.hourly!.pageViewsChart.reduce((sum, point) => sum + (point.total || 0), 0),
      3
    )
    assert.equal(
      stats.hourly!.uniqueChart.reduce((sum, point) => sum + (point.total || 0), 0),
      1
    )
    const today = DateTime.now().setZone('Europe/Paris').toISODate()!
    const custom = await analyticsStatistics('custom', 'preview', { from: today, to: today })
    assert.deepEqual(custom.hourly, stats.hourly)
    const week = await analyticsStatistics('7', 'preview')
    const all = await analyticsStatistics('all', 'preview')
    const range = await analyticsStatistics('custom', 'preview', {
      from: DateTime.now().minus({ days: 1 }).toISODate()!,
      to: today,
    })
    assert.isNull(week.hourly)
    assert.isNull(all.hourly)
    assert.isNull(range.hourly)
  })

  test('Paris hours preserve midnight boundaries, repeated hours and distinct visitors per hour', async ({
    assert,
  }) => {
    const day = DateTime.fromISO('2026-10-25', { zone: 'Europe/Paris' })
    const hours = ['2026-10-25T00:00:00Z', '2026-10-25T01:00:00Z']
    await db
      .table('analytics_hourly')
      .multiInsert([
        ...hours.map((hour) => ({ hour, environment: 'preview', event: 'visit', total: 1 })),
        { hour: '2026-10-24T21:00:00Z', environment: 'preview', event: 'visit', total: 99 },
        { hour: '2026-10-25T23:00:00Z', environment: 'preview', event: 'visit', total: 99 },
        { hour: hours[0], environment: 'production', event: 'visit', total: 99 },
      ])
    await db
      .table('analytics_hourly_visitors')
      .multiInsert(
        hours.map((hour) => ({ hour, environment: 'preview', visitor_hash: 'a'.repeat(64) }))
      )
    const stats = await hourlyStatistics(day, 'preview', day.plus({ days: 1 }))
    assert.lengthOf(stats.chart, 25)
    const repeated = stats.chart.filter((point) => point.label === '02:00')
    assert.lengthOf(repeated, 2)
    assert.notEqual(repeated[0].date, repeated[1].date)
    assert.notEqual(repeated[0].slot, repeated[1].slot)
    assert.equal(
      stats.chart.reduce((sum, point) => sum + (point.total || 0), 0),
      2
    )
    assert.equal(
      stats.uniqueChart.reduce((sum, point) => sum + (point.total || 0), 0),
      2
    )
    const spring = DateTime.fromISO('2026-03-29', { zone: 'Europe/Paris' })
    const shorter = await hourlyStatistics(spring, 'preview', spring.plus({ days: 1 }))
    assert.lengthOf(shorter.chart, 23)
    assert.isFalse(shorter.chart.some((point) => point.label === '02:00'))
  })

  test('uncollected and future hours are null, while collected empty hours are zero', async ({
    assert,
  }) => {
    const day = DateTime.fromISO('2026-12-05', { zone: 'Europe/Paris' })
    await db
      .from('analytics_hourly_coverage')
      .update({ started_at: day.set({ hour: 10, minute: 30 }).toUTC().toISO()! })
    const stats = await hourlyStatistics(day, 'preview', day.set({ hour: 12, minute: 20 }))
    assert.isTrue(stats.partial)
    assert.isTrue(
      stats.chart
        .slice(0, 10)
        .every((point) => point.total === null && point.state === 'unavailable')
    )
    assert.isTrue(stats.chart.slice(10, 13).every((point) => point.total === 0))
    assert.isTrue(
      stats.chart.slice(13).every((point) => point.total === null && point.state === 'future')
    )
    const before = await hourlyStatistics(day.minus({ days: 1 }), 'preview', day)
    assert.isTrue(before.chart.every((point) => point.total === null))
    const cutoff = DateTime.now()
      .setZone('Europe/Paris')
      .startOf('month')
      .minus({ months: 12 })
      .toUTC()
    const old = cutoff.minus({ hours: 1 }).toFormat("yyyy-MM-dd'T'HH:mm:ss'Z'")
    await db
      .table('analytics_hourly')
      .insert({ hour: old, environment: 'preview', event: 'visit', total: 4 })
    await db
      .table('analytics_hourly_visitors')
      .insert({ hour: old, environment: 'preview', visitor_hash: 'a'.repeat(64) })
    await cleanAnalytics()
    assert.isNull(await db.from('analytics_hourly').where('hour', old).first())
    assert.isNull(await db.from('analytics_hourly_visitors').where('hour', old).first())
  })
})
