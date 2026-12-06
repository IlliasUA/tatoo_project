import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'
import ContactCleanup from '#services/contact_cleanup'

export default class ContactCleanupSchedule {
  constructor(private cleanup: Pick<ContactCleanup, 'run'> = new ContactCleanup()) {}

  async tick(now = new Date()) {
    if (!env.get('CONTACT_CLEANUP_ENABLED')) return { state: 'disabled' }
    const date = DateTime.fromJSDate(now, { zone: 'Europe/Paris' })
    if (!date.isValid) throw new Error('Invalid cleanup schedule date')
    const day = date.toISODate()!
    return db.transaction(async (trx) => {
      // Keep this row locked for the whole run; other workers skip rather than wait.
      const row = await trx
        .from('contact_cleanup_schedule')
        .where('id', 1)
        .forUpdate()
        .skipLocked()
        .first()
      if (!row) return { state: 'busy_or_not_ready' }
      if (row.last_attempt_day && row.last_attempt_day >= day) return { state: 'already_ran' }
      const state = trx.from('contact_cleanup_schedule').where('id', 1)
      await state
        .clone()
        .update({ last_attempt_day: day, started_at: now, finished_at: null, error_code: null })
      logger.info({ event: 'contact_cleanup_daily_started', day })
      try {
        const result = await this.cleanup.run({ apply: true, now })
        if (!('pendingFiles' in result)) throw new Error('Cleanup did not apply')
        const partial = Boolean(
          result.pendingFiles || result.skippedSending || result.skippedInvalidKeys
        )
        await state.clone().update({
          finished_at: new Date(),
          error_code: partial ? 'cleanup_incomplete' : null,
          ...(partial ? {} : { last_success_day: day }),
        })
        logger.info({
          event: 'contact_cleanup_daily_finished',
          day,
          result: partial ? 'partial' : 'complete',
        })
        return { state: partial ? 'partial' : 'complete' }
      } catch {
        await state.clone().update({ finished_at: new Date(), error_code: 'cleanup_failed' })
        // Never log exception objects, SQL bindings or contact data.
        logger.error({ event: 'contact_cleanup_daily_failed', code: 'cleanup_failed', day })
        return { state: 'failed' }
      }
    })
  }
}
