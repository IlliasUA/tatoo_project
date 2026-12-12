import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { administrator } from '#services/admin_security'
import ContactStorage, { contactStorageFailure } from '#services/contact_storage'

const directory = () => (app.inTest ? app.tmpPath('studio-videos') : app.makePath('storage/studio'))
const validId = (id: string) => /^[1-9]\d{0,9}$/.test(id)
const validKey = (key: string) => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}\.(mp4|jpg)$/i.test(key)
const item = (row: Record<string, any>) => ({
  id: row.id,
  src: row.storage_key ? `api/studio/media/${row.storage_key}` : row.original_src,
  poster: row.poster_key ? `api/studio/media/${row.poster_key}` : row.original_poster,
  position: Number(row.position),
})
const denied = (ctx: HttpContext) =>
  ctx.response.unauthorized({ message: 'Reconnectez-vous pour continuer.' })

async function run(command: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const process = spawn(command, args, { stdio: 'ignore' })
    const timeout = setTimeout(() => process.kill('SIGKILL'), 90000)
    process.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    process.once('close', (code) => {
      clearTimeout(timeout)
      code === 0 ? resolve() : reject(new Error(`${command} failed`))
    })
  })
}

async function cleanup() {
  const pending = await db.from('studio_file_deletions').select('storage_key').limit(100)
  for (const row of pending) {
    if (!validKey(row.storage_key)) continue
    if (
      await db
        .from('studio_videos')
        .where('storage_key', row.storage_key)
        .orWhere('poster_key', row.storage_key)
        .first()
    )
      continue
    await rm(join(directory(), row.storage_key), { force: true })
    await db.from('studio_file_deletions').where('storage_key', row.storage_key).delete()
  }
}

export default class AdminStudioController {
  async catalogue(ctx: HttpContext) {
    ctx.response.header('Cache-Control', 'no-store')
    const rows = await db.from('studio_videos').orderBy('position').orderBy('id')
    return rows.map(item)
  }
  async index(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    return { items: await this.catalogue(ctx) }
  }
  async media(ctx: HttpContext) {
    const key = String(ctx.params.filename)
    if (
      !validKey(key) ||
      !(await db.from('studio_videos').where('storage_key', key).orWhere('poster_key', key).first())
    )
      return ctx.response.notFound()
    try {
      const path = join(directory(), key)
      const file = await stat(path)
      if (!file.isFile() || file.size > 20 * 1024 ** 2) return ctx.response.notFound()
      ctx.response.header('Content-Type', key.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4')
      ctx.response.header('Cache-Control', 'public, max-age=86400, immutable')
      const data = await readFile(path)
      if (key.endsWith('.mp4')) {
        ctx.response.header('Accept-Ranges', 'bytes')
        const range = ctx.request.header('range')
        if (range) {
          const parsed = /^bytes=(\d*)-(\d*)$/.exec(range)
          const suffix = parsed?.[1] === '' && parsed[2] ? Number(parsed[2]) : null
          const start =
            suffix === null
              ? parsed?.[1]
                ? Number(parsed[1])
                : Number.NaN
              : Math.max(0, data.length - suffix)
          const end = suffix === null && parsed?.[2] ? Number(parsed[2]) : data.length - 1
          if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start < 0 ||
            start >= data.length ||
            end < start ||
            end >= data.length
          ) {
            ctx.response.header('Content-Range', `bytes */${data.length}`)
            return ctx.response.status(416).send('')
          }
          ctx.response.header('Content-Range', `bytes ${start}-${end}/${data.length}`)
          return ctx.response.status(206).send(data.subarray(start, end + 1))
        }
      }
      return ctx.response.send(data)
    } catch {
      return ctx.response.notFound()
    }
  }
  async store(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const file = ctx.request.file('video', { size: '20mb', extnames: ['mp4', 'mov'] })
    const files = Object.values(ctx.request.allFiles()).flat()
    const temp = file?.tmpPath
    const uploadId = ctx.request.input('uploadId')
    const replaceId = ctx.request.input('replaceId')
    if (
      files.length !== 1 ||
      !file?.isValid ||
      !temp ||
      typeof uploadId !== 'string' ||
      !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(uploadId) ||
      (replaceId !== undefined && replaceId !== null && !validId(String(replaceId)))
    ) {
      if (temp) await rm(temp, { force: true })
      return ctx.response.unprocessableEntity({
        message: 'Choisissez une vidéo MP4 ou MOV de 20 Mo maximum.',
      })
    }
    const hash = createHash('sha256')
      .update(await readFile(temp))
      .digest('hex')
    const duplicate = await db.from('studio_videos').where('upload_id', uploadId).first()
    if (duplicate) {
      await rm(temp, { force: true })
      return duplicate.source_hash === hash
        ? { item: item(duplicate) }
        : ctx.response.conflict({ message: 'Sélectionnez à nouveau la vidéo.' })
    }
    const videoKey = `${randomUUID()}.mp4`
    const posterKey = `${randomUUID()}.jpg`
    await mkdir(directory(), { recursive: true })
    const videoPath = join(directory(), videoKey)
    const posterPath = join(directory(), posterKey)
    try {
      try {
        await run('ffmpeg', [
          '-nostdin',
          '-v',
          'error',
          '-i',
          temp,
          '-t',
          '12',
          '-an',
          '-vf',
          'scale=720:1280:force_original_aspect_ratio=increase:force_divisible_by=2,crop=720:1280',
          '-r',
          '30',
          '-c:v',
          'libx264',
          '-threads',
          '2',
          '-preset',
          'veryfast',
          '-crf',
          '27',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          videoPath,
        ])
        await run('ffmpeg', [
          '-nostdin',
          '-v',
          'error',
          '-ss',
          '0.5',
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-q:v',
          '4',
          posterPath,
        ])
      } catch {
        return ctx.response.unprocessableEntity({
          message: 'Vidéo illisible. Exportez-la en MP4 ou MOV puis réessayez.',
        })
      }
      const videoStat = await stat(videoPath)
      const posterStat = await stat(posterPath)
      const size = videoStat.size + posterStat.size
      if (size > 20 * 1024 ** 2)
        return ctx.response.unprocessableEntity({ message: 'La vidéo convertie dépasse 20 Mo.' })
      const result = await db.transaction(async (trx) => {
        await ContactStorage.check(trx, directory(), size)
        await trx.from('studio_videos').orderBy('id').forUpdate()
        const existing = replaceId
          ? await trx.from('studio_videos').where('id', String(replaceId)).first()
          : null
        if (replaceId && !existing) return null
        if (existing) {
          for (const key of [existing.storage_key, existing.poster_key].filter(Boolean))
            await trx
              .table('studio_file_deletions')
              .insert({ storage_key: key })
              .onConflict('storage_key')
              .ignore()
          await trx.from('studio_videos').where('id', existing.id).update({
            original_src: null,
            original_poster: null,
            storage_key: videoKey,
            poster_key: posterKey,
            upload_id: uploadId,
            source_hash: hash,
          })
          return trx.from('studio_videos').where('id', existing.id).first()
        }
        const count = await trx.from('studio_videos').count('* as total').first()
        if (Number(count?.total) >= 30) return 'full'
        const last = await trx.from('studio_videos').max('position as position').first()
        await trx.table('studio_videos').insert({
          storage_key: videoKey,
          poster_key: posterKey,
          upload_id: uploadId,
          source_hash: hash,
          position: Number(last?.position ?? -1) + 1,
        })
        return trx.from('studio_videos').where('upload_id', uploadId).first()
      })
      if (result === 'full')
        return ctx.response.unprocessableEntity({ message: 'La galerie contient déjà 30 vidéos.' })
      if (!result) return ctx.response.notFound({ message: 'Cette vidéo n’est plus disponible.' })
      try {
        await cleanup()
      } catch {
        /* Queued files can be cleaned on the next change. */
      }
      return ctx.response.created({ item: item(result) })
    } catch (error) {
      if (contactStorageFailure(error))
        return ctx.response.status(507).send({ message: 'Stockage indisponible.' })
      throw error
    } finally {
      if (!(await db.from('studio_videos').where('storage_key', videoKey).first())) {
        await rm(videoPath, { force: true })
        await rm(posterPath, { force: true })
      }
      await rm(temp, { force: true })
    }
  }
  async order(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const ids = ctx.request.input('ids')
    if (
      !Array.isArray(ids) ||
      ids.length > 30 ||
      new Set(ids.map(String)).size !== ids.length ||
      !ids.every((id) => validId(String(id)))
    )
      return ctx.response.badRequest({ message: 'Ordre des vidéos invalide.' })
    const result = await db.transaction(async (trx) => {
      const rows = await trx.from('studio_videos').orderBy('id').forUpdate()
      if (
        rows.length !== ids.length ||
        !ids.every((id) => rows.some((row) => String(row.id) === String(id)))
      )
        return null
      for (const [position, id] of ids.entries())
        await trx.from('studio_videos').where('id', String(id)).update({ position })
      return trx.from('studio_videos').orderBy('position').orderBy('id')
    })
    if (!result) return ctx.response.conflict({ message: 'La liste a changé. Rechargez-la.' })
    return { items: result.map(item) }
  }
  async destroy(ctx: HttpContext) {
    if (!(await administrator(ctx))) return denied(ctx)
    const id = String(ctx.params.id)
    if (!validId(id)) return ctx.response.notFound()
    if (String(ctx.request.input('confirmation')) !== id)
      return ctx.response.badRequest({ message: 'Confirmez la suppression.' })
    const deleted = await db.transaction(async (trx) => {
      const row = await trx.from('studio_videos').where('id', id).forUpdate().first()
      if (!row) return false
      for (const key of [row.storage_key, row.poster_key].filter(Boolean))
        await trx
          .table('studio_file_deletions')
          .insert({ storage_key: key })
          .onConflict('storage_key')
          .ignore()
      await trx.from('studio_videos').where('id', id).delete()
      const rows = await trx.from('studio_videos').orderBy('position').orderBy('id')
      for (const [position, video] of rows.entries())
        await trx.from('studio_videos').where('id', video.id).update({ position })
      return true
    })
    if (!deleted) return ctx.response.notFound()
    try {
      await cleanup()
    } catch {
      /* The next change retries cleanup. */
    }
    return { deleted: true }
  }
}
