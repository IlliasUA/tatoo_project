import { randomUUID } from 'node:crypto'
import { type HttpContext, ExceptionHandler } from '@adonisjs/core/http'
import { contactStorageFailure } from '#services/contact_storage'
import logger from '@adonisjs/core/services/logger'

const references = new WeakMap<HttpContext, string>()
function errorReference(ctx: HttpContext) {
  let value = references.get(ctx)
  if (!value) {
    value = randomUUID()
    references.set(ctx, value)
  }
  return value
}
const safeCodes = new Set([
  'ER_DUP_ENTRY',
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_BAD_FIELD_ERROR',
  'ER_NO_SUCH_TABLE',
  'ER_ACCESS_DENIED_ERROR',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOSPC',
  'EDQUOT',
  'E_CONTACT_STORAGE',
  'E_CONTACT_IMAGES',
  'E_GALLERY_FULL',
  'E_VALIDATION_ERROR',
  'E_ROUTE_NOT_FOUND',
  'E_REQUEST_ENTITY_TOO_LARGE',
  'E_BAD_JSON_BODY',
  'E_MALFORMED_FORM_DATA',
])
function safeCode(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return typeof code === 'string' && safeCodes.has(code) ? code : 'E_INTERNAL'
}
function statusOf(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : 500
}
const imageMessages = new Set([
  'Vous pouvez joindre 3 images maximum.',
  'Les images ne doivent pas dépasser 10 Mo au total.',
  'Formats acceptés : JPG, PNG et WebP, 5 Mo maximum par image.',
  'Une image est illisible, animée ou trop grande en pixels. Utilisez une image JPG, PNG ou WebP de 24 mégapixels maximum.',
])
const fieldNames = new Set(['requestId', 'name', 'email', 'phone', 'instagram', 'topic', 'message'])
const messages: Record<number, string> = {
  400: 'La requête est incorrecte.',
  401: 'Reconnectez-vous pour continuer.',
  403: 'Cette action n’est pas autorisée.',
  404: 'Cette ressource n’est plus disponible.',
  405: 'Cette action n’est pas disponible.',
  408: 'La demande a expiré. Réessayez.',
  413: 'Les fichiers sont trop volumineux.',
  415: 'Format de requête non accepté.',
  422: 'Vérifiez vos coordonnées, votre message et vos images.',
  429: 'Trop de tentatives. Réessayez plus tard.',
}

export default class HttpExceptionHandler extends ExceptionHandler {
  // Keep the HTTP boundary safe in development and preview as well as production.
  protected debug = false

  async handle(error: unknown, ctx: HttpContext) {
    const errorId = errorReference(ctx)
    ctx.response.header('Cache-Control', 'no-store')
    ctx.response.header('X-Error-ID', errorId)
    if (ctx.route?.pattern === '/api/contact' && contactStorageFailure(error)) {
      return ctx.response.status(507).send({
        code: 'E_CONTACT_STORAGE',
        errorId,
        message:
          'Le stockage est temporairement indisponible. Contactez Alina sur WhatsApp ou Instagram.',
      })
    }
    const status = statusOf(error)
    const code = safeCode(error)
    // Never forward validation metadata, submitted values or raw messages.
    if (status === 422 && code === 'E_VALIDATION_ERROR') {
      const entries =
        error && typeof error === 'object' && 'messages' in error && Array.isArray(error.messages)
          ? error.messages
          : []
      const fields = [
        ...new Set(
          entries
            .slice(0, 100)
            .flatMap((entry) =>
              entry && typeof entry.field === 'string' && fieldNames.has(entry.field)
                ? [entry.field as string]
                : []
            )
        ),
      ]
      return ctx.response.status(422).send({
        code,
        errorId,
        message: messages[422],
        errors: fields.map((field) => ({ field, message: 'Vérifiez ce champ.' })),
      })
    }
    if (status === 422 && code === 'E_CONTACT_IMAGES') {
      const source = error instanceof Error ? error.message : ''
      return ctx.response.status(422).send({
        code,
        errorId,
        message: imageMessages.has(source)
          ? source
          : 'Formats acceptés : JPG, PNG et WebP, 5 Mo maximum par image.',
      })
    }
    if (status === 422 && code === 'E_GALLERY_FULL')
      return ctx.response
        .status(422)
        .send({ code, errorId, message: 'La galerie contient déjà 500 photos.' })
    return ctx.response.status(status).send({
      code: status >= 500 ? 'E_INTERNAL' : 'E_REQUEST',
      errorId,
      message:
        status >= 500
          ? 'Le serveur est indisponible. Réessayez.'
          : messages[status] || 'La requête ne peut pas être traitée.',
    })
  }

  async report(error: unknown, ctx: HttpContext) {
    const reason = contactStorageFailure(error)
    if (ctx.route?.pattern === '/api/contact' && reason) {
      logger.warn({
        event: 'contact_storage_unavailable',
        code: 'E_CONTACT_STORAGE',
        reason,
        status: 507,
        errorId: errorReference(ctx),
      })
      return
    }
    const status = statusOf(error)
    if ([400, 401, 404, 422].includes(status)) return
    // Never pass exceptions, URLs, request context, stacks or arbitrary error codes to Pino.
    const entry = {
      event: 'http_request_failed',
      code: safeCode(error),
      status,
      errorId: errorReference(ctx),
    }
    if (status >= 500) logger.error(entry)
    else logger.warn(entry)
  }
}
