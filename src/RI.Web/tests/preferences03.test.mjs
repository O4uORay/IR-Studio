import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const source = rel => readFileSync(new URL('../src/' + rel, import.meta.url), 'utf8')
const canvas = source('components/canvas/CanvasModals.tsx')
const skin = source('themes/GeminiSkinSwitcher.tsx')

// Render the production TSX offline, mapping only the DOM portal to its children.
const compiled = new Map()
for (const name of ['PreferenceFonts', 'AddAssetsShared', 'AddMaterialPanel', 'PortalPopover', 'ImportReview', 'addAssets/PickerItems', 'addAssets/PickerViewTools']) {
  const path = 'components/canvas/' + name + '.tsx'
  const {code} = await transformWithOxc(source(path), path, {jsx:{runtime:'automatic'}})
  compiled.set(new URL('../src/'+path, import.meta.url).href, name === 'ImportReview'
    ? code.replace(/import \{ createPortal \} from "react-dom";?/, 'const createPortal = node => node;')
    : code)
}
const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      for (const suffix of ['', '.ts', '.tsx']) {
        const url = new URL(name+suffix,ctx.parentURL)
        if (/\.(tsx?|css)$/.test(url.pathname) && existsSync(url)) return {url:url.href,shortCircuit:true}
      }
    }
    return next(name,ctx)
  },
  load(url,ctx,next) {
    if (compiled.has(url)) return {format:'module',source:compiled.get(url),shortCircuit:true}
    if (url.endsWith('.css')) return {format:'module',source:'',shortCircuit:true}
    return next(url,ctx)
  }
})
const {PreferenceFonts} = await import('../src/components/canvas/PreferenceFonts.tsx')
const {AddMaterialPanel,AddFlowPicker} = await import('../src/components/canvas/AddMaterialPanel.tsx')
const {PickerItems} = await import('../src/components/canvas/addAssets/PickerItems.tsx')
const {addText} = await import('../src/components/canvas/AddAssetsShared.tsx')
const {ImportReview} = await import('../src/components/canvas/ImportReview.tsx')
hooks.deregister()

test('font menu offers all bundled families offline, retaining presets and a previous custom selection', async () => {
  const bundled = ['Source Han Sans VF', 'Source Han Serif VF']
  const render = (typography, installed) => renderToStaticMarkup(createElement(PreferenceFonts, {
    typography, presets: {default: { label: 'System' }, jp: { label: 'Japanese' }}, installed, onChange() {}
  }))
  const legacy = render({preset:'system',systemFont:'Source Han Sans SC VF'},['Source Han Sans SC VF'])
  assert.match(legacy, /value="font:Source Han Sans VF" selected=""/)
  assert.doesNotMatch(legacy,/Source Han Sans SC VF/)
  for (const font of [...bundled, 'My Local Font']) {
    const html = render({ preset: 'system', systemFont: font }, [])
    assert.ok(html.includes('value="font:' + font + '" selected=""'))
    for (const name of bundled) assert.ok(html.includes('>' + name + '</option>'))
  }
  const html = render({preset: 'default'}, ['Arial', 'Arial', ...bundled, 'SOURCE HAN SANS VF'])
  assert.match(html, /value="default" selected=""/)
  assert.equal(html.match(/<option /g)?.length, 5)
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

test('Settings and the add menu share four choices without replacing the native modes', () => {
  const panel = source('components/canvas/AddMaterialPanel.tsx')
  assert.doesNotMatch(canvas + panel, /方案 [AB]|全站|零多余步骤|绝不写入|内部测试候选/)
  const choices = ['dialog','mixed','files','direct']
  for (const menu of [true,false]) {
    for(const mode of choices){
      const html = renderToStaticMarkup(createElement(AddFlowPicker,{mode,menu}))
      const attr = menu?'aria-checked':'aria-pressed'
      const values = [...html.matchAll(new RegExp(attr+'="(true|false)"','g'))].map(m=>m[1])
      assert.deepEqual(values,choices.map(value=>String(value===mode)))
      const changed=[]
      const picker=AddFlowPicker({mode,menu,onChange:v=>changed.push(v)})
      for(const button of picker.props.children) button.props.onClick()
      assert.deepEqual(changed,choices)
    }
  }
  assert.doesNotMatch(panel,/addEventListener\(['"]drop/)
  const html = renderToStaticMarkup(createElement(AddMaterialPanel, {mode:'dialog'}))
  for(const marker of ['d04-dropzone','data-aa-browse','data-aa-capture','data-aa-paste','data-aa-default','data-aa-native']) assert.ok(html.includes(marker))
})

test('Picker rows and tiles keep names and audio art, without raw streams or nested actions', () => {
  const parent={id:'p',kind:'folder',name:'Parent'}
  const entries=['image','audio','video'].map((kind,i)=>({
    name:['photo.png','track.mp3','clip.mp4'][i],id:kind,kind,url:'https://ir-media.local/thumb/'+i,
    durationSec:65,ancestorIds:['p'],bytes:1024
  }))
  const counts=new Map([['audio',{artist:'Studio',title:'Sunset',hasArtwork:true}]])
  const browser={page:{entries},counts,location:{sort:'name',descending:false}}
  const plan={choice:{sources:new Map([['p',parent]]),recursive:true,omitted:new Set()}}
  for(const view of ['list','grid']){
    const html=renderToStaticMarkup(createElement(PickerItems,{browser,plan,view}))
    assert.doesNotMatch(html,/<video|<audio/)
    for (const file of entries)assert.ok(html.includes('>'+file.name+'</strong>'))
    assert.match(html,/Studio - Sunset/)
    assert.match(html,/data-picker-cover/)
    assert.match(html,/data-picker-pin/)
    assert.match(html,/aria-checked="true"/)
    assert.match(html,/01:05/)
    assert.doesNotMatch(html,/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/)
    if(view==='list')assert.match(html,/aria-sort="ascending"/)
  }
})

test('Entry and review render local translations on all four document tags with global counts across pages',()=>{
  const draft=JSON.parse(source('utils/i18n/addAssets.pending.json'))
  const all=Array.from({length:42},(_,i)=>i)
  const names=['zh-CN','en','zh-Hant','ja']
  const item={name:'海边.png',url:'https://ir-media.local/thumb',kind:'image',parent:'旅行',sameName:true}
  const win = globalThis.window, doc = globalThis.document
  try {
    globalThis.window={matchMedia:()=>({matches:false})}
    for(const lang of names){
      globalThis.document={documentElement:{lang}}
      const render = (component,props)=>renderToStaticMarkup(createElement(component,props))
      const a = render(AddMaterialPanel, {mode:'dialog'})
      assert.ok(a.includes(addText('选择文件或文件夹')))
      const props={
        preview:{id:'demo',name:'Root',folder:true,editor:'',recursive:true,
          offset:0,total:42,eligible:all,matches:all,counts:{image:42},
          page:all.slice(0,36).map(index=>({...item,index}))},
        filter:'all',destination:{name:'图库'},onBack(){},excluded:new Set([1,39])
      }
      const c=render(ImportReview,props)
      assert.equal((c.match(/data-aa-card=/g)??[]).length,36)
      assert.ok(c.includes('海边.png') && c.includes('旅行'))
      assert.ok(c.includes(addText('已选择 {} / {} 项',40,42)))
      assert.ok(c.includes('data-aa-back=') && c.includes('data-aa-next='))
      assert.equal(c.includes('data-aa-more='),lang==='ja'||lang==='en')
      assert.match(render(ImportReview,{...props,paging:true}),/data-aa-confirm="true"[^>]*disabled=""/)
      assert.match(render(ImportReview,{...props,excluded:new Set(all)}),/data-aa-confirm="true"[^>]*disabled=""/)
      const last=render(ImportReview,{...props,preview:{...props.preview,offset:36,page:all.slice(36).map(index=>({...item,index}))}})
      assert.equal((last.match(/data-aa-card=/g)??[]).length,6)
      assert.match(last,/data-aa-next="true"[^>]*disabled=""/)
    }
    globalThis.document.documentElement.lang='en'
    for(const key of Object.keys(draft.ja)){
      assert.ok(draft['zh-Hant'][key] && draft.ja[key],key)
      for(const label of [addText(key),draft['zh-Hant'][key],draft.ja[key]]) {
        assert.equal(label.split('{}').length,key.split('{}').length,key)
      }
      assert.doesNotMatch(addText(key),/\p{Script=Han}/u,key)
    }
  } finally { globalThis.window=win; globalThis.document=doc }
})
