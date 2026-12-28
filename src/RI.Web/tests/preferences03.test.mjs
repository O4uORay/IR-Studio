import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const source = rel => readFileSync(new URL('../src/' + rel, import.meta.url), 'utf8')
const canvas = source('components/canvas/CanvasModals.tsx')
const skin = source('themes/GeminiSkinSwitcher.tsx')

test('font menu offers all bundled families offline, retaining presets and a previous custom selection', async () => {
  const path = 'components/canvas/PreferenceFonts.tsx'
  const { code } = await transformWithOxc(source(path), path, { jsx: { runtime: 'automatic' } })
  const esm = code.replace(/from "([^"]+)"/g, (_, pkg) =>
    'from "' + import.meta.resolve(pkg === '../../utils/uiLanguage' ? '../src/utils/uiLanguage.ts' : pkg) + '"')
  const { PreferenceFonts } = await import('data:text/javascript,' + encodeURIComponent(esm))
  const bundled = ['Source Han Sans VF', 'Source Han Sans SC VF', 'Source Han Serif VF']
  const render = (typography, installed) => renderToStaticMarkup(createElement(PreferenceFonts, {
    typography, presets: {default: { label: 'System' }, jp: { label: 'Japanese' }}, installed, onChange() {}
  }))
  for (const font of [...bundled, 'My Local Font']) {
    const html = render({ preset: 'system', systemFont: font }, [])
    assert.ok(html.includes('value="font:' + font + '" selected=""'))
    for (const name of bundled) assert.ok(html.includes('>' + name + '</option>'))
  }
  const html = render({preset: 'default'}, ['Arial', 'Arial', ...bundled, 'SOURCE HAN SANS VF'])
  assert.match(html, /value="default" selected=""/)
  assert.equal(html.match(/<option /g)?.length, 6)
  assert.ok(html.includes('>Arial</option>'))
})

test('skin and accent pickers start folded, retain skin previews and flush current skin before preview', () => {
  assert.match(skin, /<details className="ir-prefs-disclosure" data-gemini-skin-panel="true">\s*<summary>/)
  assert.match(canvas, /<details className="cs-setting-row ir-prefs-disclosure" data-accent-settings="true">\s*<summary>/)
  assert.match(skin, /await flushHostUiSettings\(\)\s+await invoke\('previewSplash'\)/)
  assert.match(skin, /aria-checked=\{active\}/)
  assert.match(skin, /data-skin-option=\{item.id\}/)
  assert.match(skin, /data-mellow-region=\{key\}/)
})

test('settings and add dialog use descriptive actions instead of plan identifiers', () => {
  assert.doesNotMatch(canvas, /方案 [AB]|全站|零多余步骤|绝不写入|内部测试候选/)
  for (const label of ['打开拖放窗口', '直接选择文件夹']) {
    assert.equal(canvas.split('ui("' + label + '")').length >= 3, true)
  }
  for (const value of ['dialog', 'direct']) assert.ok(canvas.includes("onChangeAddFlowMode?.('" + value + "')"))
})
