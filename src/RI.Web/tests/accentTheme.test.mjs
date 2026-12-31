import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT_THEME,
  GRADIENT_ACCENT_PRESETS,
  SOLID_ACCENT_PRESETS,
  applyAccentThemeToRoot,
  computeAccentCssVars,
  isDefaultAccentTheme,
  normalizeHex,
  pickContrastInk,
  readCachedAccentTheme,
  relativeLuminance,
  sanitizeAccentTheme,
  swapAccentGradient,
  writeCachedAccentTheme
} from '../src/utils/accentTheme.ts'

describe('accentTheme pure derivation & contrast engine', () => {
  it('normalizes 3-digit / 6-digit hex and falls back safely on invalid input', () => {
    assert.equal(normalizeHex('#ABC', '#000000'), '#aabbcc')
    assert.equal(normalizeHex(' 3B82F6 ', '#000000'), '#3b82f6')
    assert.equal(normalizeHex('not-a-color', '#d99b43'), '#d99b43')
    assert.equal(normalizeHex(null, '#d99b43'), '#d99b43')
    assert.equal(normalizeHex('#12345', '#d99b43'), '#d99b43')
  })

  it('uses solid sky blue for new profiles and preserves explicitly selected amber', () => {
    const empty = sanitizeAccentTheme(undefined)
    assert.deepEqual(empty, DEFAULT_ACCENT_THEME)
    assert.equal(isDefaultAccentTheme(empty), true)

    const bad = sanitizeAccentTheme({ mode: 'rainbow', primary: 'xyz', secondary: '#12' })
    assert.equal(bad.mode, 'solid')
    assert.equal(bad.primary, DEFAULT_ACCENT_THEME.primary)
    assert.equal(bad.secondary, DEFAULT_ACCENT_THEME.secondary)

    assert.equal(empty.mode,'solid')
    assert.equal(empty.primary,'#3b82f6')
    for (const theme of ['dark','light']) {
      const vars = computeAccentCssVars(DEFAULT_ACCENT_THEME,theme)
      for (const name of ['--accent','--ir-accent-start','--ir-accent-end','--ir-action-fill']) {
        assert.equal(vars[name],'#3b82f6',name)
      }
      const contrast=(relativeLuminance(vars['--ir-action-fill'])+.05)/(relativeLuminance(vars['--ir-action-ink'])+.05)
      assert.ok(contrast>=4.5)
    }
    const amber = sanitizeAccentTheme({mode:'solid',primary:'#d99b43'})
    assert.equal(isDefaultAccentTheme(amber),false)
    const darkDefault = computeAccentCssVars(amber, 'dark')
    assert.equal(darkDefault['--accent'], '#d99b43')
    assert.equal(darkDefault['--ir-accent-start'], '#edb664')
    assert.equal(darkDefault['--ir-accent-end'], '#bf7d28')
    const lightDefault = computeAccentCssVars(amber, 'light')
    assert.equal(lightDefault['--accent'], '#b47b2b')
    assert.equal(lightDefault['--ir-accent-ink'], '#ffffff')
  })

  it('retains highlight/depth endpoints for custom solids and exact endpoints in gradient mode', () => {
    const solid = computeAccentCssVars({ mode: 'solid', primary: '#0ea5a4', secondary: '#34d399' }, 'dark')
    assert.notEqual(solid['--ir-accent-start'], solid['--ir-accent-end'])
    assert.equal(solid['--ir-accent-gradient'], `linear-gradient(135deg, ${solid['--ir-accent-start']}, ${solid['--ir-accent-end']})`)
    assert.equal(solid['--ir-accent-gradient-h'], `linear-gradient(90deg, ${solid['--ir-accent-start']}, ${solid['--ir-accent-end']})`)

    const grad = computeAccentCssVars({ mode: 'gradient', primary: '#38bdf8', secondary: '#34d399' }, 'dark')
    assert.equal(grad['--ir-accent-start'], '#38bdf8')
    assert.equal(grad['--ir-accent-end'], '#34d399')
    assert.equal(grad['--ir-accent-gradient'], 'linear-gradient(135deg, #38bdf8, #34d399)')
    assert.equal(grad['--ir-accent-gradient-h'], 'linear-gradient(90deg, #38bdf8, #34d399)')

    const swapped = swapAccentGradient({ mode: 'gradient', primary: '#38bdf8', secondary: '#34d399' })
    assert.deepEqual(swapped, { mode: 'gradient', primary: '#34d399', secondary: '#38bdf8' })
  })

  it('protects icon/text contrast automatically for ultra-light pastel and deep dark colors', () => {
    assert.ok(relativeLuminance('#fef08a') > 0.75)
    assert.ok(relativeLuminance('#1e3a8a') < 0.08)

    // Light pastel yellow / mint / sakura must switch ink to deep charcoal #1c1917
    assert.equal(pickContrastInk('#fef08a', '#fde68a'), '#1c1917')
    assert.equal(pickContrastInk('#d9f99d', '#bae6fd'), '#1c1917')
    const pastelVars = computeAccentCssVars({ mode: 'solid', primary: '#fef3c7', secondary: '#fce7f3' }, 'light')
    assert.equal(pastelVars['--ir-accent-ink'], '#1c1917')
    assert.equal(pastelVars['--text-on-accent'], '#1c1917')

    // Deep blue / indigo / rose must keep crisp white #ffffff ink
    assert.equal(pickContrastInk('#1d4ed8', '#4338ca'), '#ffffff')
    const deepVars = computeAccentCssVars({ mode: 'gradient', primary: '#2563eb', secondary: '#7c3aed' }, 'dark')
    assert.equal(deepVars['--ir-accent-ink'], '#ffffff')
  })

  it('exposes 6 curated solid + 6 curated gradient presets and round-trips cache & root injection', () => {
    assert.equal(SOLID_ACCENT_PRESETS.length, 6)
    assert.equal(GRADIENT_ACCENT_PRESETS.length, 6)
    for (const p of SOLID_ACCENT_PRESETS) {
      assert.match(p.primary, /^#[0-9a-f]{6}$/)
    }
    for (const p of GRADIENT_ACCENT_PRESETS) {
      assert.match(p.primary, /^#[0-9a-f]{6}$/)
      assert.match(p.secondary ?? '', /^#[0-9a-f]{6}$/)
    }

    assert.equal(ACCENT_STORAGE_KEY, 'ir-accent-theme-v1')
    const saved = writeCachedAccentTheme({ mode: 'gradient', primary: '#f472b6', secondary: '#a78bfa' })
    assert.deepEqual(readCachedAccentTheme(), saved)

    const recorded = new Map()
    const fakeEl = { style: { setProperty: (k, v) => recorded.set(k, v) } }
    applyAccentThemeToRoot(saved, 'dark', fakeEl)
    assert.equal(recorded.get('--ir-accent-start'), '#f472b6')
    assert.equal(recorded.get('--ir-accent-end'), '#a78bfa')
    assert.equal(recorded.get('--ir-accent-gradient-h'), 'linear-gradient(90deg, #f472b6, #a78bfa)')
  })
})
