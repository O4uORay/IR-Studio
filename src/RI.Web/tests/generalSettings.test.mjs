import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { translations } from '../src/utils/irTranslations.ts'
import { acceptHostLanguage } from '../src/utils/uiLanguage.ts'

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const modal = read('components/canvas/CanvasModals.tsx')
const source = read('music/MusicDesktop.tsx')
const url = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const mocks = {
  '../bridge': url('export const invoke=(...args)=>globalThis.host(...args)'),
  '../widgets/island/islandMusic': url('export function useIslandEnabled(){} export function useIslandMusic(){}'),
  '../utils/lyricsParser': url('export function parseBilingualLyrics(){}'),
  '../utils/fontRender.ts': import.meta.resolve('../src/utils/fontRender.ts'),
  '../utils/uiLanguage.ts': import.meta.resolve('../src/utils/uiLanguage.ts')
}
const {code} = await transformWithOxc(source + '\nexport { CloseModeFields, finishExit, saveCloseMode }',
  'MusicDesktop.tsx', {jsx:{runtime:'automatic'}})
const moduleUrl = url(code.replace(/import "\.\/music\.css";?/g, '').replace(/from "([^"]+)"/g,
  (_, specifier) => 'from "' + (mocks[specifier] ?? import.meta.resolve(specifier)) + '"'))
const {CloseModeFields, finishExit, saveCloseMode} = await import(moduleUrl)

test('General opens first and unrelated bridge work belongs to the visible page', () => {
  assert.ok(modal.indexOf("setSettingsTab('general')") < modal.indexOf("setSettingsTab('appearance')"))
  assert.match(modal, /useState<[^>]*>\('general'\)/)
  assert.match(modal, /type !== 'settings' \|\| settingsTab !== 'appearance'[^]*?getSystemFonts\(\)/)
  assert.match(modal, /type !== 'settings' \|\| settingsTab !== 'library'[^]*?getExportDefaults\(\)/)
  assert.match(modal, /<MusicSettings onOpenGeneral=\{\(\) => setSettingsTab\('general'\)\}/)
  assert.match(source, /data-open-general onClick=\{onOpenGeneral\}/)
  for (const event of ['ir-lyrics-settings','ir-snap-settings','ir-assistant-settings']) {
    assert.ok(modal.includes("addEventListener('" + event + "'"))
  }
})

test('Three distinct close choices preserve old profiles and explain visible widget behavior in either language', () => {
  const render = (mode, explicit, widgets) => renderToStaticMarkup(createElement(CloseModeFields,
    {mode, explicit, widgets, onSelect(){}}))
  try {
    for (const language of ['zh','en']) {
      acceptHostLanguage(language)
      for (const mode of ['exit','tray','playing']) {
        const html = render(mode,true,false)
        assert.equal((html.match(/type="radio"/g) ?? []).length, 3)
        assert.equal((html.match(/checked=""/g) ?? []).length, 1)
        assert.match(html, new RegExp('<input [^>]*value="' + mode + '"[^>]*checked=""|<input [^>]*checked=""[^>]*value="' + mode + '"'))
        if (language === 'en') assert.doesNotMatch(html, /\p{Script=Han}/u)
      }
      assert.notEqual(render('exit',false,true), render('exit',true,true))
      assert.notEqual(render('playing',true,true), render('playing',true,false))
    }
  } finally { acceptHostLanguage('zh') }
})

test('A close policy change persists explicitly, even if an old profile already had exit', async () => {
  const calls=[]
  globalThis.host=async (method, data) => {
    calls.push([method,data])
    return {options:{closeMode:data.closeMode, closeModeExplicit:true}}
  }
  try {
    await saveCloseMode('exit')
    assert.deepEqual(calls,[['musicDesktop',{action:'setCloseMode',closeMode:'exit'}]])
    globalThis.host=async()=>{throw Error('write failed')}
    await assert.rejects(saveCloseMode('playing'), /write failed/)
  } finally { delete globalThis.host }
})

test('Tray exit waits for save success and responds only to its own request', async () => {
  const calls = []
  globalThis.host=async (method, data) => { calls.push([method,data]) }
  try {
    await finishExit(21,async()=>{calls.push('saved');return true})
    await finishExit(22,async()=>false)
    await finishExit(23,async()=>{throw Error('write failed')})
    assert.deepEqual(calls, ['saved',
      ['musicDesktop',{action:'confirmExit',exitId:21}],
      ['musicDesktop',{action:'cancelExit',exitId:22}],
      ['musicDesktop',{action:'cancelExit',exitId:23}]])
    const app=read('App.tsx')
    assert.match(app,/prepareWindowClose[^]*data-journal-dirty[^]*await flushJournal\(\)[^]*await flushPendingSketchPages\(\)[^]*await flushHostUiSettings\(\)[^]*await themeWrite\.current/)
  } finally { delete globalThis.host }
})

test('General uses shared translations and reserves matching Traditional Chinese and Japanese entries offline', () => {
  const drafts = JSON.parse(read('utils/i18n/general.pending.json'))
  assert.deepEqual(Object.keys(drafts), ['zh-Hant','ja'])
  const keys = Object.keys(drafts.ja)
  assert.deepEqual(Object.keys(drafts['zh-Hant']), keys)
  assert.match(modal, /ui\(["']界面语言 · Language["']\)/)
  for (const key of keys) {
    assert.ok(drafts.ja[key].trim() && drafts['zh-Hant'][key].trim(), key)
    assert.ok(modal.includes(key) || source.includes(key), key)
    assert.ok(Object.hasOwn(translations,key), key)
  }
})
