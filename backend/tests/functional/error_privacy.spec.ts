import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import Handler from '../../app/exceptions/handler.js'
import { ContactStorageUnavailable } from '#services/contact_storage'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`
const secret = 'audit-personal@example.invalid private-password private-token private-message'
let records: unknown[][] = []
const originalError = logger.error
const originalWarn = logger.warn
function context(pattern = '/api/contact') {
  const headers: Record<string, string> = {}
  let status = 0
  let body: unknown
  const ctx = {
    route: { pattern },
    request: { id: () => secret },
    response: {
      header(name: string, value: string) {
        headers[name] = value
        return this
      },
      status(value: number) {
        status = value
        return this
      },
      send(value: unknown) {
        body = value
        return this
      },
    },
  } as unknown as HttpContext
  return {
    ctx,
    headers,
    get status() {
      return status
    },
    get body() {
      return body
    },
  }
}
function synthetic(code = 'ER_LOCK_DEADLOCK') {
  return Object.assign(
    new Error(`insert into contact_requests(email,password,token,message) values ('${secret}')`),
    {
      code,
      sql: secret,
      bindings: [secret],
      stack: secret,
      cause: new Error(secret),
      headers: { authorization: secret },
    }
  )
}

test.group('Safe HTTP error boundary', (group) => {
  group.each.setup(async () => {
    if (!env.get('DB_DATABASE').endsWith('_test'))
      throw new Error('Separate test database required')
    env.set('TURNSTILE_ENABLED', false)
    env.set('ANALYTICS_PREVIEW_HOSTS', env.get('HOST'))
    env.set('ANALYTICS_PRODUCTION_HOSTS', 'production.test')
    records = []
    logger.error = ((...args: unknown[]) => {
      records.push(args)
    }) as typeof logger.error
    logger.warn = ((...args: unknown[]) => {
      records.push(args)
    }) as typeof logger.warn
    await db.from('admin_rate_limits').delete()
  })
  group.each.teardown(() => {
    logger.error = originalError
    logger.warn = originalWarn
  })

  test('SQL errors expose no SQL, secrets, stack or arbitrary context; response/log IDs match', async ({
    assert,
  }) => {
    const h = new Handler()
    const c = context()
    await h.report(synthetic(), c.ctx)
    await h.handle(synthetic(), c.ctx)
    assert.equal(c.status, 500)
    const body = c.body as { message: string; code: string; errorId: string }
    assert.equal(body.code, 'E_INTERNAL')
    assert.equal(body.message, 'Le serveur est indisponible. Réessayez.')
    assert.match(body.errorId, /^[a-f0-9-]{36}$/)
    assert.equal(c.headers['X-Error-ID'], body.errorId)
    assert.equal(c.headers['Cache-Control'], 'no-store')
    assert.deepEqual(records, [
      [
        {
          event: 'http_request_failed',
          code: 'ER_LOCK_DEADLOCK',
          status: 500,
          errorId: body.errorId,
        },
      ],
    ])
    assert.notInclude(JSON.stringify([c.body, c.headers, records]), secret)
  })
  test('unknown error codes and malformed thrown values are never echoed', async ({ assert }) => {
    const h = new Handler()
    for (const error of [
      synthetic(secret),
      secret,
      { status: 200, message: secret, code: secret },
      null,
    ]) {
      const c = context()
      await h.handle(error, c.ctx)
      await h.report(error, c.ctx)
      assert.equal(c.status, 500)
      assert.notInclude(JSON.stringify([c.body, records]), secret)
    }
  })
  test('validation retains only known field names and drops metadata, values and raw messages', async ({
    assert,
  }) => {
    const h = new Handler()
    const c = context()
    const error = {
      status: 422,
      code: 'E_VALIDATION_ERROR',
      message: secret,
      messages: [
        { field: 'email', message: secret, rule: secret, meta: { value: secret } },
        { field: secret, message: secret },
        { field: 'email', message: secret },
        { field: 'phone', message: secret },
      ],
    }
    await h.handle(error, c.ctx)
    await h.report(error, c.ctx)
    assert.equal(c.status, 422)
    const body = c.body as { errors: { field: string; message: string }[] }
    assert.deepEqual(body.errors, [
      { field: 'email', message: 'Vérifiez ce champ.' },
      { field: 'phone', message: 'Vérifiez ce champ.' },
    ])
    assert.notInclude(JSON.stringify(body), secret)
    assert.lengthOf(records, 0)
  })
  test('only allowlisted image messages are public; gallery and storage errors stay usable', async ({
    assert,
  }) => {
    const h = new Handler()
    const image = context()
    await h.handle(
      Object.assign(new Error('Vous pouvez joindre 3 images maximum.'), {
        status: 422,
        code: 'E_CONTACT_IMAGES',
      }),
      image.ctx
    )
    assert.equal(
      (image.body as { message: string }).message,
      'Vous pouvez joindre 3 images maximum.'
    )
    const unsafe = context()
    await h.handle(
      Object.assign(new Error(secret), { status: 422, code: 'E_CONTACT_IMAGES' }),
      unsafe.ctx
    )
    assert.notInclude(JSON.stringify(unsafe.body), secret)
    const gallery = context('/api/admin/gallery')
    await h.handle(
      Object.assign(new Error(secret), { status: 422, code: 'E_GALLERY_FULL' }),
      gallery.ctx
    )
    assert.equal(
      (gallery.body as { message: string }).message,
      'La galerie contient déjà 500 photos.'
    )
    const storage = context()
    const error = new ContactStorageUnavailable('quota')
    await h.handle(error, storage.ctx)
    await h.report(error, storage.ctx)
    assert.equal(storage.status, 507)
    assert.equal((storage.body as { code: string }).code, 'E_CONTACT_STORAGE')
    assert.notInclude(JSON.stringify(records), 'Contact attachment storage unavailable')
  })
  test('real login endpoint masks an injected database failure in both response and logging', async ({
    assert,
  }) => {
    const session = await fetch(`${origin}/api/admin/session`)
    const bootstrap = (await session.json()) as { csrfToken: string }
    const cookie = session.headers
      .getSetCookie()
      .find((value) => value.startsWith('adonis-session='))!
      .split(';')[0]
    const original = User.verifyCredentials
    try {
      User.verifyCredentials = async () => {
        throw synthetic()
      }
      const response = await fetch(`${origin}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Origin': origin,
          'Cookie': cookie,
          'Content-Type': 'application/json',
          'X-Admin-CSRF': bootstrap.csrfToken,
          'X-Request-ID': secret,
        },
        body: JSON.stringify({ email: 'audit@example.invalid', password: 'fake-password-123456' }),
      })
      assert.equal(response.status, 500)
      const body = (await response.json()) as { code: string; errorId: string }
      assert.equal(body.code, 'E_INTERNAL')
      assert.equal(response.headers.get('x-error-id'), body.errorId)
      assert.notInclude(JSON.stringify([body, records]), secret)
      assert.isTrue(
        records.some((args) => (args[0] as { errorId?: string })?.errorId === body.errorId)
      )
    } finally {
      User.verifyCredentials = original
    }
  })
  test('malformed JSON and missing routes never reflect submitted data or paths', async ({
    assert,
  }) => {
    const consent = `alina_analytics_consent=${encodeURIComponent(JSON.stringify({ version: 3, analytics: 'granted', timestamp: Date.now() }))}`
    const bad = await fetch(`${origin}/api/analytics/events`, {
      method: 'POST',
      headers: { 'Origin': origin, 'Cookie': consent, 'Content-Type': 'application/json' },
      body: `{"message":"${secret}"`,
    })
    assert.equal(bad.status, 400)
    assert.notInclude(await bad.text(), secret)
    const missing = await fetch(`${origin}/api/not-found/${encodeURIComponent(secret)}`)
    assert.equal(missing.status, 404)
    assert.notInclude(await missing.text(), secret)
    assert.notInclude(JSON.stringify(records), secret)
  })
})
