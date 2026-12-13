// Nody (T-033): modelo puro de la mascota. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NODY_STATES,
  POSES,
  POSE_KEYS,
  blinkAmount,
  eyePath,
  lookFromPointer,
  mouthPath,
  newBlinkClock,
  smoothDamp,
  springStep,
  targetPose,
} from '../../web/src/components/nody/nodyModel.ts'

test('hay una pose completa y finita por cada estado', () => {
  for (const s of NODY_STATES) {
    assert.deepEqual(Object.keys(POSES[s]).sort(), [...POSE_KEYS].sort(), s)
    for (const k of POSE_KEYS) assert.ok(Number.isFinite(POSES[s][k]), `${s}.${k}`)
  }
})

test('solo la escucha usa ondas, solo el pensamiento órbita, solo el error muestra el signo y el tinte', () => {
  for (const s of NODY_STATES) {
    assert.equal(POSES[s].waves > 0, s === 'listening')
    assert.equal(POSES[s].orbit > 0, s === 'thinking')
    assert.equal(POSES[s].bang > 0 && POSES[s].accent > 0, s === 'error')
    assert.equal(POSES[s].spark > 0, s === 'joy')
  }
})

test('movimiento reducido: sin flotación; el resto de la pose se conserva', () => {
  for (const s of NODY_STATES) {
    const r = targetPose(s, true)
    assert.equal(r.bob, 0)
    assert.equal(r.et, POSES[s].et)
    assert.equal(targetPose(s, false).bob, POSES[s].bob)
  }
})

test('smoothDamp converge sin rebote y es estable con cualquier dt (también tras una pestaña oculta)', () => {
  for (const dt of [1 / 240, 1 / 60, 1 / 20, 0.05, 1, 30]) {
    let x = 0
    let v = 0
    let peak = 0
    for (let i = 0; i < Math.ceil(3 / Math.min(dt, 0.05)); i++) {
      ;[x, v] = smoothDamp(x, 10, v, 0.15, Math.min(dt, 0.05))
      peak = Math.max(peak, x)
    }
    assert.ok(Math.abs(x - 10) < 1e-3 && peak <= 10 + 1e-9, `dt=${dt}`)
    assert.ok(Number.isFinite(smoothDamp(0, 10, 0, 0.15, dt)[0]))
  }
})

test('smoothDamp es independiente de la tasa de fotogramas (mismo tiempo, mismo resultado)', () => {
  const run = (dt: number) => {
    let x = 0
    let v = 0
    for (let t = 0; t < 0.3 - 1e-9; t += dt) [x, v] = smoothDamp(x, 10, v, 0.15, dt)
    return x
  }
  assert.ok(Math.abs(run(1 / 30) - run(1 / 144)) < 0.15) // 30 fps frente a 144 fps
})

test('interrumpible: un cambio de objetivo a mitad conserva la velocidad (sin salto de posición)', () => {
  let x = 0
  let v = 0
  for (let i = 0; i < 6; i++) [x, v] = smoothDamp(x, 10, v, 0.15, 1 / 60)
  const before = x
  const [after] = smoothDamp(x, -10, v, 0.15, 1 / 240)
  assert.ok(Math.abs(after - before) < 0.4, 'sin salto')
  assert.ok(v > 0, 'la velocidad previa se arrastra')
})

test('springStep: rebota (subamortiguado), se asienta y es estable con dt grande', () => {
  let x = 0
  let v = 5
  let min = 0
  let max = 0
  for (let i = 0; i < 240; i++) {
    ;[x, v] = springStep(x, v, 0, 170, 11, 1 / 60)
    min = Math.min(min, x)
    max = Math.max(max, x)
  }
  assert.ok(max > 0.1 && min < -0.01, 'oscila a ambos lados')
  assert.ok(Math.abs(x) < 1e-3 && Math.abs(v) < 1e-2, 'se asienta')
  assert.ok(Number.isFinite(springStep(0, 5, 0, 170, 11, 5)[0]))
})

test('parpadeo: intervalos irregulares, cierra y abre, nunca se queda cerrado', () => {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const clock = newBlinkClock(0, rnd)
  const starts: number[] = []
  let closedFor = 0
  let wasOpen = true
  for (let t = 0; t < 60; t += 1 / 60) {
    const b = blinkAmount(clock, t, rnd)
    assert.ok(b >= 0 && b <= 1)
    if (b > 0.99) closedFor += 1 / 60
    if (b > 0 && wasOpen) starts.push(t)
    wasOpen = b === 0
  }
  assert.ok(starts.length >= 8 && starts.length <= 30, `parpadeos en 60 s: ${starts.length}`)
  assert.ok(closedFor < 3, 'cerrado menos de 3 s en total')
  assert.equal(blinkAmount(clock, 1000, rnd) >= 0, true)
})

test('ojos: curva cerrada válida, parpadeo aplana la forma y los extremos no producen NaN', () => {
  const open = eyePath(80, 120, 8, -10, 10)
  assert.match(open, /^M[\d.\-]+ [\d.\-]+(C[\d.\- ]+){4}Z$/)
  const closed = eyePath(80, 120, 8, -10, 10, 1)
  assert.ok(!/NaN|Infinity/.test(closed) && closed !== open)
  assert.ok(closed.includes('120C') || closed.includes('120 '))
  for (const s of NODY_STATES) assert.ok(!/NaN/.test(eyePath(60, 124, POSES[s].ew * 1.5, POSES[s].et * 1.5, POSES[s].eb * 1.5)))
  assert.ok(!/NaN/.test(eyePath(60, 124, 0, 0, 0, 5))) // ancho 0 y parpadeo fuera de rango
})

test('boca: cerrada es una línea abierta; con apertura es una forma cerrada', () => {
  assert.ok(!mouthPath(100, 148, 0.5, 0).endsWith('Z'))
  assert.ok(mouthPath(100, 148, 1, 0.7).endsWith('Z'))
  assert.ok(!/NaN/.test(mouthPath(100, 148, -1, 0)))
})

test('mirada: centrada en reposo, acotada a ±1 y simétrica', () => {
  const rect = { left: 100, top: 100, width: 64, height: 64 }
  const centre = lookFromPointer(132, 132, rect)
  assert.ok(Math.abs(centre.x) < 1e-9 && Math.abs(centre.y) < 1e-9)
  const far = lookFromPointer(1e6, -1e6, rect)
  assert.ok(far.x <= 1 && far.x > 0.99 && far.y >= -1 && far.y < -0.99)
  const a = lookFromPointer(300, 132, rect)
  const b = lookFromPointer(-36, 132, rect)
  assert.ok(Math.abs(a.x + b.x) < 1e-9)
})
