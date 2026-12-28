import {useSyncExternalStore} from 'react'
import {defaults,restoreInk,recent,type Pen,type Prefs,type Tip} from './brushEngine'
import {saveHostUiSettings} from './safeStorage'
let state=defaults
const listeners=new Set<()=>void>()
function subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}}
export function hydrateInk(v:unknown){state=restoreInk(v);listeners.forEach(fn=>fn())}
export const useInk=()=>useSyncExternalStore(subscribe,()=>state)
export function setInk(p:Partial<Prefs>){
  state={...state,...p}
  listeners.forEach(fn=>fn())
  saveHostUiSettings({bookInkV1:state})
}
export function setTip(tool:Pen,patch:Partial<Tip>){
  setInk({[tool]:{...state[tool],...patch}})
}
export function pickColor(tool:Pen,color:string){
  setInk({[tool]:{...state[tool],color},recent:recent(state.recent,color)})
}
