import router from '@adonisjs/core/services/router'
import { maintenanceState } from '#services/site_maintenance'
router.get('/api/site/status', async ({ response }) => {
  response.header('Cache-Control', 'no-store')
  try {
    const state = await maintenanceState()
    return { maintenance: state.enabled }
  } catch {
    return response.serviceUnavailable({ message: 'État du site indisponible.' })
  }
})
const ContactController = () => import('#controllers/contact_controller')
router.get('/api/health', () => ({ status: 'ok' }))
const AnalyticsController = () => import('#controllers/analytics_controller')
router.get('/api/analytics/config', () => ({}))
router.post('/api/analytics/forget', () => ({}))
router.post('/api/analytics/events', [AnalyticsController, 'store'])
router.get('/api/contact/config', [ContactController, 'config'])
router.post('/api/contact', [ContactController, 'store'])

const AdminSystemController = () => import('#controllers/admin_system_controller')
const AdminMaintenanceController = () => import('#controllers/admin_maintenance_controller')
router.get('/api/admin/maintenance', [AdminMaintenanceController, 'show'])
router.put('/api/admin/maintenance', [AdminMaintenanceController, 'update'])
router.get('/api/admin/system/load', [AdminSystemController, 'load'])
router.get('/api/admin/system/disk', [AdminSystemController, 'disk'])

const AdminSessionController = () => import('#controllers/admin_session_controller')
router.get('/api/admin/session', [AdminSessionController, 'show'])
router.post('/api/admin/login', [AdminSessionController, 'login'])
router.post('/api/admin/logout', [AdminSessionController, 'logout'])
const AdminPasswordController = () => import('#controllers/admin_password_controller')
router.post('/api/admin/forgot-password', [AdminPasswordController, 'forgot'])
router.post('/api/admin/reset-password', [AdminPasswordController, 'reset'])
router.get('/api/admin/dashboard', [AdminSessionController, 'dashboard'])
router.get('/api/admin/statistics', [AdminSessionController, 'statistics'])
router.get('/api/admin/statistics/year', [AdminSessionController, 'annualStatistics'])

const AdminRequestsController = () => import('#controllers/admin_requests_controller')
router.get('/api/admin/requests', [AdminRequestsController, 'index'])
router.get('/api/admin/requests/unread-count', [AdminRequestsController, 'unreadCount'])
router.get('/api/admin/requests/:id', [AdminRequestsController, 'show'])
router.post('/api/admin/requests/:id/read', [AdminRequestsController, 'markRead'])
router.post('/api/admin/requests/:id/archive', [AdminRequestsController, 'archive'])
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
router.put('/api/admin/gallery/home', [GalleryController, 'home'])
router.patch('/api/admin/gallery/:id', [GalleryController, 'update'])
router.delete('/api/admin/gallery/:id', [GalleryController, 'destroy'])

const StudioController = () => import('#controllers/admin_studio_controller')
router.get('/api/studio/videos', [StudioController, 'catalogue'])
router.get('/api/studio/media/:filename', [StudioController, 'media'])
router.get('/api/admin/studio/videos', [StudioController, 'index'])
router.post('/api/admin/studio/videos', [StudioController, 'store'])
router.put('/api/admin/studio/videos/order', [StudioController, 'order'])
router.delete('/api/admin/studio/videos/:id', [StudioController, 'destroy'])

const AdminPushController = () => import('#controllers/admin_push_controller')
router.get('/api/admin/push/config', [AdminPushController, 'config'])
router.post('/api/admin/push/subscribe', [AdminPushController, 'subscribe'])
router.post('/api/admin/push/unsubscribe', [AdminPushController, 'unsubscribe'])
router.post('/api/admin/push/test', [AdminPushController, 'test'])

const HeroController = () => import('#controllers/admin_hero_controller')
router.get('/api/hero', [HeroController, 'catalogue'])
router.get('/api/hero/first', [HeroController, 'first'])
router.get('/api/admin/hero', [HeroController, 'index'])
router.put('/api/admin/hero', [HeroController, 'update'])
