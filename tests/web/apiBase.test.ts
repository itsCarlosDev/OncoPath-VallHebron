// Dirección del backend en navegador y en la app nativa (Capacitor). node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendConfigError, buildApiUrl, buildWsUrl, isLoopbackHost, isNativeApp, resolveBackend, unreachableMessage } from '../../web/src/lib/apiBase.ts'

const page = { protocol: 'http:', host: 'localhost:5173' }

test('navegador: rutas relativas y VITE_API_BASE_URL ignorada (comportamiento actual)', () => {
  const config = resolveBackend(false, 'https://api.example.org')
  assert.deepEqual(config, { kind: 'relative' })
  assert.equal(buildApiUrl(config, '/api/summary'), '/api/summary')
  assert.equal(buildWsUrl(config, '/api/stt/ws', page), 'ws://localhost:5173/api/stt/ws')
  assert.equal(buildWsUrl(config, '/api/stt/ws', { protocol: 'https:', host: 'app.example.org' }), 'wss://app.example.org/api/stt/ws')
})

test('nativo: exige una URL https explícita y no inventa ninguna por defecto', () => {
  for (const raw of [undefined, '', '   ']) {
    const config = resolveBackend(true, raw)
    assert.equal(config.kind, 'missing')
    assert.throws(() => buildApiUrl(config, '/api/summary'), BackendConfigError)
    assert.throws(() => buildWsUrl(config, '/api/stt/ws', page), BackendConfigError)
  }
})

test('nativo: rechaza http, credenciales, parámetros, fragmentos y basura; no acepta 127.0.0.1 por esquema', () => {
  for (const raw of ['http://api.example.org', 'ftp://x', 'api.example.org', 'https://user:pw@api.example.org', 'https://api.example.org/?k=1', 'https://api.example.org/#x', 'http://127.0.0.1:8000']) {
    assert.equal(resolveBackend(true, raw).kind, 'invalid', raw)
  }
})

test('nativo: URL https válida, con o sin prefijo de ruta, para HTTP y WebSocket', () => {
  const plain = resolveBackend(true, ' https://api.example.org/ ')
  assert.deepEqual(plain, { kind: 'absolute', base: 'https://api.example.org' })
  assert.equal(buildApiUrl(plain, '/api/datasets?x=1'), 'https://api.example.org/api/datasets?x=1')
  assert.equal(buildWsUrl(plain, '/api/stt/ws', page), 'wss://api.example.org/api/stt/ws')
  const prefixed = resolveBackend(true, 'https://example.org/crowdflow/')
  assert.deepEqual(prefixed, { kind: 'absolute', base: 'https://example.org/crowdflow' })
  assert.equal(buildApiUrl(prefixed, '/api/summary'), 'https://example.org/crowdflow/api/summary')
})

test('solo se aceptan rutas internas (nada de //host ni URLs absolutas colándose)', () => {
  const config = resolveBackend(true, 'https://api.example.org')
  for (const path of ['//evil.example', 'https://evil.example/api', 'api/summary']) {
    assert.throws(() => buildApiUrl(config, path), /no válida/)
    assert.throws(() => buildWsUrl(config, path, page), /no válida/)
  }
})

test('entorno de pruebas (sin Capacitor): no es nativo y el mensaje de fallo conserva el texto del navegador', () => {
  assert.equal(isNativeApp(), false)
  assert.equal(unreachableMessage(new Error('x'), 'texto del navegador'), 'texto del navegador')
  assert.match(unreachableMessage(new BackendConfigError('sin backend'), 'texto del navegador'), /sin backend/)
})

test('nativo: rechaza destinos de bucle local en cualquier forma (localhost, 127.x, ::1…), también con https', () => {
  for (const host of ['localhost', 'LOCALHOST', 'localhost.', 'api.localhost', '127.0.0.1', '127.1', '127.255.255.254', '2130706433', '0.0.0.0', '[::1]', '[::]', '[::ffff:127.0.0.1]', '[0:0:0:0:0:0:0:1]']) {
    const config = resolveBackend(true, `https://${host}:8443/api-base`)
    assert.equal(config.kind, 'invalid', host)
    assert.match((config as { message: string }).message, /localhost|127\.0\.0\.1|propio móvil/i)
  }
  assert.equal(isLoopbackHost('128.0.0.1'), false)
  assert.equal(isLoopbackHost('notlocalhost.example.org'), false)
  assert.equal(isLoopbackHost('localhost.example.org'), false)
  assert.equal(resolveBackend(true, 'https://api.example.org').kind, 'absolute')
})
