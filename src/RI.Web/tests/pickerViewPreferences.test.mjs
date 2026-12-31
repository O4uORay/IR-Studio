import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { getEnglishCatalog } from '../src/utils/i18n/en/index.ts'

const read = path => readFileSync(new URL('../src/'+path,import.meta.url),'utf8')

test('Picker view accepts only the two display modes, independently of add behavior', async () => {
  const {normalizePickerView} = await import('../src/utils/importSelection.ts')
  assert.equal(normalizePickerView('grid'), 'grid')
  for (const value of ['list', undefined, null, {}, 0, true, 'mixed', 'dialog', 'files', 'direct', 'GRID']) {
    assert.equal(normalizePickerView(value),'list')
  }
  const app = read('App.tsx')
  assert.match(app, /if \(!pickerViewEdited\.current && saved\) \{\s*const mode = normalizePickerView\(saved\.pickerViewV1\?\.mode\)/)
  assert.match(app, /pickerViewEdited\.current = true\s+setPickerView\(mode\)/)
  assert.match(app, /pickerView=\{pickerView\} onPickerViewChange=\{handlePickerViewChange\}/)
  assert.match(read('FolderImport.tsx'), /<MixedImport view=\{props\.pickerView\} onViewChange=\{props\.onPickerViewChange\}/)
})

test('The existing async storage queue preserves the add mode across coalesced picker changes and retries', async () => {
  const bridge = 'data:text/javascript,' + encodeURIComponent('export const invoke = (method, payload) => globalThis.mockPickerBridge(method, payload)')
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (name==='../bridge' && ctx.parentURL?.endsWith('/utils/safeStorage.ts')) return {url:bridge,shortCircuit:true}
      return next(name,ctx)
    }
  })
  const state = {addFlowV1:{mode:'mixed'}}
  const writes = []
  let fail = false
  globalThis.window = {setTimeout,clearTimeout}
  globalThis.mockPickerBridge = async (name, patch) => {
    if (name==='getUiSettings') return structuredClone(state)
    assert.equal(name,'saveUiSettings')
    if (fail) throw Error('unavailable')
    writes.push(patch)
    Object.assign(state,patch)
  }
  try {
    const {loadHostUiSettings,saveHostUiSettings,flushHostUiSettings} = await import('../src/utils/safeStorage.ts')
    const before = await loadHostUiSettings()
    assert.equal(before.pickerViewV1,undefined)
    saveHostUiSettings({pickerViewV1:{mode:'list'}})
    saveHostUiSettings({pickerViewV1:{mode:'grid'}})
    await flushHostUiSettings()
    assert.deepEqual(writes,[{pickerViewV1:{mode:'grid'}}])
    assert.deepEqual(await loadHostUiSettings(),{addFlowV1:{mode:'mixed'},pickerViewV1:{mode:'grid'}})
    fail=true
    saveHostUiSettings({pickerViewV1:{mode:'grid'}})
    await assert.rejects(flushHostUiSettings(),/unavailable/)
    fail=false
    saveHostUiSettings({addFlowV1:{mode:'files'}})
    saveHostUiSettings({pickerViewV1:{mode:'list'}})
    await flushHostUiSettings()
    assert.deepEqual(await loadHostUiSettings(), {addFlowV1:{mode:'files'},pickerViewV1:{mode:'list'}})
  } finally {
    hooks.deregister()
    delete globalThis.window
    delete globalThis.mockPickerBridge
  }
})

test('Picker headings, sort orders and page selection are available in all four local catalogs', () => {
  const draft = JSON.parse(read('utils/i18n/addAssets.pending.json'))
  const words = '详细信息列表、网格大图、名称、修改日期、类型、大小、升序、降序、按类型、按大小、按名称、按修改时间、{} 文件、选择当前页、取消选择当前页、无封面、单独保留、歌手、歌名、切换视图'.split('、')
  for (const labels of [getEnglishCatalog(),draft['zh-Hant'],draft.ja]) {
    for (const word of words) {
      assert.ok(labels[word]?.trim(),word)
      assert.equal(labels[word].split('{}').length,word.split('{}').length,word)
    }
  }
})
