// Política de navegación por vista de demostración, contra los ids reales del registro. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DEMO_VIEW_ORDER, redirectFor, routeHint, routesForView, viewForPath } from '../../web/src/app/demoView.ts'
import { primaryNavRoutes } from '../../web/src/app/mobileNav.ts'

const source = readFileSync(new URL('../../web/src/app/routes.tsx', import.meta.url), 'utf8')
const routes = [...source.matchAll(/\{ id: '([^']+)', path: '([^']+)'.*?\},?$/gm)].map((match) => ({
  id: match[1],
  path: match[2],
  devOnly: match[0].includes('devOnly: true'),
}))
const ids = (view: 'admin' | 'client' | 'developer') => routesForView(routes, view).map((r) => r.id)

test('cada vista ofrece sus páginas, con su inicio primero, y el Dashboard en la de desarrollador', () => {
  assert.deepEqual(ids('client'), ['doctor-patients', 'map', 'map-3d'])
  assert.deepEqual(ids('admin'), ['patients', 'variants', 'cohort-paths', 'oncopath', 'pathway-editor', 'data-admin', 'clinical-anomalies', 'map', 'map-3d'])
  assert.deepEqual(ids('developer').slice(0, 4), ['dashboard', 'data', 'map', 'map-3d'])
})

test('ninguna ruta del registro queda sin vista', () => {
  const reachable = new Set(DEMO_VIEW_ORDER.flatMap(ids))
  assert.deepEqual(routes.filter((r) => !reachable.has(r.id)).map((r) => r.id), [])
})

test('redirige «/» y las páginas de otra vista al inicio; lo inexistente se queda en 404', () => {
  assert.equal(redirectFor(routes, 'client', '/'), '/mis-pacientes')
  assert.equal(redirectFor(routes, 'client', '/pacientes'), '/mis-pacientes')
  assert.equal(redirectFor(routes, 'admin', '/mis-pacientes'), '/pacientes')
  assert.equal(redirectFor(routes, 'developer', '/oncopath'), '/')
  assert.equal(redirectFor(routes, 'developer', '/'), null)
  assert.equal(redirectFor(routes, 'client', '/mapa-3d/'), null)
  assert.equal(redirectFor(routes, 'client', '/nada'), null)
})

test('sin vista recordada, un enlace directo conserva su página', () => {
  assert.equal(viewForPath(routes, '/oncopath'), 'admin')
  assert.equal(viewForPath(routes, '/mis-pacientes'), 'client')
  assert.equal(viewForPath(routes, '/datos'), 'developer')
  assert.equal(viewForPath(routes, '/'), 'admin')
  assert.equal(viewForPath(routes, '/nada'), 'admin')
})

test('la barra móvil ocupa tres huecos con las páginas de cada vista', () => {
  const bar = (view: 'admin' | 'client' | 'developer') => primaryNavRoutes(routesForView(routes, view)).map((r) => r.id)
  assert.deepEqual(bar('client'), ['doctor-patients', 'map', 'map-3d'])
  assert.deepEqual(bar('admin'), ['patients', 'variants', 'map'])
  assert.deepEqual(bar('developer'), ['dashboard', 'data', 'map'])
})

test('la etiqueta antigua «Administrador» no llega a la interfaz', () => {
  assert.equal(routeHint('Administrador: recorrido medio'), 'Recorrido medio')
  assert.equal(routeHint('Resumen real del backend'), 'Resumen real del backend')
})
