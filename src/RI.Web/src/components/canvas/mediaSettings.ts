export type MediaStatus = {
  previousRegistration?: string
  choices?: string[]
  available: boolean
  registered: boolean
  managed: boolean
  version?: string
  ffmpegPath?: string
}

export type MediaAction = 'scan'|'select'|'reset'|'remove'|'install'|'archive'|'register'|'transfer'|'unregister'|'defaults'
export type MediaProgress = {
  phase: 'idle'|'transferring'|'checking'|'completed'|'paused'|'failed'
  bytes: number
  total: number
  speed: number
  secondsLeft: number|null
  attempt: number
  parallel: boolean
}

type Api = {
  status: (action: MediaAction, previous?: string) => Promise<MediaStatus|null>
  progress: () => Promise<MediaProgress>
  cancel: () => Promise<boolean>
}

type State = {
  info?: MediaStatus
  progress?: MediaProgress
  pending?: MediaAction
  stopping: boolean
  unavailable?: boolean
  error?: string
  transferFailed?: boolean
}

export function mediaActive(p?: MediaProgress) {
  return p?.phase === 'transferring' || p?.phase === 'checking'
}

export function mediaPercent(p: Pick<MediaProgress,'bytes'|'total'|'phase'>) {
  if (p.phase==='completed') return 100
  if (!Number.isFinite(p.total) || p.total<=0 || !Number.isFinite(p.bytes)) return undefined
  return Math.min(100,Math.max(0,Math.floor(p.bytes*100/p.total)))
}

function transferring(state: State) {
  return state.pending==='install' || state.pending==='archive' || mediaActive(state.progress)
}

// The host owns the transfer. This store outlives the settings component,
// while polling and UI notifications belong only to mounted, open panels.
export function createMediaSettings(api: Api, delay=(run:()=>void,ms:number)=>{
  const id=setTimeout(run,ms)
  return ()=>clearTimeout(id)
}) {
  let state: State={stopping:false}
  const listeners=new Set<()=>void>()
  let generation=0
  let clear: (()=>void)|undefined
  const update=(patch:Partial<State>)=>{
    state={...state,...patch}
    for (const fn of listeners) fn()
  }
  function invalidate() {
    clear?.()
    clear=undefined
    generation++
  }
  function schedule(ms=550) {
    if (!listeners.size || !transferring(state) || clear) return
    clear=delay(()=>{
      clear=undefined
      void refresh(false)
    },ms)
  }
  async function refresh(initial:boolean) {
    if (!listeners.size) return
    const ticket=++generation
    const active=mediaActive(state.progress)
    try {
      const progress=await api.progress()
      if(ticket!==generation)return
      update({
        progress, unavailable:false, stopping:state.stopping&&progress.phase==='transferring',
        transferFailed:progress.phase==='paused'?false:state.transferFailed,
      })
      if(!state.pending && !mediaActive(progress) && (initial || active && (!state.info || progress.phase==='completed'))){
        if(initial && state.info && progress.phase!=='completed')return
        await run('scan')
        return
      }
    } catch {
      if(ticket!==generation)return
      update({unavailable:true,...(!state.pending && active ? {progress:undefined,stopping:false} : {})})
      if(!state.pending && !active && initial && !state.info)await run('scan')
    }
    if(ticket===generation)schedule(state.unavailable?1500:550)
  }
  async function run(action:MediaAction) {
    if(state.pending||mediaActive(state.progress))return
    invalidate()
    const job=action==='install'||action==='archive'
    const oldProgress=state.progress
    update({pending:action,error:undefined,transferFailed:false,stopping:false})
    if(job)schedule(180)
    try {
      const info=await api.status(action,action==='transfer'?state.info?.previousRegistration:undefined)
      if(info)update({info})
    } catch(e) {
      if(job)update({transferFailed:true})
      else update({error:e instanceof Error?e.message:String(e)})
    } finally {
      invalidate()
      // Never hold a panel open or keep a stale "transferring" value if
      // the host finishes while the component is detached.
      update({pending:undefined,stopping:false,...(job?{progress:mediaActive(oldProgress)?undefined:oldProgress}:{})})
      if(listeners.size && (job || action==='scan' && state.unavailable && !!state.info))await refresh(false)
    }
  }
  async function pause() {
    if(state.stopping || state.progress?.phase!=='transferring' || state.pending==='archive')return
    update({stopping:true})
    try {
      if(!await api.cancel())update({stopping:false})
    } catch {update({stopping:false,unavailable:true})}
  }
  function subscribe(listener:()=>void) {
    listeners.add(listener)
    if(listeners.size===1)void refresh(true)
    return ()=>{
      listeners.delete(listener)
      if(!listeners.size)invalidate()
    }
  }
  return {read:()=>state,subscribe,run,pause}
}
