// Contraste (WCAG AA) del texto sobre la superficie glass en el PEOR caso: fondo blanco detrás del panel translúcido.
// Lee las variables reales de web/src/index.css, así que un cambio de opacidad que rompa el contraste falla aquí.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../../web/src/index.css', import.meta.url), 'utf8')
const rgb = css.match(/--glass-bg:\s*(\d+)\s+(\d+)\s+(\d+)/)!.slice(1).map(Number)
const alpha = Number(css.match(/--glass-alpha:\s*([\d.]+)/)![1])
const blur = Number(css.match(/--glass-blur:\s*(\d+)px/)![1])

const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const over = (back: number[]) => rgb.map((c, i) => Math.round(alpha * c + (1 - alpha) * back[i]))
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))

// Colores de texto que usan los paneles (index.css y utilidades de Tailwind): principal, atenuado, enlaces de marca y avisos.
const TEXT = { 'texto principal (--popover-foreground)': '#0f172a', 'texto atenuado (--muted-foreground)': '#475569', 'enlace de marca (--primary)': '#0e7490', 'aviso ámbar (--warning)': '#92400e' }

test('el texto de los desplegables cumple WCAG AA (4,5:1) incluso sobre fondo blanco o negro', () => {
  for (const back of [[255, 255, 255], [0, 0, 0], [244, 244, 245]]) {
    const surface = over(back)
    for (const [name, color] of Object.entries(TEXT)) {
      const r = ratio(hex(color), surface)
      assert.ok(r >= 4.5, `${name} sobre fondo ${back.join(',')}: ${r.toFixed(2)}:1`)
    }
  }
})

test('parámetros del glass dentro del rango pedido y con fallback opaco declarado', () => {
  assert.ok(blur >= 12 && blur <= 20, `blur ${blur}px fuera de 12–20`)
  assert.ok(alpha >= 0.7 && alpha < 1, `opacidad ${alpha}`)
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/)
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/)
  // el contenedor no desenfoca ni atenúa su propio contenido
  const rule = css.slice(css.indexOf('.glass-popover {'), css.indexOf('}', css.indexOf('.glass-popover {')))
  assert.doesNotMatch(rule, /(^|[^-])filter:\s*blur|opacity:/)
})
