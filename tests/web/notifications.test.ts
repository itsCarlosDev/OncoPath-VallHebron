// Avisos persistentes y toasts. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_NOTIFICATIONS, MAX_TOASTS, badgeText, bellLabel, notificationsReducer, toNotification, toastsReducer, unreadCount } from '../../web/src/components/notifications/notifications.ts'
import type { AppNotification, Toast } from '../../web/src/components/notifications/notifications.ts'
import { DEMO_VIEWS, DEMO_VIEW_ORDER, routesForView } from '../../web/src/app/demoView.ts'

const n = (id: string, read = false): AppNotification => ({ id, title: id, severity: 'info', read })

test('empieza vacío: contador 0, sin badge, etiqueta honesta', () => {
  assert.equal(unreadCount([]), 0)
  assert.equal(badgeText(0), '')
  assert.equal(bellLabel(0), 'Notificaciones, sin avisos nuevos')
})

test('publicar añade al principio y no lee; mismo id actualiza (vuelve a no leído) sin duplicar', () => {
  let s = notificationsReducer([], { type: 'publish', notification: n('a') })
  s = notificationsReducer(s, { type: 'publish', notification: n('b') })
  assert.deepEqual(s.map((x) => x.id), ['b', 'a'])
  s = notificationsReducer(s, { type: 'markRead', id: 'a' })
  assert.equal(unreadCount(s), 1)
  s = notificationsReducer(s, { type: 'publish', notification: { ...n('a'), title: 'nuevo' } })
  assert.deepEqual(s.map((x) => x.id), ['a', 'b'])
  assert.equal(s[0].title, 'nuevo')
  assert.equal(unreadCount(s), 2)
})

test('marcar leído, marcar todos, descartar y limpiar; ids inexistentes no cambian el estado', () => {
  const base = [n('a'), n('b'), n('c', true)]
  assert.equal(notificationsReducer(base, { type: 'markRead', id: 'zzz' }), base)
  assert.equal(notificationsReducer(base, { type: 'dismiss', id: 'zzz' }), base)
  assert.equal(notificationsReducer([n('a', true)], { type: 'markAllRead' }).length, 1)
  assert.equal(unreadCount(notificationsReducer(base, { type: 'markAllRead' })), 0)
  assert.deepEqual(notificationsReducer(base, { type: 'dismiss', id: 'b' }).map((x) => x.id), ['a', 'c'])
  assert.deepEqual(notificationsReducer(base, { type: 'clear' }), [])
})

test('límite de avisos conservados (los más recientes)', () => {
  let s: readonly AppNotification[] = []
  for (let i = 0; i < MAX_NOTIFICATIONS + 5; i++) s = notificationsReducer(s, { type: 'publish', notification: n(`n${i}`) })
  assert.equal(s.length, MAX_NOTIFICATIONS)
  assert.equal(s[0].id, `n${MAX_NOTIFICATIONS + 4}`)
})

test('contador de la campana: sin badge con 0, número exacto, 99+ y etiqueta con plural', () => {
  assert.equal(badgeText(1), '1')
  assert.equal(badgeText(99), '99')
  assert.equal(badgeText(100), '99+')
  assert.equal(bellLabel(1), 'Notificaciones, 1 aviso sin leer')
  assert.equal(bellLabel(3), 'Notificaciones, 3 avisos sin leer')
})

test('toNotification: valores por defecto; no inventa fecha', () => {
  const x = toNotification({ title: 'Hola' }, 'id-1')
  assert.deepEqual(x, { id: 'id-1', title: 'Hola', message: undefined, severity: 'info', createdAt: undefined, read: false })
  assert.equal(toNotification({ id: 'mio', title: 't' }, 'otro').id, 'mio')
})

test('toasts: canal aparte, acotado y se pueden retirar', () => {
  const t = (id: string): Toast => ({ id, title: id, severity: 'info', durationMs: 1000 })
  let s: readonly Toast[] = []
  for (let i = 0; i < MAX_TOASTS + 2; i++) s = toastsReducer(s, { type: 'add', toast: t(`t${i}`) })
  assert.equal(s.length, MAX_TOASTS)
  assert.equal(toastsReducer(s, { type: 'remove', id: 'nope' }), s)
  assert.equal(toastsReducer(s, { type: 'remove', id: s[0].id }).length, MAX_TOASTS - 1)
})

test('vistas demo: etiquetas y orden definidos; son solo presentación', () => {
  assert.deepEqual([...DEMO_VIEW_ORDER], ['admin', 'client', 'developer'])
  assert.equal(DEMO_VIEWS.admin.menuLabel, 'Vista jefe de servicio')
  assert.equal(DEMO_VIEWS.client.menuLabel, 'Vista médico')
  assert.equal(DEMO_VIEWS.developer.menuLabel, 'Vista desarrollador')
})

test('solo la vista desarrollador muestra apartados DEV', () => {
  const routes = [
    { id: 'dashboard' },
    { id: 'showcase', devOnly: true },
    { id: 'world-builder', devOnly: true },
  ]
  assert.deepEqual(routesForView(routes, 'admin').map((route) => route.id), [])
  assert.deepEqual(routesForView(routes, 'client').map((route) => route.id), [])
  assert.deepEqual(routesForView(routes, 'developer').map((route) => route.id), [
    'dashboard',
    'showcase',
    'world-builder',
  ])
})
