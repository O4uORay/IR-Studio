import { useCallback, useEffect, useState } from 'react'
import { invoke } from '../../bridge'
import {uiDateLocale, tr as localLabel, useInterfaceLanguage } from '../../utils/uiLanguage'
import './local-diagnostics.css'

type Report = {
  id:string; atUtc:string; version:string; build:string; signal:string; area:string; os:string
  runtime:string; renderer:string; uptimeSeconds:number; workingSetMB:number; eventCodes:string[]; stackTokens:number[]
}
type State = { pending?: Report | null; reports:Report[] }
const rpc = <T = State,>(action:string,id?:string) => invoke<T>('localDiagnostics',{action,id})
const causes:Record<string,[string,string]>={
  Interrupted:['上次退出原因不明，可能与强制结束或断电有关','Previous exit was incomplete. The cause is unknown.'],
  ManagedCrash:['程序异常退出','Unexpected application exception'],
  Startup:['工作台未完成启动','Startup did not complete'],
  FirstFrame:['首屏未通过显示检查','First frame did not pass the display check'],
  RendererExit:['渲染进程退出','Renderer process exited'],
  BrowserExit:['浏览器进程退出','Browser process exited'],
  RendererSlow:['渲染进程响应较慢','Slow renderer response'],
  HostSlow:['主窗口响应延迟，可能仍在处理任务','Delayed window response, possibly still working'],
  Storage:['文件或磁盘操作未完成','File or disk operation failed'],
  Database:['数据库操作未完成','Database operation failed'],
  Module:['功能操作未完成','Operation failed'],
  WebError:['界面运行异常','Interface error'],
  Manual:['手动报告','Manual report']
}
const areas:Record<string,string>={App:'应用',Workspace:'工作台',Library:'图库',Drawing:'画册',Notebook:'笔记本',Media:'媒体',Phone:'手机',Storage:'存储'}
function title(r:Report,en:boolean){
  const label=causes[r.signal]
  const area=areas[r.area]
  return (label ? en ? label[1] : localLabel(label[0]) : r.signal)+' · '+(en||!area ? r.area : localLabel(area))
}

function ReportDetail({report:r}:{report:Report}) {
  const en=useInterfaceLanguage()==='en'
  const [status,setStatus]=useState('')
  async function copy(){
    try {
      const result=await rpc<{copied:boolean}>('copy',r.id)
      if(result.copied){setStatus(en?'ZIP copied. Paste it into a conversation you trust.':localLabel('已复制 ZIP，可粘贴到你信任的会话中。'));return}
    } catch { /* Offer the same safe fallback for a locked clipboard. */ }
    setStatus(en?'Could not copy. Open the folder and choose the matching ZIP.':localLabel('无法复制，请打开目录，按编号选择 ZIP 文件。'))
  }
  return <div className="ir-diag-detail">
    <p>{en?'Review before sharing. The ZIP contains only the report below.':localLabel('分享前请核对内容，ZIP 内仅含下方报告。')}</p>
    <code>IR-Report-{r.id}.zip</code>
    <pre tabIndex={0}>{JSON.stringify(r,null,2)}</pre>
    <div className="ir-diag-controls">
      <button type="button" className="cs-ghost-btn" onClick={()=>void copy()}>{en?'Copy ZIP file':localLabel('复制 ZIP 文件')}</button>
      <button type="button" className="cs-ghost-btn" onClick={()=>void rpc('folder').catch(()=>setStatus(en?'Folder unavailable':localLabel('目录不可用')))}>{en?'Open report folder':localLabel('打开报告目录')}</button>
    </div>
    <div role="status">{status}</div>
  </div>
}

export function LocalDiagnostics() {
  const en=useInterfaceLanguage()==='en'
  const [state,setState]=useState<State>()
  const [fault,setFault]=useState(false)
  const [selected,setSelected]=useState('')
  const [busy,setBusy]=useState(false)
  const [confirm,ask]=useState(false)
  const refresh=useCallback(async()=>{
    setBusy(true)
    try {setState(await rpc('status'));setFault(false)} catch {setFault(true)}
    finally {setBusy(false)}
  },[])
  useEffect(()=>{void refresh()},[refresh])
  async function run(action:'generate'|'clear'){
    setBusy(true);ask(false)
    try{
      if(action==='generate'){
        const r=await rpc<{id:string;state:State}>('generate')
        setState(r.state);setSelected(r.id)
      }else{setState(await rpc('clear'));setSelected('');window.dispatchEvent(new Event('ir-diagnostics-cleared'))}
      setFault(false)
    }catch{setFault(true)}
    finally{setBusy(false)}
  }
  return <section className="ir-local-diag" data-local-diagnostics="">
    <strong>{en?'Local diagnostics':localLabel('本地故障诊断')}</strong>
    <p>{en?'No automatic uploads. Reports contain version, timestamps, event codes and runtime details. Stored locally for up to 7 days, at most 10 reports.':localLabel('不自动上传。仅记录版本、时间、事件代码及运行环境。报告保留在本机，最多 7 天、10 份。')}</p>
    <div className="ir-diag-controls">
      <button type="button" className="cs-ghost-btn" disabled={busy} onClick={()=>void run('generate')}>{en?'Generate report':localLabel('生成诊断报告')}</button>
      <button type="button" className="cs-ghost-btn" disabled={busy} onClick={()=>void refresh()}>{en?'Refresh':localLabel('刷新')}</button>
      {!!state?.reports.length&&<button type="button" className="cs-ghost-btn" disabled={busy} onClick={()=>ask(true)}>{en?'Clear reports':localLabel('清理报告')}</button>}
    </div>
    {confirm&&<div className="ir-diag-controls">{en?'Remove all local diagnostic reports?':localLabel('清理本机的全部诊断报告？')}
      <button type="button" className="cs-ghost-btn" onClick={()=>ask(false)}>{en?'Cancel':localLabel('取消')}</button>
      <button type="button" className="cs-ghost-btn" onClick={()=>void run('clear')}>{en?'Clear':localLabel('清理')}</button>
    </div>}
    {fault&&<p role="status">{en?'Diagnostics unavailable. Check disk space and permissions.':localLabel('诊断不可用，请检查磁盘空间和目录权限。')}</p>}
    {state?.reports.map(r=><div key={r.id} className="ir-diag-record">
      <button className="ir-diag-summary" type="button" aria-expanded={selected===r.id} onClick={()=>setSelected(selected===r.id?'':r.id)}>
        <span>{title(r,en)}</span><time>{new Date(r.atUtc).toLocaleString(uiDateLocale())}</time>
      </button>
      {selected===r.id&&<ReportDetail report={r}/>}
    </div>)}
  </section>
}

export function DiagnosticsNotice(){
  const en=useInterfaceLanguage()==='en'
  const [pending,setPending]=useState<Report|null>(null)
  const [details,show]=useState(false)
  useEffect(()=>{
    if(!window.chrome?.webview)return
    let active=true, last=0
    const cleared=()=>{setPending(null);show(false)}
    const report=()=>{if(Date.now()-last>60000){last=Date.now();void rpc('webError').catch(()=>{})}}
    // No messages, stack strings, URLs, event payloads, or rejected values cross this boundary.
    const timer=window.setTimeout(()=>void rpc('status').then(r=>{if(active&&r.pending)setPending(r.pending)}).catch(()=>{}),900)
    window.addEventListener('error',report)
    window.addEventListener('unhandledrejection',report)
    window.addEventListener('ir-diagnostics-cleared',cleared)
    return ()=>{
      active=false;window.clearTimeout(timer)
      window.removeEventListener('error',report)
      window.removeEventListener('unhandledrejection',report)
      window.removeEventListener('ir-diagnostics-cleared',cleared)
    }
  },[])
  if(!pending)return null
  const close=()=>{void rpc('ack',pending.id).catch(()=>{});setPending(null)}
  return <aside className="ir-diagnostics-notice" role="region" aria-label={en?'Previous session':localLabel('上次运行')}>
    <strong>{en?'Previous session':localLabel('上次运行')}</strong>
    <p>{title(pending,en)}</p>
    <div className="ir-diag-controls">
      {!details&&<button type="button" className="cs-ghost-btn" onClick={()=>show(true)}>{en?'Review report':localLabel('查看报告')}</button>}
      <button type="button" className="cs-ghost-btn" onClick={close}>{details?(en?'Close':localLabel('关闭')):(en?'Dismiss':localLabel('忽略'))}</button>
    </div>
    {details&&<ReportDetail report={pending}/>}
  </aside>
}
