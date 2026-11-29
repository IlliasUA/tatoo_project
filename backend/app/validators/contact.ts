import vine from '@vinejs/vine'
export const contactValidator = vine.create({
  requestId: vine.string().uuid(),
  name: vine.string().trim().minLength(2).maxLength(100),
  email: vine.string().trim().email().maxLength(254),
  phone: vine.string().trim().maxLength(30).optional(),
  topic: vine.enum(['tattoo', 'permanent', 'formation', 'other']),
  message: vine.string().trim().minLength(10).maxLength(5000),
})
