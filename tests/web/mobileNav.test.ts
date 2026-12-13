// Navegación inferior móvil: pestaña activa, rutas secundarias y posición del indicador. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { activeNav, indicatorIndex, primaryNavRoutes, secondaryRoutes } from '../../web/src/app/mobileNav.ts'

const prod = [
  { id: 'dashboard', path: '/' },
  { id: 'data', path: '/datos' },
  { id: 'map', path: '/mapa' },
]
const dev = [
  ...prod,
  { id: 'data-demo', path: '/dev/datos' },
  { id: 'map-styles', path: '/dev/mapas' },
  { id: 'showcase', path: '/showcase' },
]

test('activeNav: rutas principales, secundarias («more») y 404', () => {
  assert.equal(activeNav(dev, '/'), 'dashboard')
  assert.equal(activeNav(dev, '/datos/'), 'data')
  assert.equal(activeNav(dev, '/mapa'), 'map')
  assert.equal(activeNav(dev, '/dev/mapas'), 'more')
  assert.equal(activeNav(dev, '/showcase'), 'more')
  assert.equal(activeNav(dev, '/nada'), null)
  assert.equal(activeNav(prod, '/showcase'), null) // en producción las rutas dev dan 404
})

test('primaryNavRoutes y secondaryRoutes parten el registro sin duplicarlo', () => {
  assert.deepEqual(primaryNavRoutes(dev).map((r) => [r.id, r.label]), [['dashboard', 'Inicio'], ['data', 'Datos'], ['map', 'Mapa']])
  assert.deepEqual(secondaryRoutes(dev).map((r) => r.id), ['data-demo', 'map-styles', 'showcase'])
  assert.deepEqual(secondaryRoutes(prod), []) // sin rutas secundarias no hay nada que listar (el panel conserva ayuda y perfil)
  assert.deepEqual(primaryNavRoutes([{ id: 'map' }]).map((r) => r.id), ['map']) // lo que falte en el build se omite
})

test('indicatorIndex: principal, «Más» abierto o activo, y oculto en 404', () => {
  const ids = ['dashboard', 'data', 'map']
  assert.equal(indicatorIndex('dashboard', false, ids), 0)
  assert.equal(indicatorIndex('map', false, ids), 2)
  assert.equal(indicatorIndex('more', false, ids), 3)
  assert.equal(indicatorIndex('data', true, ids), 3) // con el panel abierto manda «Más»
  assert.equal(indicatorIndex(null, false, ids), null)
})

// Contraste (WCAG AA) de la barra «liquid glass»: texto inactivo slate-700 sobre el vidrio en el PEOR caso (fondo negro o blanco detrás)
// y texto blanco sobre el indicador primario. Lee las variables reales de index.css.
const css = readFileSync(new URL('../../web/src/index.css', import.meta.url), 'utf8')
const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('barra inferior: texto legible sobre el vidrio con cualquier fondo y blanco sobre el indicador', () => {
  const alpha = Number(css.match(/--liquid-nav-alpha:\s*([\d.]+)/)![1])
  assert.ok(alpha >= 0.7 && alpha < 1, `opacidad ${alpha}`)
  const slate700 = [0x33, 0x41, 0x55]
  for (const back of [[0, 0, 0], [255, 255, 255], [244, 247, 251]]) {
    const glass = back.map((c) => Math.round(alpha * 255 + (1 - alpha) * c))
    const r = ratio(slate700, glass)
    assert.ok(r >= 4.5, `slate-700 sobre vidrio con fondo ${back.join(',')}: ${r.toFixed(2)}:1`)
  }
  const primary = css.match(/--primary:\s*#([0-9a-f]{6})/i)![1]
  const rgb = [0, 2, 4].map((i) => parseInt(primary.slice(i, i + 2), 16))
  assert.ok(ratio([255, 255, 255], rgb) >= 4.5, 'texto blanco sobre el primario')
})

test('barra inferior: fallback opaco y respeto de las preferencias del sistema', () => {
  const block = css.slice(css.indexOf('.liquid-glass {'))
  assert.match(block, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/)
  assert.match(block, /@media \(prefers-reduced-transparency: reduce\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.mobile-bottom-nav/)
  assert.match(css, /:root\[data-dock-expanded\] \.mobile-bottom-nav/)
})
