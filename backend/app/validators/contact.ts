import vine from '@vinejs/vine'
import { isPossiblePhoneNumber } from 'libphonenumber-js/min'

const internationalPhone = vine.createRule((value, _options, field) => {
  if (typeof value !== 'string') return
  if (!/^\+[1-9]\d{6,14}$/.test(value) || !isPossiblePhoneNumber(value)) {
    field.report('Indiquez un numéro de téléphone complet avec son indicatif.', 'phone', field)
  }
})

export const contactValidator = vine.create({
  requestId: vine.string().uuid(),
  name: vine.string().trim().minLength(2).maxLength(100),
  email: vine.string().trim().email().maxLength(254).optional(),
  phone: vine.string().trim().maxLength(16).use(internationalPhone()).optional(),
  instagram: vine.string().trim().maxLength(254).optional(),
  topic: vine.enum(['tattoo', 'permanent', 'formation', 'other']),
  message: vine.string().trim().minLength(10).maxLength(5000),
})
