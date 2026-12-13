// Foco tras navegar: lógica pura (routeFocus.ts) y su uso en AppShell. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { focusContext, shouldMoveFocusToMain } from '../../web/src/app/routeFocus.ts'

/** Elemento simulado: `closest` devuelve algo si alguno de sus selectores contiene el fragmento indicado (sin DOM en Node). */
function el(...matches: string[]) {
  return { closest: (selector: string) => (matches.some((m) => selector.includes(m)) ? {} : null) }
}
const mainContaining = (inside: unknown) => ({ contains: (other: unknown) => other === inside })
const BODY = { body: true }

test('focusContext: clasifica dónde está el foco', () => {
  const link = el('nav')
  assert.equal(focusContext(null, BODY, null), 'none')
  assert.equal(focusContext(BODY as never, BODY, null), 'none')
  assert.equal(focusContext(el('[role="dialog"]'), BODY, null), 'dialog')
  assert.equal(focusContext(el('[data-more-sheet]'), BODY, null), 'dialog')
  assert.equal(focusContext(el('textarea'), BODY, null), 'field') // compositor del AI Dock
  assert.equal(focusContext(el('[role="menu"]'), BODY, null), 'field') // menú de perfil
  assert.equal(focusContext(link, BODY, null), 'navigation')
  const inPage = el()
  assert.equal(focusContext(inPage, BODY, mainContaining(inPage)), 'content')
  assert.equal(focusContext(el(), BODY, mainContaining({})), 'other')
})

test('focusContext: un diálogo o un campo dentro de <main> NO se considera contenido', () => {
  const field = el('input')
  assert.equal(focusContext(field, BODY, mainContaining(field)), 'field')
  const dialog = el('[aria-modal="true"]')
  assert.equal(focusContext(dialog, BODY, mainContaining(dialog)), 'dialog')
})

test('shouldMoveFocusToMain: foco al contenido tras navegar con el teclado o desde el contenido que desaparece', () => {
  for (const context of ['none', 'navigation', 'content'] as const) {
    assert.equal(shouldMoveFocusToMain({ initialRender: false, routeChanged: true, context }), true, context)
  }
})

test('shouldMoveFocusToMain: no roba el foco en la carga inicial, sin cambio de ruta ni a diálogos, campos u otros controles', () => {
  assert.equal(shouldMoveFocusToMain({ initialRender: true, routeChanged: true, context: 'none' }), false)
  assert.equal(shouldMoveFocusToMain({ initialRender: false, routeChanged: false, context: 'navigation' }), false) // doble efecto de StrictMode
  for (const context of ['dialog', 'field', 'other'] as const) {
    assert.equal(shouldMoveFocusToMain({ initialRender: false, routeChanged: true, context }), false, context)
  }
})

test('AppShell: el efecto de ruta mueve de verdad el foco a <main> sin saltos de scroll', () => {
  const shell = readFileSync(new URL('../../web/src/app/AppShell.tsx', import.meta.url), 'utf8')
  assert.match(shell, /import \{ focusContext, shouldMoveFocusToMain \} from '\.\/routeFocus'/)
  assert.match(shell, /main\?\.focus\(\{ preventScroll: true \}\)/, 'el <main> debe recibir focus() con preventScroll')
  assert.match(shell, /shouldMoveFocusToMain\(\{ initialRender, routeChanged, context: focusContext\(document\.activeElement, document\.body, main\) \}\)/)
  assert.match(shell, /initialRoute = useRef\(true\)/, 'la carga inicial no mueve el foco')
  assert.match(shell, /<main\s+id="contenido"\s+ref=\{mainRef\}\s+tabIndex=\{-1\}/, '<main> sigue siendo enfocable por programa')
  assert.match(shell, /document\.title = /, 'el título sigue actualizándose')
  assert.match(shell, /main\?\.scrollTo\(\{ top: 0 \}\)/, 'el scroll sigue restableciéndose')
})

test('AppShell: el panel «Más» se cierra al cambiar de ruta o de ancho sin setState dentro de un efecto', () => {
  const shell = readFileSync(new URL('../../web/src/app/AppShell.tsx', import.meta.url), 'utf8')
  assert.match(shell, /const navKey = `\$\{pathname\}\|\$\{isDesktop\}`/)
  assert.match(shell, /if \(lastNavKey !== navKey\) \{\s+setLastNavKey\(navKey\)\s+setMoreOpen\(false\)\s+\}/)
  assert.doesNotMatch(shell, /useEffect\(\(\) => \{\s+setMoreOpen\(false\)/, 'no debe volver el setState síncrono en un efecto')
})
