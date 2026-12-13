// Presentación del AI Dock según el sidebar. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { isDockBusy, resolveDockMinimized, type DockActivity } from '../../web/src/components/voice/dockLayout.ts'

const idle: DockActivity = { micOn: false, finishing: false, composerOpen: false, hasLive: false, pending: false, micError: false }

test('sidebar expandido y reposo: minimizado; contraído: completo', () => {
  assert.equal(resolveDockMinimized({ sidebarExpanded: true, preference: 'auto', busy: false }), true)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'auto', busy: false }), false)
})

test('elección explícita del usuario prevalece sobre el sidebar', () => {
  assert.equal(resolveDockMinimized({ sidebarExpanded: true, preference: 'open', busy: false }), false)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'minimized', busy: false }), true)
})

test('nunca se minimiza con actividad (grabando, editor, texto, error…), ni con preferencia minimizada', () => {
  for (const key of Object.keys(idle) as (keyof DockActivity)[]) {
    const busy = isDockBusy({ ...idle, [key]: true })
    assert.equal(busy, true, key)
    for (const preference of ['auto', 'open', 'minimized'] as const) {
      assert.equal(resolveDockMinimized({ sidebarExpanded: true, preference, busy }), false, `${key}/${preference}`)
    }
  }
})

test('reposo no es actividad', () => {
  assert.equal(isDockBusy(idle), false)
})

test('un overlay abierto (menú de perfil) minimiza el dock en reposo SIN tocar la preferencia; con actividad no', () => {
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'open', busy: false, overlayOpen: true }), true)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'auto', busy: false, overlayOpen: true }), true)
  assert.equal(resolveDockMinimized({ sidebarExpanded: true, preference: 'open', busy: false, overlayOpen: false }), false, 'al cerrar vuelve a la preferencia')
  for (const preference of ['auto', 'open', 'minimized'] as const) {
    assert.equal(resolveDockMinimized({ sidebarExpanded: true, preference, busy: true, overlayOpen: true }), false, `grabando/editor: no se minimiza (${preference})`)
  }
})

test('móvil (compact): en reposo es barra minimizada aunque el sidebar no sea visible; «abrir» la expande', () => {
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'auto', busy: false, compact: true }), true)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'open', busy: false, compact: true }), false)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'minimized', busy: false, compact: true }), true)
  // escritorio: el comportamiento anterior no cambia
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'auto', busy: false, compact: false }), false)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'auto', busy: false }), false)
})

test('móvil con actividad (grabando, editor, respuesta…): el asistente nunca queda reducido a la barra', () => {
  for (const key of Object.keys(idle) as (keyof DockActivity)[]) {
    for (const preference of ['auto', 'open', 'minimized'] as const) {
      assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference, busy: isDockBusy({ ...idle, [key]: true }), compact: true }), false, `${key}/${preference}`)
    }
  }
})

test('móvil con otro overlay (menú de perfil): se reduce a la barra solo en reposo', () => {
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'open', busy: false, overlayOpen: true, compact: true }), true)
  assert.equal(resolveDockMinimized({ sidebarExpanded: false, preference: 'open', busy: true, overlayOpen: true, compact: true }), false)
})
