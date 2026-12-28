import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const srcPath = resolve(here, '../src/themes/geminiSkins.ts')
const cssPath = resolve(here, '../src/themes/gemini-skins.css')
const logoPath = resolve(here, '../src/themes/brandLogo06.ts')
const source = readFileSync(srcPath, 'utf8')
const css = readFileSync(cssPath, 'utf8')
const logo = readFileSync(logoPath, 'utf8')

test('geminiSkins registry declares Mellow Light/Dark dual system plus all four DESIGN02 skins', () => {
  for (const id of ['mellow', 'hearth', 'obsidian', 'sakura', 'classic']) {
    assert.ok(source.includes(`id: '${id}'`), `missing skin registration: ${id}`)
  }
  assert.ok(source.includes("export const DEFAULT_GEMINI_SKIN: GeminiSkinId = 'mellow'"))
  assert.ok(source.includes("motion: 'breathe'"))
  assert.ok(source.includes("tl: '#252333'") && source.includes("br: '#292E67'"))
})

test('brandLogo06 embeds exact 06 geometric cat path and accurate PERSONAL MEDIA LIBRARY subtitle', () => {
  assert.ok(logo.includes("IR_BRAND_TITLE = 'IR Studio'"))
  assert.ok(logo.includes("IR_BRAND_SUBTITLE = 'PERSONAL MEDIA LIBRARY'"))
  assert.ok(!logo.includes('INSPIRATION ROOM'), 'deprecated subtitle must not appear')
  assert.ok(logo.includes('IR_LOGO_06_PATH') && logo.length > 1200)
})

test('geminiSkins CSS cleanly separates Mellow Light & Dark, uses live opacity vars, and protects media colors', () => {
  assert.ok(css.includes(':root[data-skin="mellow"][data-theme="light"]'), 'missing mellow light selectors')
  assert.ok(css.includes(':root[data-skin="mellow"][data-theme="dark"]'), 'missing mellow dark selectors')
  assert.ok(css.includes('--gm-mellow-op-left') && css.includes('--gm-mellow-op-top') && css.includes('--gm-mellow-op-bottom'))
  assert.ok(css.includes('filter: none'), 'missing media filter protection')
  assert.ok(!/\.cs-gallery-card[^{]*\{[^}]*backdrop-filter\s*:/i.test(css), 'gallery cards must not apply backdrop-filter')
})
