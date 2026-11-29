import router from '@adonisjs/core/services/router'
const ContactController = () => import('#controllers/contact_controller')
router.get('/api/health', () => ({ status: 'ok' }))
router.get('/api/contact/config', [ContactController, 'config'])
router.post('/api/contact', [ContactController, 'store'])
