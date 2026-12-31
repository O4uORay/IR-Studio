import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { renderToStaticMarkup } from 'react-dom/server'
import { acceptHostLanguage } from '../src/utils/uiLanguage.ts'
import { getEnglishCatalog } from '../src/utils/i18n/en/index.ts'
import { DEFAULT_WALL_EFFECTS } from '../src/utils/photoWall/effects.ts'

const read = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
const css = read('styles/photowall-header.css')
const barSource = read('components/canvas/photoWall/PhotoWallControlIsland.tsx')
const islandStyle = read('components/canvas/photoWall/PhotoWallControlIsland.css')
const url = code => 'data:text/javascript,' + encodeURIComponent(code)

// Exercise real JSX event handlers against a local bridge spy.
const bridge = url('export const messages=[]; export async function invoke(method){messages.push(method)}')
const language = url("export {tr} from '" + import.meta.resolve('../src/utils/uiLanguage.ts') + "';export function useInterfaceLanguage(){}")
const imports = {
  react: url('export const useRef=current=>({current}), useCallback=f=>f, useState=v=>[v,()=>{}], useEffect=()=>{}, useLayoutEffect=()=>{}'),
  '../PortalPopover': url('export function PortalPopover(){return null}'),
  '../../../utils/uiLanguage': language,
  '../../../bridge': bridge
}
const { code } = await transformWithOxc(barSource, 'PhotoWallControlIsland.tsx', {jsx:{runtime:'automatic'}})
const { PhotoWallControlIsland } = await import(url(code.replace(/import "[^"]+\.css";?/g, '').replace(/from "([^"]+)"/g,
  (_,name)=>'from "'+(imports[name] ?? import.meta.resolve(name))+'"')))
const { messages } = await import(bridge)

function button(root, name) {
  if (!root || typeof root !== 'object') return null
  if (root.props?.[name]) return root
  const children = root.props?.children
  if (Array.isArray(children)) {
    for(const item of children) {
      const result = button(item, name)
      if (result) return result
    }
  } else return button(children, name)
}

test('Only the blank caption before the island owns window gestures and reserves the top edge', () => {
  const clicked=[]
  const header=PhotoWallControlIsland({expanded:true, blurred:false, effectsOpen:false, onResetView:()=>clicked.push('reset'),
    onBlurChange:on=>clicked.push(on),onExitWall:()=>clicked.push('back'),onToggleEffects:()=>clicked.push('effects')})
  const [caption,right] = header.props.children
  assert.equal(right.props['data-no-drag'],true)
  assert.match(css,/\.ir-pw-header\s*\{[^}]*inset:\s*6px [^}]*height:\s*44px/)
  assert.equal(caption.props['data-wall-drag'],true)
  const cap=caption.props, active=new Set()
  const el={setPointerCapture:i=>active.add(i), hasPointerCapture:i=>active.has(i), releasePointerCapture:i=>active.delete(i)}
  const e={target:el,currentTarget:el,isPrimary:true,pointerId:1,buttons:1,button:0,clientX:12,clientY:18,preventDefault(){}}
  cap.onPointerDown(e)
  cap.onPointerMove({...e,clientX:13})
  cap.onPointerUp(e)
  cap.onDoubleClick(e)
  assert.deepEqual(messages,['windowMaximize'])
  cap.onPointerDown(e)
  cap.onPointerMove({...e,clientX:24})
  cap.onPointerMove({...e,clientX:37})
  cap.onPointerUp(e)
  cap.onPointerDown({...e,button:2})
  cap.onPointerMove({...e,clientX:24})
  cap.onPointerDown(e)
  cap.onPointerCancel(e)
  cap.onPointerMove({...e,clientX:41})
  assert.equal(active.size,0)
  const prior = globalThis.window
  globalThis.window = {clearTimeout}
  try {
    for(const target of ['data-wall-view-reset','data-wall-blur','data-wall-effects','data-wall-back']) {
      button(right,target).props.onClick()
    }
  } finally { globalThis.window = prior }
  assert.deepEqual(clicked,['reset',true,'effects','back'])
  assert.deepEqual(messages,['windowMaximize','windowDrag'])
})

test('Blur is opt-in, confined to the visible wallpaper, independent of the gallery and never full-screen backdrop', () => {
  assert.equal(DEFAULT_WALL_EFFECTS.wallBlur,false)
  assert.equal(DEFAULT_WALL_EFFECTS.stageDimStrength,.12)
  assert.doesNotMatch(css,/backdrop-filter/)
  assert.equal(css.match(/filter:\s*blur\(/g)?.length,1)
  assert.match(css,/\[data-wall-soften="true"\] > :is\(\.cs-custom-bg-img, \.cs-custom-bg-video\)\s*\{\s*filter: blur\(12px\)/)
  assert.match(css,/opacity:\s*var\(--pw-stage-dim, \.12\)/)
  assert.doesNotMatch(read('utils/photoWall/useWallScrim.ts'),/new Image|drawImage|getImageData/)
})

test('Header states render in both active languages. Drawer and header have corresponding pending labels', () => {
  const drafts=JSON.parse(read('utils/i18n/photowall.pending.json'))
  const english=getEnglishCatalog()
  const source=barSource+read('components/canvas/WallEffectsDrawer.tsx')
  const keys=[...source.matchAll(/\bui\(['"]([^'"]+)['"]\)/g)].map(m=>m[1])
  assert.ok(keys.includes('背景模糊') && keys.includes('效果调节'))
  for(const key of keys) {
    assert.ok(english[key]?.trim(),key)
    for(const locale of ['zh-Hant','ja']) assert.ok(drafts[locale][key]?.trim(),locale+' '+key)
  }
  try{
    for(const active of [true,false]){
      acceptHostLanguage(active?'en':'zh')
      const html=renderToStaticMarkup(PhotoWallControlIsland({expanded:true,blurred:active,effectsOpen:active}))
      assert.ok(html.includes('aria-pressed="'+active+'"'))
      assert.ok(html.includes('aria-expanded="'+active+'"'))
      assert.ok(html.includes(active?'Background blur':'背景模糊'))
    }
  }finally{acceptHostLanguage('zh')}
})

test('Compact controls keep one permanent reset target and the island preference out of effect presets', async () => {
  const {serializeWallPreset, parseWallPreset} = await import('../src/utils/photoWall/effects.ts')
  const compact = PhotoWallControlIsland({blurred:false, effectsOpen:false})
  const full = PhotoWallControlIsland({expanded:true, blurred:false, effectsOpen:false, count:10000,
    breadcrumb:'long name'.repeat(40), sections:[], folders:[]})
  const compactHtml = renderToStaticMarkup(compact)
  const fullHtml = renderToStaticMarkup(full)
  assert.match(compactHtml,/data-wall-back/)
  assert.match(compactHtml,/data-wall-expand=/)
  assert.doesNotMatch(compactHtml,/data-wall-(?:scope|help|effects|blur|panel)/)
  assert.match(fullHtml,/data-wall-collapse=/)
  for (const name of ['scope','help','blur','effects','back']) assert.ok(fullHtml.includes('data-wall-'+name))
  for (const props of [compact,full]) {
    const node = {disabled:false}
    const reset = button(props,'data-wall-view-reset')
    reset.props.ref(node)
    assert.equal(node.disabled,true)
    // React must not suppress onClick when the camera later enables the button.
    assert.equal(reset.props.disabled,undefined)
  }
  assert.match(islandStyle,/data-expanded="false"\] \.ir-pw-reset-view-btn:disabled/)
  assert.match(islandStyle,/\.ir-pw-range-picker span[^}]*text-overflow: ellipsis/)
  const raw = serializeWallPreset({...DEFAULT_WALL_EFFECTS, expanded:true, wallControlsV1:{expanded:true}})
  assert.doesNotMatch(raw,/expanded|wallControlsV1/)
  const preset = JSON.parse(raw)
  preset.params.expanded = true
  assert.equal(Object.hasOwn(parseWallPreset(JSON.stringify(preset)).value,'expanded'), false)
})
