export type Feature = 'assistant' | 'widgets'
type Flags = Record<Feature,boolean>
type Request = (method:string,args?:{feature:Feature;enabled:boolean})=>Promise<unknown>
type Status = Flags & {
  ready:boolean
  busy?:Feature
  problem?:'load'|'save'|'draft'
}

function flags(raw: unknown): Flags {
  if(!raw || typeof raw!=='object' || !('assistant' in raw) || !('widgets' in raw) ||
    typeof raw.assistant!=='boolean'||typeof raw.widgets!=='boolean') throw new Error('OPTIONS_INVALID')
  return {assistant:raw.assistant,widgets:raw.widgets}
}

// Native settings are authoritative. A rejected save never unmounts a live editor.
export function createStudioOptions(request:Request){
  let state:Status={assistant:false,widgets:false,ready:false}
  const subscribers=new Set<()=>void>()
  const update=(next:Status)=>{state=next;subscribers.forEach(fn=>fn())}
  let loading:Promise<void>|undefined
  function load(){
    if(state.ready)return Promise.resolve()
    return loading??=request('getStudioOptions')
      .then(result=>update({...flags(result),ready:true}))
      .catch(()=>update({...state,problem:'load'}))
      .finally(()=>{loading=undefined})
  }
  async function set(feature:Feature,enabled:boolean){
    if(!state.ready||state.busy||state[feature]===enabled)return
    const previous=state
    update({...state,busy:feature,problem:undefined})
    try{
      const next=flags(await request('setStudioOption',{feature,enabled}))
      if(next[feature]!==enabled)throw new Error('OPTIONS_NOT_SAVED')
      update({...next,ready:true})
    }catch(error){
      update({...previous,problem:String(error).includes('WIDGET_DRAFT')?'draft':'save'})
    }
  }
  return {
    read:()=>state,load,set,
    subscribe(fn:()=>void){subscribers.add(fn);return ()=>{subscribers.delete(fn)}}
  }
}
