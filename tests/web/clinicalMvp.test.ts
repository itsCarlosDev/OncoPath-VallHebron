// Integración VH-CLINICAL-MVP: rutas clínicas + Mapa 3D, y escena 3D predeterminada sin depender del localStorage. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createPersistence } from '../../web/src/components/worldbuilder/core/persistence.ts'
import { vallHebron, VALL_HEBRON_SLOT } from '../../web/src/components/worldbuilder/core/presets/vallHebron.ts'
import { validateScene } from '../../web/src/components/worldbuilder/core/sceneSchema.ts'
import { createWorldBuilderRegistry } from '../../web/src/components/worldbuilder/kits/registry.ts'

const routes = readFileSync(new URL('../../web/src/app/routes.tsx', import.meta.url), 'utf8')
const registry = createWorldBuilderRegistry()

test('las cuatro funcionalidades están en la tabla de rutas, sin duplicados ni páginas inexistentes', () => {
  for (const path of ['/pacientes', '/admin/anomalias-clinicas', '/admin/datos', '/mapa-3d', '/recorrido-medio', '/admin/editor-vias', '/variantes']) {
    assert.equal(routes.split(`path: '${path}'`).length - 1, 1, path)
  }
  const ids = [...routes.matchAll(/\{ id: '([^']+)'/g)].map((m) => m[1])
  assert.equal(new Set(ids).size, ids.length, 'ids de ruta duplicados')
  const pages = [...routes.matchAll(/import\('@\/pages\/(\w+)'\)/g)].map((m) => m[1])
  for (const page of pages) {
    const exists = (() => { try { readFileSync(new URL(`../../web/src/pages/${page}.tsx`, import.meta.url)); return true } catch { return false } })()
    assert.ok(exists, `falta la página ${page}`)
  }
})

test('la escena predeterminada del campus es válida por sí sola', () => {
  assert.equal(validateScene(structuredClone(vallHebron), registry).ok, true)
})

test('sin localStorage utilizable, el slot guardado no existe y se cae a la escena predeterminada', () => {
  const throwing = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') }, removeItem: () => { throw new Error('bloqueado') } }
  assert.equal(createPersistence(registry, throwing).load(VALL_HEBRON_SLOT).ok, false)
  assert.equal(createPersistence(registry, undefined).load(VALL_HEBRON_SLOT).ok, false)
  const empty = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  assert.equal(createPersistence(registry, empty).load(VALL_HEBRON_SLOT).ok, false)
})

test('un slot ajeno o corrupto de otro navegador se descarta en vez de sustituir a la escena predeterminada', () => {
  const store = new Map<string, string>([['crowdflow.worldbuilder.' + VALL_HEBRON_SLOT, '{"version":99,"basura":true}']])
  const adapter = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  assert.equal(createPersistence(registry, adapter).load(VALL_HEBRON_SLOT).ok, false)
})
