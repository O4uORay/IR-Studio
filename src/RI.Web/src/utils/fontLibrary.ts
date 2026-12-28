import {useEffect,useSyncExternalStore} from 'react'
import {invoke} from '../bridge'
import {primaryFamily} from './fontRender'
import {buildCatalog,findFamily,emptyChoices,type Choices,type Family} from './fontCatalog'
type State={families:Family[];loaded:boolean;busy:boolean;prefs:Choices;error:string}
let state:State={families:buildCatalog([]),loaded:false,busy:false,prefs:emptyChoices,error:''}
const listeners=new Set<()=>void>()
let channel:BroadcastChannel|undefined
function update(patch:Partial<State>){state={...state,...patch};listeners.forEach(fn=>fn())}
const read=()=>state
function subscribe(fn:()=>void){
 listeners.add(fn)
 return ()=>{listeners.delete(fn)}
}
function receive(prefs:Choices){
 if(prefs&&prefs.revision>=state.prefs.revision&&Array.isArray(prefs.recent)&&Array.isArray(prefs.favorites))update({prefs})
}
let loading:Promise<void>|undefined
export function refreshFamilies(refresh=true){
 if(!loading)loading=fetchFamilies(refresh).finally(()=>{loading=undefined})
 return loading
}
export async function missingFamilies(names:string[]){
 if(!names.length)return []
 if(!state.loaded)await refreshFamilies(false)
 if(!state.loaded)return []
 return [...new Set(names.map(primaryFamily))].filter(name=>!findFamily(state.families,name)&&!/^(sans-serif|serif|monospace|cursive|fantasy|system-ui)$/i.test(name))
}
async function fetchFamilies(refresh:boolean){
 update({busy:true,error:''})
 try{
   const rows=await invoke<Family[]>('editorFontCatalog',{refresh})
   if(!Array.isArray(rows)||!rows.length)throw Error('Windows')
   update({families:buildCatalog(rows),loaded:true,busy:false})
   if(refresh)channel?.postMessage('refresh')
 }catch{update({busy:false,error:'catalog'})}
}
export async function syncChoices(action:'read'|'star'|'unstar'|'used'='read',family?:string){
 try{
   const prefs=await invoke<Choices>('editorFontPreferences',{action,family})
   receive(prefs)
   if(action!=='read'&&prefs)channel?.postMessage(prefs)
 }catch{update({error:'preferences'})}
}
export function useFontLibrary(){
 const lib=useSyncExternalStore(subscribe,read,read)
 useEffect(()=>{
   if(!channel&&typeof BroadcastChannel!=='undefined'){
     channel=new BroadcastChannel('ir.local.font.choices.v1')
     channel.onmessage=e=>{if(e.data==='refresh')void refreshFamilies(false);else receive(e.data)}
   }
   if(!state.loaded&&!state.busy)void refreshFamilies(false)
 },[])
 return lib
}
