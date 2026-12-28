import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
async function render(name, props) {
  const file = 'components/' + name + '.tsx'
  const { code } = await transformWithOxc(read(file), file, { jsx: { runtime: 'automatic' } })
  // Resolve package imports in the test's own React runtime without writing a build.
  const esm = code.replace(/from "([^"]+)"/g, (_, pkg) => 'from "' + import.meta.resolve(pkg) + '"')
  const mod = await import('data:text/javascript,' + encodeURIComponent(esm))
  return renderToStaticMarkup(createElement(mod[name], props))
}

test('close buttons preserve native semantics, accessible names and icon sizes', async () => {
  for (const [label, size] of [['关闭设置', 16], ['Close properties', 15]]) {
    const html = await render('CloseButton', { label, size, disabled: true, onClick() {} })
    assert.match(html, /^<button type="button" class="cs-icon-btn"/)
    assert.ok(html.includes('aria-label="' + label + '"') && html.includes('data-tip="' + label + '"'))
    assert.ok(html.includes('width="' + size + '"') && html.includes('disabled=""'))
    assert.doesNotMatch(html, / title=|<div|<span/)
  }
})

test('the pilot covers all 13 close sites and preserves busy protection', () => {
  for (const [file, count] of [['App.tsx',6],['components/canvas/CanvasModals.tsx',6],['components/StandaloneViewerApp.tsx',1]]) {
    const source = read(file)
    assert.equal(source.match(/<CloseButton\b/g)?.length, count)
    if (file === 'App.tsx') assert.match(source, /<CloseButton[^>]*disabled=\{deleteFileBusy\}/)
  }
})

test('background sliders expose a label, description and value with unit', async () => {
  const source = read('components/canvas/CanvasModals.tsx')
  assert.equal(source.match(/<SettingSlider\b/g)?.length, 4)
  for (const [key, min, max, step, unit] of [['blur',0,24,1,'px'],['overlay',20,88,2,'%'],['panelBlur',0,36,2,'px'],['panelOpacity',0,100,1,'%']]) {
    assert.ok(source.includes(`min={${min}} max={${max}} step={${step}} unit="${unit}" value={bgConfig.${key}}`))
    assert.ok(source.includes(`onUpdateBgConfig({ ${key}: value })`))
    const html = await render('SettingSlider', { label:key, description:'hint', min,max,step,unit,value:max,onChange(){} })
    const id = html.match(/<label for="([^"]+)"/)[1]
    assert.ok(html.includes('<input id="' + id + '" type="range"'))
    assert.ok(html.includes('aria-describedby="' + id + '-hint"'))
    assert.ok(html.includes('aria-valuetext="' + max + (unit === '%' ? '%' : ' px') + '"'))
  }
})
