import {useEffect, useSyncExternalStore} from 'react'
import {ArrowDownToLine, RefreshCw, RotateCw, ShieldCheck} from 'lucide-react'
import {invoke} from '../../bridge'
import {formatBytes} from '../../utils/formatBytes'
import {startupIdle} from '../../utils/startupIdle'
import {visibleInterval} from '../../utils/surfaceActivity'
import {uiDateLocale, tr, useInterfaceLanguage} from '../../utils/uiLanguage'
import {active, canDownload, canRestart, day, releaseNotes, releaseSession,
  type PrepareUpdate, type Release, type ReleaseState, type Transfer} from './releaseSession'
import './release-updates.css'

const session=releaseSession(invoke,()=>localStorage)
export const releaseIdentity=session.identify

function resultLabel(state:ReleaseState) {
  const r=state.latest
  if(!r||state.checking)return ''
  switch(r.state){
    case 'update':
      if(state.manual||state.notice)return ''
      return state.skip===r.version?tr('已跳过此版本，仍可手动检查。'):state.later>Date.now()?tr('明天再提醒'):''
    case 'current':return tr('已是最新')
    case 'unconfigured':return tr('本通道尚未配置更新源。')
    case 'invalid':return tr('更新信息未通过验证，已阻止下载。')
    case 'offline':return tr('无法连接更新源，稍后可重试。')
    case 'limited':return tr('访问受限，请稍后再试。')
    default:return tr('暂时无法获取版本信息。')
  }
}
function statusLabel(t:Transfer) {
  switch(t.state){
    case 'verifying':return tr('正在校验 SHA-256…')
    case 'ready':return tr('SHA-256 校验通过')
    case 'installing':return tr('正在准备重启…')
    case 'cancelled':return tr('更新下载已取消')
    case 'failed':
    case 'blocked':
      if(t.reason==='integrity'||t.reason==='invalid')return tr('安装包校验失败，已阻止安装。')
      if(t.reason==='busy')return tr('请保存编辑并等待当前任务完成后再试。')
      if(t.reason==='install')return tr('未能启动安装，请重新检查更新。')
      return tr('更新下载未完成，请重试。')
    default:return ''
  }
}
function dateText(date?:string){
  if(!date)return ''
  const parsed=new Date(date)
  return isNaN(parsed.getTime())?'':parsed.toLocaleDateString(uiDateLocale(),{timeZone:'UTC'})
}
function channelLabel(channel:Release['channel']){
  return channel==='preview'?tr('预览通道'):tr('正式通道')
}

function ReleaseCard({r,state,prepare}:{r:Release;state:ReleaseState;prepare:PrepareUpdate}){
  const notes=releaseNotes(r,useInterfaceLanguage())
  const {progress:t,working,channel}=state
  const total=t.total||r.bytes||0
  const actions=canDownload(r,channel)
  const busy=active(t)
  const locked=t.state==='installing'||working
  const restart=canRestart(t)
  const message=statusLabel(t)
  return <section data-update-card className="ir-release-card" aria-label={tr('发现新版本')}>
    <div className="ir-release-meta">
      <strong>IR Studio {r.version}</strong>
      <span>{channelLabel(r.channel)}</span>
      {r.published&&<time dateTime={r.published}>{dateText(r.published)}</time>}
      {!!r.bytes&&<span>{formatBytes(r.bytes)}</span>}
    </div>
    {notes&&<p className="ir-release-notes" tabIndex={0} aria-label={tr('版本说明')}>{notes}</p>}
    {r.verified&&<div className="ir-release-trust"><ShieldCheck size={15}/>{tr('已验证发布签名')}
      {actions&&!message&&<span title={r.sha256}>{tr('下载时将核对 SHA-256')}</span>}
    </div>}
    {!actions&&<div>{r.verified?tr('此版本暂不支持应用内安装。'):tr('更新信息未通过验证，已阻止下载。')}</div>}
    {actions&&<>
      {busy&&<div className="ir-release-progress">
        <progress aria-label={tr('后台下载中')} max={total} value={Math.min(t.received,total)}/>
        <span>{formatBytes(t.received)} / {formatBytes(total)}</span>
      </div>}
      <div role="status" data-update-state={t.state}>
        {message||(t.state==='idle'?tr('下载后需确认重启，素材和笔记将保留。'):'')}
      </div>
    </>}
    <div className="ir-release-actions">
      {actions&&t.state!=='installing'&&(busy?
        <button type="button" data-update-cancel disabled={locked} onClick={()=>void session.command('cancel')}>{tr('取消下载')}</button>
        :restart?
        <button type="button" className="ir-release-primary" data-update-install disabled={locked}
          onClick={()=>void session.command('install',prepare)}><RotateCw size={15}/>{tr('重启并安装')}</button>
        :<button type="button" className="ir-release-primary" data-update-download disabled={locked}
          onClick={()=>void session.command('download')}><ArrowDownToLine size={15}/>{t.state==='idle'?tr('立即更新'):tr('重试下载')}</button>)}
      {!busy&&!locked&&<>
        <button type="button" data-update-later onClick={()=>session.remind(false)}>{tr('稍后提醒')}</button>
        <button type="button" data-update-skip onClick={()=>session.remind(true)}>{tr('跳过此版本')}</button>
      </>}
    </div>
  </section>
}

// Only the workbench instance schedules background checks or progress reads.
// Dismissing the About panel leaves the host transfer running.
export function ReleaseUpdates({background=false,prepare}:{background?:boolean;prepare:PrepareUpdate}){
  const state=useSyncExternalStore(session.subscribe,session.read,session.read)
  useInterfaceLanguage()
  const {auto,latest,last,progress,working,checking,channel}=state
  const transferring=active(progress)
  const locked=working||transferring||progress.state==='installing'
  useEffect(()=>{
    if(!background)return session.panel()
    if(!auto||locked)return
    const now=Date.now()
    let deferred:ReturnType<typeof startupIdle.defer>|undefined
    const timer=window.setTimeout(()=>{
      deferred=startupIdle.defer(()=>void session.check(false))
    },Math.max(18000,Math.min(last,now)+day-now))
    return ()=>{clearTimeout(timer);deferred?.cancel()}
  },[background,auto,last,locked])
  useEffect(()=>{
    if(!background)return
    // Avoid any host read on cold launch until the workbench has painted.
    const task=startupIdle.defer(()=>{void session.identify().catch(()=>{})})
    return ()=>{task.cancel()}
  },[background])
  useEffect(()=>{
    if(background&&transferring)return visibleInterval(()=>void session.refresh(),350)
  },[background,transferring])
  const card=latest?.state==='update'&&!checking&&<ReleaseCard state={state} r={latest} prepare={prepare}/>
  if(background)return !state.panels&&state.notice&&card?
    <aside className="ir-release-notice">{card}</aside>:null
  return <section className="ir-release-controls" aria-label={tr('检查更新')}>
    <div className="ir-release-actions">
      <button type="button" data-update-check disabled={checking||!channel||locked}
        onClick={()=>void session.check(true)}><RefreshCw size={14}/>{checking?tr('正在检查…'):tr('检查更新')}</button>
      {channel&&<span>{channelLabel(channel)}</span>}
      <label><input type="checkbox" data-update-auto checked={auto} disabled={!channel}
        onChange={e=>session.automatic(e.target.checked)}/>{tr('空闲时每天检查一次')}</label>
    </div>
    {!!last&&<div className="ir-release-history" role="status">
      <span>{tr('上次检查')} · {new Date(last).toLocaleString(uiDateLocale())}</span>
      <span>{resultLabel(state)}</span>
    </div>}
    {state.failedToSave&&<div role="status">{tr('暂时无法保存更新偏好。')}</div>}
    {(state.manual||state.notice)&&card}
  </section>
}
