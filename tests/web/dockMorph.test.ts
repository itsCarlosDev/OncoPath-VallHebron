// Transición panel ⇄ orbe del AI Dock. node --test tests/web/
import assert from 'node:assert/strict'
import test from 'node:test'
import { COLLAPSE_MS, EXPAND_MS, computeMorph, easeInOutCubic, morphFrames } from '../../web/src/components/voice/dockMorph.ts'

const panel = { left: 300, top: 800, width: 800, height: 70 }
const slot = { left: 312, top: 812, width: 44, height: 44 } // hueco del orbe dentro del panel
const target = { left: 1368, top: 828, width: 56, height: 56 } // botón del orbe en la esquina
const m = computeMorph(panel, slot, target)

const parse = (s: string) => {
  const [, tx, ty, sx, sy] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+), ([-\d.]+)\)/.exec(s)!.map(Number) as unknown as number[]
  return { tx, ty, sx, sy }
}

test('el panel acaba con el tamaño del botón y el centro del hueco del orbe cae en el centro del botón', () => {
  assert.equal(m.sx, 56 / 800)
  assert.equal(m.sy, 56 / 70)
  const end = parse(morphFrames(m)[16].panel)
  const cx = panel.left + end.tx + end.sx * (slot.left + slot.width / 2 - panel.left)
  const cy = panel.top + end.ty + end.sy * (slot.top + slot.height / 2 - panel.top)
  assert.ok(Math.abs(cx - (target.left + 28)) < 0.05, String(cx))
  assert.ok(Math.abs(cy - (target.top + 28)) < 0.05, String(cy))
})

test('el orbe conserva su tamaño en CADA fotograma (escala inversa recíproca) y viaja en línea recta', () => {
  const frames = morphFrames(m)
  const pts: [number, number][] = []
  for (const f of frames) {
    const p = parse(f.panel)
    assert.ok(Math.abs(p.sx * f.counterX - 1) < 2e-3 && Math.abs(p.sy * f.counterY - 1) < 2e-3)
    pts.push([panel.left + p.tx + p.sx * (slot.left + 22 - panel.left), panel.top + p.ty + p.sy * (slot.top + 22 - panel.top)])
  }
  // colinealidad: el trayecto del centro del orbe es un segmento (no hay saltos laterales)
  const [a, b] = [pts[0], pts[16]]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  for (const [x, y] of pts) assert.ok(Math.abs((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / len < 0.1, 'se aparta de la recta más de 0,1 px')
})

test('primer fotograma = estado expandido; último = orbe; fundidos monótonos y escalonados', () => {
  const f = morphFrames(m)
  assert.equal(f[0].panel, 'translate(0.00px, 0.00px) scale(1.00000, 1.00000)')
  assert.deepEqual([f[0].bg, f[0].content, f[0].button], [1, 1, 0])
  assert.deepEqual([f[16].bg, f[16].content, f[16].button], [0, 0, 1])
  for (let i = 1; i < f.length; i++) {
    assert.ok(f[i].bg <= f[i - 1].bg && f[i].content <= f[i - 1].content && f[i].button >= f[i - 1].button)
  }
  const at = (k: number) => f[k]
  assert.ok(at(6).content < at(6).bg, 'el contenido se va antes que el fondo')
  assert.ok(at(5).button < 0.1, 'el botón del orbe no aparece hasta el final')
})

test('la expansión es la contracción en orden inverso (misma geometría)', () => {
  const c = morphFrames(m)
  const e = morphFrames(m, true)
  assert.equal(e[0].panel, c[16].panel)
  assert.equal(e[16].panel, c[0].panel)
  assert.deepEqual([e[0].button, e[16].button], [1, 0])
})

test('duraciones dentro del rango pedido y easing acotado', () => {
  for (const d of [COLLAPSE_MS, EXPAND_MS]) assert.ok(d >= 250 && d <= 400)
  assert.equal(easeInOutCubic(0), 0)
  assert.equal(easeInOutCubic(1), 1)
  assert.ok(Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-9)
})
