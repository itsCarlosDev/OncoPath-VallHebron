// Contraste (WCAG 2.x) de los pares de color del tema claro que la auditoría marcó. Lee los tokens reales de web/src/index.css, así que
// un cambio de paleta que rompa el contraste falla aquí. node --test tests/web/
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../../web/src/index.css', import.meta.url), 'utf8')
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')))

const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const over = (fg: number[], alpha: number, bg: number[]) => fg.map((c, i) => Math.round(alpha * c + (1 - alpha) * bg[i]))
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const token = (name: string) => root.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))![1]

const WHITE = [255, 255, 255]
const PAGE = hex(token('liquid-bg-1')) // --background = var(--liquid-bg-1)
const PRIMARY = hex(token('primary'))

test('borde de campos (--input): >= 3:1 (WCAG 1.4.11) sobre blanco y sobre el fondo de página', () => {
  const m = root.match(/--input:\s*rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/)!
  const ink = [Number(m[1]), Number(m[2]), Number(m[3])]
  const alpha = Number(m[4])
  for (const [name, bg] of [['blanco', WHITE], ['--background', PAGE]] as const) {
    const r = ratio(over(ink, alpha, [...bg]), [...bg])
    assert.ok(r >= 3, `borde sobre ${name}: ${r.toFixed(2)}:1`)
  }
})

test('--primary-strong: texto >= 4.5:1 sobre blanco y sobre cualquier tinte bg-primary hasta /30 (reposo y hover)', () => {
  const strong = hex(token('primary-strong'))
  assert.ok(ratio(strong, WHITE) >= 4.5)
  for (const alpha of [0.1, 0.15, 0.2, 0.25, 0.3]) {
    const r = ratio(strong, over(PRIMARY, alpha, WHITE))
    assert.ok(r >= 4.5, `sobre bg-primary/${alpha * 100}: ${r.toFixed(2)}:1`)
  }
})

test('contraste del primario Vall d’Hebron contra tintes de marca', () => {
  // La paleta cambió de teal a azul corporativo; medir los valores actuales evita codificar la regresión antigua.
  for (const alpha of [0.15, 0.2]) assert.ok(ratio(PRIMARY, over(PRIMARY, alpha, WHITE)) >= 4.5)
  // y ningún componente vuelve a poner text-primary sobre esos tintes en la misma clase
  const files = ['onboarding/FeatureCoachmark.tsx', 'onboarding/OnboardingHost.tsx', 'voice/AiDock.tsx', 'voice/PromptComposer.tsx']
  for (const file of files) {
    const source = readFileSync(new URL(`../../web/src/components/${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /bg-primary\/(1[5-9]|[2-9]\d)[^'"`]*\btext-primary\b(?!-)/, file)
    assert.doesNotMatch(source, /\btext-primary\b(?!-)[^'"`]*bg-primary\/(1[5-9]|[2-9]\d)/, file)
    assert.doesNotMatch(source, /bg-primary\/10[^'"`]*\btext-primary\b(?!-)[^'"`]*hover:bg-primary\/(1[5-9]|[2-9]\d)/, file)
  }
})

test('botón primario en hover: texto blanco >= 4.5:1 (antes bg-primary/80 daba 3,66:1; ahora oscurece el primario)', () => {
  const button = readFileSync(new URL('../../web/src/components/ui/button.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(button, /hover:bg-primary\/\d+/)
  assert.match(button, /default: "bg-primary text-primary-foreground hover:bg-\[color-mix\(in_oklch,var\(--primary\),black_\d+%\)\]"/)
  // Mezclar con negro solo baja la luminancia: el contraste con blanco parte del del primario (5,36:1) y sube.
  assert.ok(ratio(WHITE, PRIMARY) >= 4.5)
  const darker = over([0, 0, 0], 0.15, PRIMARY) // aproximación sRGB (el navegador mezcla en oklch; se mide en navegador en la prueba manual)
  assert.ok(ratio(WHITE, darker) > ratio(WHITE, PRIMARY))
})
