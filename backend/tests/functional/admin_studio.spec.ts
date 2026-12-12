import { test } from '@japa/runner'
import env from '#start/env'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'

const origin = `http://${env.get('HOST')}:${env.get('PORT')}`

test.group('Admin studio videos', (group) => {
  group.each.setup(async () => {
    env.set('TURNSTILE_ENABLED', false)
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    const user = await User.create({
      email: 'studio@example.com',
      password: 'Test-only-long-password',
    })
    await db.from('users').where('id', user.id).update({ is_admin: true })
  })
  group.each.teardown(async () => {
    await db.from('sessions').delete()
    await db.from('admin_rate_limits').delete()
    await db.from('users').where('email', 'studio@example.com').delete()
  })
  test('catalogue order and deletion are reflected publicly and require an admin session', async ({
    assert,
  }) => {
    let cookie = ''
    let token = ''
    async function call(path: string, method = 'GET', body?: Record<string, unknown>) {
      const response = await fetch(origin + path, {
        method,
        headers: {
          'Cookie': cookie,
          'Origin': origin,
          'X-Admin-CSRF': token,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const session = response.headers
        .getSetCookie()
        .find((value) => value.startsWith('adonis-session='))
      if (session) cookie = session.split(';')[0]
      return response
    }
    const publicResponse = await call('/api/studio/videos')
    assert.equal(publicResponse.status, 200)
    const original = (await publicResponse.json()) as Array<{
      id: number
      src: string
      position: number
    }>
    assert.lengthOf(original, 9)
    assert.equal(original[0].src, 'videos/studio/clip_5.mp4')
    const guest = await call('/api/admin/studio/videos')
    assert.equal(guest.status, 401)
    const session = await call('/api/admin/session')
    token = ((await session.json()) as { csrfToken: string }).csrfToken
    const login = await call('/api/admin/login', 'POST', {
      email: 'studio@example.com',
      password: 'Test-only-long-password',
    })
    assert.equal(login.status, 200)
    token = ((await login.json()) as { csrfToken: string }).csrfToken
    const ids = original.map((item) => item.id).reverse()
    const invalid = await call('/api/admin/studio/videos/order', 'PUT', { ids: [ids[0], ids[0]] })
    assert.equal(invalid.status, 400)
    const reordered = await call('/api/admin/studio/videos/order', 'PUT', { ids })
    assert.equal(reordered.status, 200)
    const afterOrderResponse = await call('/api/studio/videos')
    const afterOrder = (await afterOrderResponse.json()) as Array<{
      id: number
      position: number
    }>
    assert.deepEqual(
      afterOrder.map((item) => item.id),
      ids
    )
    const deleted = await call(`/api/admin/studio/videos/${ids[0]}`, 'DELETE', {
      confirmation: String(ids[0]),
    })
    assert.equal(deleted.status, 200)
    const afterDeleteResponse = await call('/api/studio/videos')
    const afterDelete = (await afterDeleteResponse.json()) as Array<{
      id: number
      position: number
    }>
    assert.lengthOf(afterDelete, 8)
    assert.deepEqual(
      afterDelete.map((item) => item.position),
      Array.from({ length: 8 }, (_, index) => index)
    )
  })
})
