import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'

type Totals = { visits: number; uniqueVisitors: number; pageViews: number }
const empty = (): Totals => ({ visits: 0, uniqueVisitors: 0, pageViews: 0 })
export async function annualAnalytics(
  year: number,
  environment: string,
  now: DateTime = DateTime.now()
) {
  const today = now.setZone('Europe/Paris').startOf('day')
  const earliest = today.startOf('month').minus({ months: 12 })
  if (
    !today.isValid ||
    !Number.isInteger(year) ||
    year < earliest.year ||
    year > today.year ||
    !['preview', 'production'].includes(environment)
  )
    throw new Error('Invalid annual analytics range')
  const start = DateTime.fromObject({ year, month: 1, day: 1 }, { zone: 'Europe/Paris' })
  const compareFrom = start.minus({ months: 1 })
  const from = compareFrom < earliest ? earliest : compareFrom
  const end = start.endOf('year') < today ? start.endOf('year') : today
  const bucket = "DATE_FORMAT(day, '%Y-%m')"
  const daily = await db
    .from('analytics_daily')
    .where('environment', environment)
    .whereBetween('day', [from.toISODate()!, end.toISODate()!])
    .whereIn('event', ['visit', 'page_view'])
    .select(db.raw(`${bucket} as bucket`), 'event')
    .sum('total as total')
    .groupByRaw(bucket)
    .groupBy('event')
  const visitors = await db
    .from('analytics_visitors')
    .where('environment', environment)
    .whereBetween('day', [from.toISODate()!, end.toISODate()!])
    .select(db.raw(`${bucket} as bucket`))
    .countDistinct('visitor_hash as total')
    .groupByRaw(bucket)
  const annualFrom = start < earliest ? earliest : start
  const annualUnique = await db
    .from('analytics_visitors')
    .where('environment', environment)
    .whereBetween('day', [annualFrom.toISODate()!, end.toISODate()!])
    .countDistinct('visitor_hash as total')
    .first()
  const totalsByMonth = new Map<string, Totals>()
  for (const row of daily) {
    const totals = totalsByMonth.get(row.bucket) || empty()
    if (row.event === 'visit') totals.visits += Number(row.total)
    if (row.event === 'page_view') totals.pageViews += Number(row.total)
    totalsByMonth.set(row.bucket, totals)
  }
  for (const row of visitors) {
    const totals = totalsByMonth.get(row.bucket) || empty()
    totals.uniqueVisitors = Number(row.total)
    totalsByMonth.set(row.bucket, totals)
  }
  const available = (month: DateTime) => month >= earliest && month <= today
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = start.plus({ months: index })
    const previous = month.minus({ months: 1 })
    const totals = available(month) ? totalsByMonth.get(month.toFormat('yyyy-MM')) || empty() : null
    const before = available(previous)
      ? totalsByMonth.get(previous.toFormat('yyyy-MM')) || empty()
      : null
    const changes: Record<keyof Totals, number | null> = {
      visits: null,
      uniqueVisitors: null,
      pageViews: null,
    }
    for (const metric of ['visits', 'uniqueVisitors', 'pageViews'] as const)
      if (totals && before && before[metric] > 0)
        changes[metric] = Math.round(((totals[metric] - before[metric]) / before[metric]) * 100)
    return {
      month: index + 1,
      state:
        month > today
          ? 'future'
          : month < earliest
            ? 'unavailable'
            : month.hasSame(today, 'month')
              ? 'current'
              : 'complete',
      totals,
      changes,
    }
  })
  const totals = empty()
  for (const month of months) {
    totals.visits += month.totals?.visits || 0
    totals.pageViews += month.totals?.pageViews || 0
  }
  totals.uniqueVisitors = Number(annualUnique?.total || 0)
  return {
    year,
    environment,
    years: Array.from({ length: today.year - earliest.year + 1 }, (_, index) => today.year - index),
    totals,
    months,
  }
}
