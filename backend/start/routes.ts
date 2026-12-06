import router from '@adonisjs/core/services/router'
const ContactController = () => import('#controllers/contact_controller')
router.get('/api/health', () => ({ status: 'ok' }))
const AnalyticsController = () => import('#controllers/analytics_controller')
router.get('/api/analytics/config', () => ({}))
router.post('/api/analytics/forget', () => ({}))
router.post('/api/analytics/events', [AnalyticsController, 'store'])
router.get('/api/contact/config', [ContactController, 'config'])
router.post('/api/contact', [ContactController, 'store'])

const AdminSessionController = () => import('#controllers/admin_session_controller')
router.get('/api/admin/session', [AdminSessionController, 'show'])
router.post('/api/admin/login', [AdminSessionController, 'login'])
router.post('/api/admin/logout', [AdminSessionController, 'logout'])
const AdminPasswordController = () => import('#controllers/admin_password_controller')
router.post('/api/admin/forgot-password', [AdminPasswordController, 'forgot'])
router.post('/api/admin/reset-password', [AdminPasswordController, 'reset'])
router.get('/api/admin/dashboard', [AdminSessionController, 'dashboard'])
router.get('/api/admin/statistics', [AdminSessionController, 'statistics'])

const AdminRequestsController = () => import('#controllers/admin_requests_controller')
router.get('/api/admin/requests', [AdminRequestsController, 'index'])
router.get('/api/admin/requests/unread-count', [AdminRequestsController, 'unreadCount'])
router.get('/api/admin/requests/:id', [AdminRequestsController, 'show'])
router.post('/api/admin/requests/:id/read', [AdminRequestsController, 'markRead'])
router.get('/api/admin/requests/:id/attachments/:attachment', [
  AdminRequestsController,
  'attachment',
])
router.delete('/api/admin/requests/:id', [AdminRequestsController, 'destroy'])

const GalleryController = () => import('#controllers/admin_gallery_controller')
router.get('/api/gallery', [GalleryController, 'catalogue'])
router.get('/api/gallery/images/:filename', [GalleryController, 'image'])
router.get('/api/admin/gallery', [GalleryController, 'index'])
router.post('/api/admin/gallery', [GalleryController, 'store'])
router.patch('/api/admin/gallery/:id', [GalleryController, 'update'])
router.delete('/api/admin/gallery/:id', [GalleryController, 'destroy'])
