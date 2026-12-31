import type { UiLanguage } from '../../utils/uiLanguage.ts'

type Channel = 'preview' | 'stable'
export type Identity = {
  version:string; author:string; contact:string; repository:string; copyright:string; channel:Channel
}
export type Release = {
  state:'update'|'current'|'limited'|'unavailable'|'offline'|'invalid'|'unconfigured'
  channel:Channel; version?:string; notes?:string; localizedNotes?:Partial<Record<UiLanguage,string>>
  published?:string; bytes?:number; sha256?:string; verified?:boolean; canInstall?:boolean
}
export type Transfer = {
  state:'idle'|'downloading'|'verifying'|'ready'|'cancelled'|'failed'|'blocked'|'installing'
  received:number; total:number; reason?:'network'|'integrity'|'busy'|'install'|'invalid'
}
type Prefs = {auto:boolean; last:number; skip?:string; later:number; deferredVersion?:string}
export type ReleaseState = Prefs & {
  channel?:Channel; checking:boolean; latest?:Release; progress:Transfer
  manual:boolean; panels:number; working:boolean; notice:boolean; failedToSave:boolean
}
type Bridge = <T>(method:string,args?:Record<string,unknown>)=>Promise<T>
export type PrepareUpdate = ()=>Promise<boolean>
const fresh:Prefs={auto:false,last:0,later:0}
const idle:Transfer={state:'idle',received:0,total:0}
const key=(channel:Channel)=>'ir-'+channel+'-release-v1'
export const day=86400000

export function preferences(value:string|null):Prefs {
  try {
    const data=JSON.parse(value||'null')
    const valid=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0?n:0
    return {auto:data?.auto===true,last:valid(data?.last),later:valid(data?.later),
      skip:typeof data?.skip==='string'?data.skip:undefined,
      deferredVersion:typeof data?.deferredVersion==='string'?data.deferredVersion:undefined}
  }catch{return fresh}
}

export function releaseNotes(r:Release,language:UiLanguage) {
  const notes=r.localizedNotes
  return notes?.[language]?.trim() || (language==='zh-Hant'?notes?.zh:notes?.en)?.trim() ||
    r.notes?.trim() || notes?.zh?.trim() || notes?.['zh-Hant']?.trim() || notes?.ja?.trim()
}
export function canDownload(r:Release,channel:Channel|undefined) {
  return r.state==='update'&&r.channel===channel&&!!r.version&&r.verified===true&&r.canInstall===true&&
    Number.isSafeInteger(r.bytes)&&(r.bytes??0)>0&&/^[a-f\d]{64}$/i.test(r.sha256??'')
}
export function active(t:Transfer){return t.state==='downloading'||t.state==='verifying'}
export function canRestart(t:Transfer){return t.state==='ready'||(t.state==='blocked'&&t.reason==='busy')}
export function shouldNotify(p:Prefs,version:string,now:number) {
  return p.auto&&p.skip!==version&&(p.later<=now||!!p.deferredVersion&&p.deferredVersion!==version)
}

// A single session serves both the About panel and the passive notification.
// Only preferences cross launches. Never persist a download URL, an approval,
// or the fact that a previous process once verified an installer.
export function releaseSession(call:Bridge, storage:()=>Pick<Storage,'getItem'|'setItem'>, clock=Date.now) {
  const listeners=new Set<()=>void>()
  let snapshot:ReleaseState={...fresh,checking:false,manual:false,working:false,panels:0,
    notice:false,progress:idle,failedToSave:false}
  let identity:Promise<Identity>|undefined
  let polling=false
  function set(values:Partial<ReleaseState>){
    snapshot={...snapshot,...values}
    for(const listener of listeners)listener()
  }
  function save(changes:Partial<Prefs>){
    const {channel}=snapshot
    if(!channel)return
    const {auto,last,skip,later,deferredVersion}={...snapshot,...changes}
    let failedToSave=false
    try {storage().setItem(key(channel),JSON.stringify({auto,last,skip,later,deferredVersion}))}
    catch {failedToSave=true}
    set({...changes,failedToSave})
  }
  function identify(){
    return identity??=call<Identity>('releaseInfo').then(info=>{
      const channel=info.channel
      if(channel!=='stable'&&channel!=='preview')throw Error('Unknown release channel')
      let values=fresh
      try {values=preferences(storage().getItem(key(channel)))}catch{ /* default to opt-out */ }
      set({...values,channel})
      return info
    }).catch(error=>{identity=undefined;throw error})
  }
  async function check(manual:boolean){
    const {channel,progress,working,checking,auto}=snapshot
    if(!channel||working||checking||active(progress)||progress.state==='installing'||(!manual&&!auto))return
    set({checking:true,notice:false})
    save({last:clock()})
    let latest:Release
    try {
      latest=await call<Release>('checkStableRelease')
      if(latest.channel!==channel||latest.state==='update'&&!latest.version) latest={state:'invalid',channel}
    }catch{latest={state:'offline',channel}}
    const notice=!manual&&latest.state==='update'&&shouldNotify(snapshot,latest.version!,clock())
    set({latest,manual,checking:false,progress:idle,notice})
  }
  function remind(skip:boolean){
    const version=snapshot.latest?.version
    if(!version||snapshot.working||active(snapshot.progress))return
    save(skip?{skip:version,later:0,deferredVersion:undefined}:
      {skip:undefined,later:clock()+day,deferredVersion:version})
    set({manual:false,notice:false})
  }
  async function refresh(){
    const {progress,working}=snapshot
    if(polling||working||!active(progress))return
    polling=true
    try {
      const next=await call<Transfer>('releaseDownloadStatus')
      if(!snapshot.working&&progress===snapshot.progress)set({progress:next})
    }catch{
      if(!snapshot.working&&progress===snapshot.progress)set({progress:{...progress,state:'failed',reason:'network'}})
    }finally{polling=false}
  }
  async function command(action:'download'|'cancel'|'install',prepare?:PrepareUpdate){
    const {latest,channel,progress,working,checking}=snapshot
    if(working||checking||!latest||!canDownload(latest,channel)||progress.state==='installing')return
    if((action==='cancel')!==active(progress))return
    if(action==='install'&&(!canRestart(progress)||!prepare))return
    set({working:true,notice:true,manual:true})
    try{
      if(action==='install'&&prepare&&!(await prepare())){
        set({progress:{...progress,state:'blocked',reason:'busy'}})
        return
      }
      const method=action==='download'?'startReleaseDownload':action==='cancel'?'cancelReleaseDownload':'applyReleaseUpdate'
      const next=await call<Transfer>(method,action==='cancel'?{}:{version:latest.version})
      set({progress:next,notice:next.state!=='cancelled'})
    }catch{
      set({progress:{...progress,state:'failed',reason:action==='install'?'install':'network'}})
    }finally{set({working:false})}
  }
  return {
    read:()=>snapshot,
    subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    panel(){set({panels:snapshot.panels+1});return ()=>set({panels:snapshot.panels-1})},
    automatic(auto:boolean){save({auto});if(!auto&&!snapshot.manual)set({notice:false})},
    identify,check,remind,refresh,command
  }
}
