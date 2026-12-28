import { tr as ui } from './uiLanguage.ts'
import { useSyncExternalStore } from 'react'
import { invoke,isDesktopHost } from '../bridge.ts'
import { artInkKeys, conflict, displayEditorKey, doubleHint, editorActions, effective, emptyEditorBindings, eventInit, eventStroke, lookupAction, parseBindings, resolveStroke, type EditorBindings, type EditorScope } from './editorBindings.ts'

const cacheKey='ir.editor.shortcuts.v1'
const listeners=new Set<()=>void>()
let settings:EditorBindings=emptyEditorBindings()
let channel:BroadcastChannel|undefined,revision=0
let saveTask:Promise<void>|undefined
function subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}}
export function useEditorShortcuts(){return useSyncExternalStore(subscribe,()=>settings)}
export function editorShortcutHint(scope:EditorScope,defaultStroke:string){
  const ink=scope==='art'?artInkKeys():'BEHI',key=defaultStroke.trim().toUpperCase()
  const action=(scope==='cut'&&['UU','MM','LL'].includes(key))
    ?editorActions.find(a=>a.double&&a.stroke===key[0]):lookupAction(scope,defaultStroke,ink)
  if(!action)return defaultStroke
  const options=effective(settings,action,ink).filter(Boolean).map(displayEditorKey)
  if(action.double)options.push(doubleHint(settings,action,ink))
  return options.filter(Boolean).join(' / ')||ui("未设置")
}
export function useEditorShortcutHint(scope:EditorScope,defaultStroke:string){
  useEditorShortcuts()
  return editorShortcutHint(scope,defaultStroke)
}
function activate(next:EditorBindings){
  settings=next
  revision++
  listeners.forEach(fn=>fn())
}
function parse(raw:string|null){
  return raw?parseBindings(raw):emptyEditorBindings()
}
export async function saveEditorShortcuts(next:EditorBindings){
  if(saveTask)throw Error(ui("正在保存快捷键，请稍后再试"))
  const error=conflict(next)
  if(error)throw Error(error)
  const json=JSON.stringify(next),checked=parseBindings(json)
  saveTask=(async()=>{
    if(isDesktopHost()){
      const saved=await invoke<boolean>('editorShortcutsSave',{json})
      if(!saved)throw Error(ui("快捷键保存失败"))
    }else window.localStorage.setItem(cacheKey,json)
    activate(checked)
    channel?.postMessage(json)
  })()
  try{await saveTask}finally{saveTask=undefined}
}
export async function importEditorShortcuts(){
  const raw=await invoke<string|null>('editorShortcutsImport')
  if(!raw)return false
  const incoming=parseBindings(raw)
  await saveEditorShortcuts(incoming)
  return true
}
export function exportEditorShortcuts(){
  return invoke<string|null>('editorShortcutsExport',{json:JSON.stringify(settings,null,2)})
}

const roots:Record<EditorScope,string>={cut:'.ir-cut',prism:'[data-editor-pro]',art:'.art-stage.sk-stage'}
const selectors=Object.values(roots).join(',')
const protectedTargets='textarea,select,input:not([type=range]):not([type=checkbox]):not([type=color]),[contenteditable]:not([contenteditable=false]),[role=textbox],[data-pen-editor],[data-hotkey-recorder],[data-shortcut-recorder]'
const overlay='dialog[open],.cut-modal,[aria-modal=true],[role=dialog],.art-key-dialog[open],[data-path-dialog][open]'
// Portaled font lists may live outside the editor (or in its native dialog).
// During an open list even a browser-targeted Enter / Escape belongs to the
// picker. When closed, only the trigger's activation keys stay local.
export function fontOwnsKey(e:KeyboardEvent){
  const node=e.target as Element|null
  if(node?.closest?.('[data-font-popup]')||document.querySelector('[data-font-popup]'))return true
  return !!node?.closest?.('[data-font-picker]')&&[' ','Enter','ArrowUp','ArrowDown','Home','End'].includes(e.key)
}
function findScope(e:KeyboardEvent){
  const target=e.target as Element|null
  if(target?.closest?.(protectedTargets)||document.querySelector('[data-hotkey-recorder],[data-shortcut-recorder],.cut-modal,dialog[data-path-dialog][open]'))return
  const closest=target?.closest?.(selectors)
  if(!closest&&!document.querySelector(selectors))return
  const dialogs=document.querySelectorAll(overlay)
  for(let i=dialogs.length-1;i>=0;i--){
    const dlg=dialogs[i]
    if(dlg.matches('dialog:not([open]),[hidden]')||!dlg.getClientRects().length)continue
    if(dlg.matches(selectors))break
    if(closest&&dlg.contains(closest))continue
    return
  }
  for(const id of ['prism','cut','art'] as const){
    const root=closest??document.querySelector(roots[id])
    if(root?.matches(roots[id])&&!root.closest('[inert],[hidden],dialog:not([open])')&&root.getClientRects().length)return {id,root}
  }
}
type Press={element:EventTarget;stroke:string;double:boolean;blocked:boolean;proxy:boolean}
const remapped=new WeakSet<KeyboardEvent>()
function send(p:Press,kind:string,repeat=false){
  if(p.blocked)return
  const event=new KeyboardEvent(kind,{...eventInit(p.stroke),repeat,bubbles:true,cancelable:true,composed:true})
  if(p.double)Object.defineProperty(event,'cutDouble',{value:true})
  remapped.add(event)
  p.element.dispatchEvent(event)
}
function consume(e:KeyboardEvent){e.preventDefault();e.stopImmediatePropagation()}

/** Scope shortcuts to the visible editor. Shift modifiers and physical releases
 * are tracked across focus changes. Canonical strokes still reach each editor's
 * existing command handlers and history, with no synthetic mouse interaction. */
export function installEditorShortcuts(){
  const presses=new Map<string,Press>()
  let disposed=false
  if(typeof window==='undefined')return ()=>{}
  if(isDesktopHost()){
    const stamp=revision
    void invoke<string|null>('editorShortcutsLoad').then(raw=>{
      if(!disposed&&stamp===revision)activate(parse(raw))
    }).catch(()=>{/* damaged or unavailable profile uses compiled defaults */})
  }else{
    try{activate(parse(localStorage.getItem(cacheKey)))}catch{}
  }
  try{
    channel=new BroadcastChannel(cacheKey)
    channel.onmessage=e=>{
      if(disposed||typeof e.data!=='string')return
      try{activate(parseBindings(e.data))}catch{}
    }
  }catch{/* Cross-window sync is best effort on hosts without BroadcastChannel. */}
  function route(e:KeyboardEvent){
    if(remapped.has(e)||e.isComposing||e.key==='Process'||e.keyCode===229)return
    const held=presses.get(e.code)
    if(e.type==='keyup'){
      if(!held)return
      presses.delete(e.code)
      if(held.proxy){consume(e);send(held,e.type)}
      return
    }
    if(e.defaultPrevented||e.getModifierState?.('AltGraph')||fontOwnsKey(e))return
    if(e.repeat&&held?.proxy){
      consume(e)
      if(!held.double)send(held,e.type,true)
      return
    }
    const input=eventStroke(e)
    if(!input)return
    const scope=findScope(e)
    if(!scope)return
    const ink=scope.id==='art'?artInkKeys():'BEHI'
    const resolved=resolveStroke(settings,scope.id,input,ink)
    const element=e.target instanceof Element&&scope.root.contains(e.target)?e.target:scope.root
    const proxy=resolved.blocked||resolved.double||resolved.stroke!==input
    if(!proxy)return
    consume(e)
    const press={element,stroke:resolved.stroke,double:resolved.double,blocked:resolved.blocked,proxy}
    presses.set(e.code,press)
    send(press,e.type,e.repeat)
  }
  const release=()=>{
    for(const press of presses.values())send(press,'keyup')
    presses.clear()
  }
  window.addEventListener('keydown',route,true)
  window.addEventListener('keyup',route,true)
  window.addEventListener('blur',release)
  return ()=>{
    disposed=true
    window.removeEventListener('keydown',route,true)
    window.removeEventListener('keyup',route,true)
    window.removeEventListener('blur',release)
    release();channel?.close();channel=undefined
  }
}
