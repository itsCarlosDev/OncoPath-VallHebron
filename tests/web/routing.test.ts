// Router mínimo y entrada escalonada. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { isInternalHref, matchRoute, normalizePath, shouldHandleClick } from '../../web/src/app/routing.ts'
import { STAGGER_LIMIT, staggerIndex, staggerTotalMs } from '../../web/src/lib/stagger.ts'

const routes = [{ path: '/' }, { path: '/datos' }, { path: '/mapa/' }]

test('normalizePath: barra final, query, hash y vacío', () => {
  assert.equal(normalizePath('/datos/'), '/datos')
  assert.equal(normalizePath('/datos?x=1#a'), '/datos')
  assert.equal(normalizePath(''), '/')
  assert.equal(normalizePath('///'), '/')
  assert.equal(normalizePath('datos'), '/datos')
})

test('matchRoute: encuentra, tolera barra final y devuelve undefined si no existe (404)', () => {
  assert.equal(matchRoute(routes, '/datos/')?.path, '/datos')
  assert.equal(matchRoute(routes, '/mapa')?.path, '/mapa/')
  assert.equal(matchRoute(routes, '/'), routes[0])
  assert.equal(matchRoute(routes, '/nada'), undefined)
  assert.equal(matchRoute(routes, '/Datos'), undefined)
})

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }

test('shouldHandleClick: solo clic simple interno', () => {
  assert.equal(shouldHandleClick(click, undefined), true)
  assert.equal(shouldHandleClick(click, '_self'), true)
  assert.equal(shouldHandleClick(click, '_blank'), false)
  assert.equal(shouldHandleClick({ ...click, ctrlKey: true }, undefined), false)
  assert.equal(shouldHandleClick({ ...click, metaKey: true }, undefined), false)
  assert.equal(shouldHandleClick({ ...click, button: 1 }, undefined), false)
  assert.equal(shouldHandleClick({ ...click, defaultPrevented: true }, undefined), false)
})

test('isInternalHref rechaza URLs externas y protocol-relative', () => {
  assert.equal(isInternalHref('/datos'), true)
  assert.equal(isInternalHref('https://x.com'), false)
  assert.equal(isInternalHref('//x.com'), false)
})

test('staggerIndex: escalona hasta el límite y luego no anima', () => {
  assert.equal(staggerIndex(0), 0)
  assert.equal(staggerIndex(STAGGER_LIMIT - 1), STAGGER_LIMIT - 1)
  assert.equal(staggerIndex(STAGGER_LIMIT), undefined)
  assert.equal(staggerIndex(500), undefined)
  assert.equal(staggerIndex(-1), undefined)
})

test('staggerTotalMs: tope acotado y 0 sin filas', () => {
  assert.equal(staggerTotalMs(0), 0)
  assert.equal(staggerTotalMs(1), 240)
  assert.equal(staggerTotalMs(4), 3 * 65 + 240)
  assert.equal(staggerTotalMs(10_000), staggerTotalMs(STAGGER_LIMIT))
})
