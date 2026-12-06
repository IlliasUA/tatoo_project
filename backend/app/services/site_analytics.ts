import { createHash, createHmac, randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'
import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'

export const events = [
  'visit',
  'page_view',
  'instagram_click',
  'whatsapp_click',
  'form_open',
  'form_submit',
  'gallery_open',
]
export const pages = ['home', 'portfolio', 'permanent', 'formation', 'legal']
export const sources = ['direct', 'instagram', 'facebook', 'google', 'bing', 'other']
export function analyticsEnvironment(host: string) {
  const normalize = (raw: string) =>
    raw
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  if (normalize(env.get('ANALYTICS_PRODUCTION_HOSTS') || '').includes(host))
    return env.get('ANALYTICS_PRODUCTION_ENABLED') ? 'production' : null
  if (normalize(env.get('ANALYTICS_PREVIEW_HOSTS') || '').includes(host)) return 'preview'
  return null
}
export function excludeAdminAnalytics(ctx: HttpContext) {
  ctx.response.cookie('alina_analytics_admin', 'excluded', {
    path: '/api/analytics',
    httpOnly: true,
    secure: app.inProduction,
    sameSite: 'lax',
    maxAge: 180 * 24 * 3600,
  })
}
export function analyticsConsent(ctx: HttpContext) {
  try {
    // The consent cookie is intentionally unsigned: the visitor can always refuse tracking.
    const raw = ctx.request
      .header('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith('alina_analytics_consent='))
    if (!raw) return false
    const choice = JSON.parse(decodeURIComponent(raw.slice('alina_analytics_consent='.length)))
    return (
      choice.version === 3 &&
      choice.analytics === 'granted' &&
      Number.isFinite(choice.timestamp) &&
      choice.timestamp <= Date.now() &&
      Date.now() - choice.timestamp < 180 * 86400000
    )
  } catch {
    return false
  }
}
const visitorOptions = {
  path: '/api/analytics',
  httpOnly: true,
  secure: app.inProduction,
  sameSite: 'lax' as const,
}
function visitorCookie(ctx: HttpContext): { id: string; createdAt: number } | null {
  const value = ctx.request.cookie('alina_analytics_visitor')
  if (
    !value ||
    typeof value.id !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value.id) ||
    !Number.isFinite(value.createdAt) ||
    value.createdAt > Date.now() ||
    Date.now() - value.createdAt >= 180 * 86400000
  )
    return null
  return value
}
export function ensureVisitorCookie(ctx: HttpContext) {
  if (visitorCookie(ctx)) return
  ctx.response.cookie(
    'alina_analytics_visitor',
    { id: randomUUID(), createdAt: Date.now() },
    { ...visitorOptions, maxAge: 180 * 24 * 3600 }
  )
}
export function forgetVisitorCookie(ctx: HttpContext) {
  ctx.response.clearCookie('alina_analytics_visitor', visitorOptions)
}
export function analyticsVisitorHash(ctx: HttpContext, environment: string) {
  const visitor = visitorCookie(ctx)
  return visitor
    ? createHmac('sha256', env.get('APP_KEY').release())
        .update(`analytics-visitor:${environment}:${visitor.id}`)
        .digest('hex')
    : null
}
export async function collectEvents(
  environment: string,
  input: unknown,
  visitorHash: string | null = null
) {
  if (!Array.isArray(input) || !input.length || input.length > 10) return false
  const clean: { id: string; event: string; page: string; source: string; photo: number }[] = []
  for (const value of input) {
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).some((key) => !['id', 'event', 'page', 'source', 'photo'].includes(key)) ||
      typeof value.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id) ||
      !events.includes(value.event) ||
      !pages.includes(value.page)
    )
      return false
    const source = value.event === 'visit' ? value.source : 'none'
    if (value.event === 'visit' && !sources.includes(source)) return false
    const photo = value.event === 'gallery_open' ? value.photo : 0
    if (
      !Number.isSafeInteger(photo) ||
      photo < 0 ||
      (value.event === 'gallery_open' && photo === 0)
    )
      return false
    if (photo && !(await db.from('gallery_images').where('id', photo).first())) return false
    clean.push({ id: value.id, event: value.event, page: value.page, source, photo })
  }
  const received = DateTime.now().setZone('Europe/Paris')
  const day = received.toISODate()!
  const hour = utcHour(received)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db.transaction(async (trx) => {
        // Short batches serialize per environment, including their receipts and counters.
        await trx
          .table('analytics_locks')
          .insert({ environment })
          .onConflict('environment')
          .merge({ environment })
        if (visitorHash)
          await trx
            .table('analytics_visitors')
            .insert({ day, environment, visitor_hash: visitorHash })
            .onConflict(['day', 'environment', 'visitor_hash'])
            .ignore()
        // Stable ordering prevents deadlocks for concurrent batches containing the same events.
        for (const value of clean.sort((a, b) => a.id.localeCompare(b.id))) {
          const key = createHash('sha256').update(`${environment}:${value.id}`).digest('hex')
          await trx
            .table('analytics_receipts')
            .insert({ key, expires_at: new Date(Date.now() + 47 * 3600000) })
            .onConflict('key')
            .merge({ key })
          const claimed = await trx
            .from('analytics_receipts')
            .where('key', key)
            .where('claimed', false)
            .update({ claimed: true })
          if (!claimed) continue
          if (visitorHash)
            await trx
              .table('analytics_hourly_visitors')
              .insert({ hour, environment, visitor_hash: visitorHash })
              .onConflict(['hour', 'environment', 'visitor_hash'])
              .ignore()
          if (['visit', 'page_view'].includes(value.event)) {
            const hourlyDimensions = { hour, environment, event: value.event }
            await trx
              .table('analytics_hourly')
              .insert({ ...hourlyDimensions, total: 0 })
              .onConflict(['hour', 'environment', 'event'])
              .merge(hourlyDimensions)
            await trx.from('analytics_hourly').where(hourlyDimensions).increment('total', 1)
          }
          const dimensions = {
            day,
            environment,
            event: value.event,
            page: value.page,
            source: value.source,
            photo: value.photo,
          }
          await trx
            .table('analytics_daily')
            .insert({ ...dimensions, total: 0 })
            .onConflict(['day', 'environment', 'event', 'page', 'source', 'photo'])
            .merge(dimensions)
          await trx.from('analytics_daily').where(dimensions).increment('total', 1)
        }
      })
      return true
    } catch (error) {
      if ((error as { code?: string }).code !== 'ER_LOCK_DEADLOCK' || attempt === 2) throw error
    }
  }
  return true
}
export async function cleanAnalytics() {
  await db.from('analytics_receipts').where('expires_at', '<=', new Date()).delete()
  await db.from('admin_rate_limits').where('expires_at', '<=', new Date()).delete()
  const hourlyCutoff = utcHour(
    DateTime.now().setZone('Europe/Paris').startOf('month').minus({ months: 12 })
  )
  for (const table of ['analytics_hourly', 'analytics_hourly_visitors'])
    await db.from(table).where('hour', '<', hourlyCutoff).delete()
  await db
    .from('analytics_visitors')
    .where(
      'day',
      '<',
      DateTime.now().setZone('Europe/Paris').startOf('month').minus({ months: 12 }).toISODate()!
    )
    .delete()
  await db
    .from('analytics_daily')
    .where(
      'day',
      '<',
      DateTime.now().setZone('Europe/Paris').startOf('month').minus({ months: 12 }).toISODate()!
    )
    .delete()
}

export async function analyticsStatistics(
  period: string,
  environment: string,
  range?: { from: string; to: string }
) {
  const now = DateTime.now().setZone('Europe/Paris')
  const end = range ? DateTime.fromISO(range.to, { zone: 'Europe/Paris' }) : now
  const start = range
    ? DateTime.fromISO(range.from, { zone: 'Europe/Paris' })
    : period === 'all'
      ? now.startOf('month').minus({ months: 12 })
      : now.startOf('day').minus({ days: Number(period) - 1 })
  const rows = await db
    .from('analytics_daily')
    .where('environment', environment)
    .whereBetween('day', [start.toISODate()!, end.toISODate()!])
  const unique = await db
    .from('analytics_visitors')
    .where('environment', environment)
    .whereBetween('day', [start.toISODate()!, end.toISODate()!])
    .countDistinct('visitor_hash as total')
    .first()
  const bucket = period === 'all' ? "DATE_FORMAT(day, '%Y-%m')" : "DATE_FORMAT(day, '%Y-%m-%d')"
  const uniqueBuckets = await db
    .from('analytics_visitors')
    .where('environment', environment)
    .whereBetween('day', [start.toISODate()!, end.toISODate()!])
    .select(db.raw(`${bucket} as bucket`))
    .countDistinct('visitor_hash as total')
    .groupByRaw(bucket)
  const totals: Record<string, number> = Object.fromEntries(events.map((event) => [event, 0]))
  const chart = new Map<string, number>()
  const pageViewsChart = new Map<string, number>()
  const sourceCounts = new Map<string, number>()
  const pageCounts = new Map<string, number>()
  const photoCounts = new Map<number, number>()
  for (
    let date = start;
    date <= end;
    date = period === 'all' ? date.plus({ months: 1 }) : date.plus({ days: 1 })
  )
    chart.set(date.toFormat(period === 'all' ? 'yyyy-MM' : 'yyyy-MM-dd'), 0)
  for (const date of chart.keys()) pageViewsChart.set(date, 0)
  for (const row of rows) {
    const count = Number(row.total)
    totals[row.event] += count
    if (row.event === 'visit') {
      const date =
        row.day instanceof Date
          ? DateTime.fromJSDate(row.day).toFormat(period === 'all' ? 'yyyy-MM' : 'yyyy-MM-dd')
          : String(row.day).slice(0, period === 'all' ? 7 : 10)
      chart.set(date, (chart.get(date) || 0) + count)
      sourceCounts.set(row.source, (sourceCounts.get(row.source) || 0) + count)
    }
    if (row.event === 'page_view') {
      pageCounts.set(row.page, (pageCounts.get(row.page) || 0) + count)
      const date =
        row.day instanceof Date
          ? DateTime.fromJSDate(row.day, { zone: 'utc' }).toFormat(
              period === 'all' ? 'yyyy-MM' : 'yyyy-MM-dd'
            )
          : String(row.day).slice(0, period === 'all' ? 7 : 10)
      pageViewsChart.set(date, (pageViewsChart.get(date) || 0) + count)
    }
    if (row.event === 'gallery_open')
      photoCounts.set(Number(row.photo), (photoCounts.get(Number(row.photo)) || 0) + count)
  }
  const rank = <T>(counts: Map<T, number>) =>
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, total]) => ({ name, total }))
  const rankedPhotos = rank(photoCounts)
  const photos = rankedPhotos.length
    ? await db.from('gallery_images').whereIn(
        'id',
        rankedPhotos.map((item) => item.name)
      )
    : []
  return {
    hourly:
      start.toISODate() === end.toISODate()
        ? await hourlyStatistics(start, environment, now)
        : null,
    uniqueChart: [...chart.keys()].map((date) => ({
      date,
      total: Number(uniqueBuckets.find((row) => row.bucket === date)?.total || 0),
    })),
    pageViews: totals.page_view,
    pageViewsChart: [...pageViewsChart].map(([date, total]) => ({ date, total })),
    uniqueVisitors: Number(unique?.total || 0),
    visits: totals.visit,
    instagram: totals.instagram_click,
    whatsapp: totals.whatsapp_click,
    analyticsEnabled: true,
    environment,
    totals,
    chart: [...chart].map(([date, total]) => ({ date, total })),
    sources: rank(sourceCounts),
    pages: rank(pageCounts),
    photos: rankedPhotos.flatMap((item) => {
      const photo = photos.find((row) => Number(row.id) === item.name)
      return photo
        ? [
            {
              id: item.name,
              total: item.total,
              src: photo.storage_key
                ? `/api/gallery/images/${photo.storage_key}`
                : `/${photo.original_src}`,
            },
          ]
        : []
    }),
  }
}

function utcHour(date: DateTime) {
  return date.toUTC().startOf('hour').toFormat("yyyy-MM-dd'T'HH:mm:ss'Z'")
}

// Iterate elapsed hours, so Paris DST days contain 23 or 25 distinct slots.
export async function hourlyStatistics(
  day: DateTime,
  environment: string,
  now: DateTime = DateTime.now()
) {
  const start = day.setZone('Europe/Paris').startOf('day')
  const end = start.plus({ days: 1 })
  const coverage = await db.from('analytics_hourly_coverage').where('id', 1).firstOrFail()
  const started = DateTime.fromISO(coverage.started_at)
  const rows = await db
    .from('analytics_hourly')
    .where('environment', environment)
    .where('hour', '>=', utcHour(start))
    .where('hour', '<', utcHour(end))
  const visitors = await db
    .from('analytics_hourly_visitors')
    .where('environment', environment)
    .where('hour', '>=', utcHour(start))
    .where('hour', '<', utcHour(end))
    .select('hour')
    .countDistinct('visitor_hash as total')
    .groupBy('hour')
  const slots: {
    date: string
    label: string
    slot: string
    interval: string
    available: boolean
    state: string
    key: string
  }[] = []
  const occurrences = new Map<string, number>()
  for (let hour = start; hour < end; hour = hour.plus({ hours: 1 })) {
    const key = utcHour(hour)
    const label = hour.toFormat('HH:mm')
    const occurrence = occurrences.get(label) || 0
    occurrences.set(label, occurrence + 1)
    slots.push({
      date: hour.toISO()!,
      label,
      slot: `${label}#${occurrence}`,
      interval: `${label}–${hour.plus({ hours: 1 }).toFormat('HH:mm')} (UTC${hour.toFormat('ZZ')})`,
      available: hour.plus({ hours: 1 }) > started && hour <= now,
      state:
        hour > now ? 'future' : hour.plus({ hours: 1 }) <= started ? 'unavailable' : 'available',
      key,
    })
  }
  const chart = (event: string) =>
    slots.map(({ key, available, ...slot }) => ({
      ...slot,
      total: available
        ? Number(rows.find((row) => row.hour === key && row.event === event)?.total || 0)
        : null,
    }))
  return {
    partial: started > start,
    chart: chart('visit'),
    pageViewsChart: chart('page_view'),
    uniqueChart: slots.map(({ key, available, ...slot }) => ({
      ...slot,
      total: available ? Number(visitors.find((row) => row.hour === key)?.total || 0) : null,
    })),
  }
}
