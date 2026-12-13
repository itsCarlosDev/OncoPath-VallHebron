import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

// Los recursos institucionales no se distribuyen (docs/ASSETS.md): sin ellos estas pruebas se omiten, no pasan en falso.
const skip = existsSync(new URL('../../web/src/brand/brandMarks.local.tsx', import.meta.url)) ? false : 'recursos de marca no importados'

test('branding assets are local SVGs and favicon reuses the official symbol', { skip }, () => {
  for (const path of ['web/public/branding/vall-hebron-symbol.svg', 'web/public/branding/vall-hebron-logo.svg', 'web/public/favicon.svg']) {
    assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path)
    assert.match(read(path), /<svg\b/)
  }
  assert.equal(read('web/public/favicon.svg'), read('web/public/branding/vall-hebron-symbol.svg'))
  assert.match(read('web/public/branding/README.md'), /official Vall d'Hebron website/i)
  assert.match(read('web/public/branding/README.md'), /brandbook-vall-hebron/i)
})

test('corporate brand tokens and CSS intro sequence', () => {
  const css = read('web/src/index.css')
  assert.match(css, /--primary:\s*#004eb3/i)
  assert.match(css, /--primary-strong:\s*#003b83/i)
  assert.match(css, /animation:\s*brand-intro-clock 1\.3s/)
  for (const name of ['text', 'symbol', 'backdrop']) assert.match(css, new RegExp(`@keyframes brand-intro-${name}\\b`))
  assert.match(css, /translateX\(32\.96%\) scale\(1\.3\)/)
  const intro = css.slice(css.indexOf('.brand-intro {'), css.indexOf('/* Áreas seguras'))
  assert.doesNotMatch(intro, /rotate|skew|scale[XY]/)
  assert.match(intro, /prefers-reduced-motion:\s*reduce[\s\S]*brand-intro-reduced 120ms/)
})

test('intro inlines the official logo geometry untouched and reports boot once', { skip }, () => {
  const app = read('web/src/App.tsx')
  const marks = read('web/src/brand/brandMarks.local.tsx')
  const squash = (value: string) => value.replace(/\s+/g, ' ').trim()
  const geometry = [...read('web/public/branding/vall-hebron-logo.svg').matchAll(/\s(?:d|points)="([^"]+)"/g)].map((m) => squash(m[1]!))
  assert.ok(geometry.length > 10)
  for (const shape of geometry) assert.ok(squash(marks).includes(`="${shape}"`), shape.slice(0, 40))
  assert.equal(marks.match(/viewBox="0 0 194 52"/g)?.length, 2)
  assert.match(app, /vh-brand-intro-done/)
  assert.match(app, /onAnimationEnd=\{/)
  assert.match(app, /bootGate\.markDone\(\)/)
  assert.doesNotMatch(app, /\.gif/)
})

test('sidebar renders single brand mark per state, symbol-only collapsed expand control, and neutral fallback', () => {
  const shell = read('web/src/app/AppShell.tsx')
  assert.match(shell, /aria-expanded=\{false\}/)
  assert.match(shell, /aria-expanded=\{true\}/)
  assert.match(shell, /Expandir menú, Vall d'Hebron/)
  assert.match(shell, /expandButtonRef\.current\?\.focus\(\)/)
  assert.match(shell, /collapseButtonRef\.current\?\.focus\(\)/)
  assert.match(shell, /collapsed \? \([\s\S]*SYMBOL_SRC[\s\S]*\) : \([\s\S]*LOGO_SRC/)
  assert.doesNotMatch(shell, /PanelLeftOpen/)
  assert.match(shell, /duration-\[240ms\]/)
  assert.match(shell, /data-brand-fallback/)
  assert.doesNotMatch(shell, /brand-fallback.*>VH</)
})

test('header and mobile sheet integrate institutional branding without breaking existing navigation', () => {
  const header = read('web/src/app/AppHeader.tsx')
  assert.match(header, /vall-hebron-symbol\.svg/)
  assert.match(header, /data-brand-anchor/)
  assert.match(header, /Ver tutorial de Crowdflow/)
  const sheet = read('web/src/app/MobileMoreSheet.tsx')
  assert.match(sheet, /vall-hebron-logo\.svg/)
  assert.match(sheet, /data-more-sheet/)
})
