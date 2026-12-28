import { useEffect,useSyncExternalStore } from 'react'
import { invoke } from '../../bridge'
import { useInterfaceLanguage } from '../../utils/uiLanguage'

type Release={state:'update'|'current'|'unavailable'|'limited'|'offline';version?:string;notes?:string;published?:string}
type Prefs={auto:boolean;last?:number;skip?:string;later?:number;latest?:Release}
const key='ir-stable-release-v1'
function read():Prefs {
  try {
    const prefs=JSON.parse(localStorage.getItem(key)||'null')
    return {auto:prefs?.auto===true,last:Number(prefs?.last)||0,skip:prefs?.skip,later:Number(prefs?.later)||0}
  }catch{return {auto:false}}
}
let state=read(),busy=false
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}}
function set(values:Partial<Prefs>){
  state={...state,...values}
  try {localStorage.setItem(key,JSON.stringify({...state,latest:undefined}))}catch{}
  listeners.forEach(f=>f())
}
const day=86400000
async function check(){
  if(busy)return
  busy=true
  set({last:Date.now()})
  let latest:Release
  try {latest=await invoke<Release>('checkStableRelease')}catch{latest={state:'offline'}}
  busy=false
  set({latest})
}
export function ReleaseUpdates({background=false}:{background?:boolean}){
  const prefs=useSyncExternalStore(subscribe,()=>state,()=>state)
  const en=useInterfaceLanguage()==='en'
  const t=(zh:string,english:string)=>en?english:zh
  const r=prefs.latest
  useEffect(()=>{
    if(!background||!prefs.auto)return
    // Preserve the startup grace period and re-arm for long-running sessions.
    const last=Math.min(Date.now(),Math.max(0,prefs.last||0))
    const id=window.setTimeout(()=>{
      if(state.auto&&!busy)void check()
    },Math.max(18000,last+day-Date.now()))
    return ()=>clearTimeout(id)
  },[background,prefs.auto,prefs.last])
  const available=r?.state==='update'
  const actions=available&&<div className="ir-release-actions">
    <button type="button" onClick={()=>void invoke('openReleasePage',{page:'releases'}).catch(()=>{})}>{t('官方下载','Releases')}</button>
    <button type="button" onClick={()=>set({skip:r.version})}>{t('跳过此版','Skip version')}</button>
    <button type="button" onClick={()=>set({later:Date.now()+day})}>{t('稍后','Later')}</button>
  </div>
  if(background) {
    if(!prefs.auto||!available||prefs.skip===r.version||Date.now()<(prefs.later||0)||busy)return null
    return <aside className="ir-release-notice" role="status">
      <strong>IR Studio {r.version} · {t('发现新版本','New release')}</strong>
      {r.notes&&<p>{r.notes}</p>}{actions}
    </aside>
  }
  const label=!r?'':available?t('有新版本','Update available'):r.state==='current'?t('已是最新','Up to date'):
    r.state==='limited'?t('访问受限，请稍后再试。','Access limited. Try later.'):
    r.state==='unavailable'?t('暂无可读取的公开版本。','No public release available.'):
    t('无法连接 GitHub，可稍后重试。','GitHub unavailable. Try later.')
  return <div className="ir-release-controls">
    <div className="ir-release-actions">
      <button data-update-check type="button" disabled={busy} onClick={()=>void check()}>{busy?t('正在检查…','Checking…'):t('检查更新','Check for updates')}</button>
      <label><input type="checkbox" checked={prefs.auto} onChange={e=>set({auto:e.target.checked})}/>{t('每日自动检查正式版','Check daily for stable releases')}</label>
    </div>
    <small>{t('检查时会访问 GitHub，仅查询公开版本。','Checks contact GitHub for public releases only.')}</small>
    {!!prefs.last&&<div role="status">{t('上次检查','Last check')} · {new Date(prefs.last).toLocaleString(en?'en-US':'zh-CN')} {busy?'':label}</div>}
    {r?.version&&<details><summary>v{r.version} · {r.published?new Date(r.published).toLocaleDateString(en?'en-US':'zh-CN'):t('版本说明','Release notes')}</summary>
      <p>{r.notes}</p>{actions}</details>}
  </div>
}