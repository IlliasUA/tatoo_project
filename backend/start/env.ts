/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  // Node
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.string(),

  // App
  APP_KEY: Env.schema.secret(),
  APP_URL: Env.schema.string({ format: 'url', tld: false }),

  // Session
  SESSION_DRIVER: Env.schema.enum(['cookie', 'memory', 'database'] as const),

  // Database
  DB_DATABASE: Env.schema.string(),
  DB_HOST: Env.schema.string(),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string(),
  CONTACT_FORM_ENABLED: Env.schema.boolean.optional(),
  CONTACT_CLEANUP_ENABLED: Env.schema.boolean.optional(),
  CONTACT_STORAGE_MAX_BYTES: Env.schema.number.optional(),
  CONTACT_STORAGE_MIN_FREE_BYTES: Env.schema.number.optional(),
  CONTACT_FROM: Env.schema.string.optional(),
  ADMIN_PUBLIC_URL: Env.schema.string.optional(),
  ANALYTICS_PRODUCTION_ENABLED: Env.schema.boolean.optional(),
  ANALYTICS_PRODUCTION_HOSTS: Env.schema.string.optional(),
  ANALYTICS_PREVIEW_HOSTS: Env.schema.string.optional(),
  PUSH_ENABLED: Env.schema.boolean.optional(),
  PUSH_VAPID_PUBLIC_KEY: Env.schema.string.optional(),
  PUSH_VAPID_PRIVATE_KEY: Env.schema.string.optional(),
  PUSH_VAPID_SUBJECT: Env.schema.string.optional(),
  TELEGRAM_ENABLED: Env.schema.boolean.optional(),
  TELEGRAM_BOT_TOKEN: Env.schema.string.optional(),
  TELEGRAM_CHAT_IDS: Env.schema.string.optional(),
  CONTACT_TO: Env.schema.string(),
  RESEND_API_KEY: Env.schema.string.optional(),
  TURNSTILE_ENABLED: Env.schema.boolean.optional(),
  TURNSTILE_SITE_KEY: Env.schema.string.optional(),
  TURNSTILE_SECRET_KEY: Env.schema.string.optional(),
  TURNSTILE_HOSTNAMES: Env.schema.string.optional(),
})
