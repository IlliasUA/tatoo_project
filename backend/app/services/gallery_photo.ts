import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp, { type Sharp } from 'sharp'

const execute = promisify(execFile)
const options = { limitInputPixels: 72000000, failOn: 'error' as const }
let decodingHeic = false

export class HeicDecoderBusy extends Error {}

/** Decode HEVC outside Node, then use the same WebP pipeline as other uploads. */
export async function galleryPhoto(input: Buffer, source: string) {
  const image = sharp(input, options)
  const metadata = await image.metadata()
  if (
    !['jpeg', 'png', 'webp', 'heif'].includes(metadata.format || '') ||
    (metadata.pages || 1) !== 1 ||
    !metadata.width ||
    !metadata.height ||
    metadata.width * metadata.height > options.limitInputPixels
  )
    throw new Error('Unsupported or oversized photo')

  const encode = (photo: Sharp) =>
    photo
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 92 })
      .toBuffer({ resolveWithObject: true })
  if (metadata.format !== 'heif') return encode(image)

  // Avoid several large HEIC decoders competing for memory on this small server.
  if (decodingHeic) throw new HeicDecoderBusy()
  decodingHeic = true
  let directory: string | undefined
  try {
    directory = await mkdtemp(join(tmpdir(), 'alina-heic-'))
    const decoded = join(directory, 'photo.png')
    await execute('heif-convert', [source, decoded], {
      timeout: 30000,
      killSignal: 'SIGKILL',
      maxBuffer: 65536,
    })
    return await encode(sharp(decoded, options))
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true })
    } finally {
      decodingHeic = false
    }
  }
}
