import { useState, useSyncExternalStore } from 'react'
import { ChevronRight, Download, FileArchive, Pause, Play } from 'lucide-react'
import { invoke } from '../../bridge'
import { formatBytes } from '../../utils/formatBytes'
import { tr as ui, useInterfaceLanguage } from '../../utils/uiLanguage'
import { OpenPolicy } from '../../viewer/OpenPolicy'
import {
  createMediaSettings, mediaActive, mediaPercent,
  type MediaAction, type MediaProgress, type MediaStatus,
} from './mediaSettings.ts'
import './media-settings.css'

const media=createMediaSettings({
  status:(action,previous)=>invoke<MediaStatus|null>('mediaComponent',{action,previous}),
  progress:()=>invoke<MediaProgress>('mediaComponent',{action:'progress'}),
  cancel:()=>invoke<boolean>('mediaComponent',{action:'cancel'}),
})
const archiveName='ffmpeg-9.1-essentials_build.zip'

function timeRemaining(seconds:number|null){
  if(seconds==null||!Number.isFinite(seconds)||seconds<0)return ui('正在估算剩余时间…')
  const rounded=Math.ceil(seconds)
  return rounded>=60 ? ui('预计还需 {} 分 {} 秒',Math.floor(rounded/60),rounded%60) : ui('预计还需 {} 秒',rounded)
}

function MediaTools({en}:{en:boolean}){
  const {info,pending,progress,stopping,error,unavailable,transferFailed}=useSyncExternalStore(media.subscribe,media.read,media.read)
  const busy=!!pending||mediaActive(progress)
  const preparing=pending==='install'||pending==='archive'
  const phase=mediaActive(progress) ? progress!.phase : preparing ? 'preparing' :
    transferFailed ? 'failed' : progress?.phase??'idle'
  const showTransfer=phase==='transferring'||phase==='paused'||phase==='checking'
  const percent=progress?mediaPercent(progress):undefined
  const label=phase==='transferring'?ui('后台下载中'):phase==='checking'?ui('正在校验媒体组件…'):
    phase==='preparing'?ui('正在准备媒体组件…'):phase==='paused'?ui('下载已暂停'):
    phase==='failed'?ui('媒体组件安装未完成。请重试下载、导入离线 ZIP 或指定可信目录。'):
    phase==='completed'&&info?.available?ui('媒体组件已就绪'):''
  const button=(action:MediaAction,text:string)=>
    <button type="button" data-media-action={action} disabled={busy} onClick={()=>void media.run(action)}>{text}</button>

  return <>
    <p>{info?.version??(pending==='scan'?ui('正在处理…'):ui('尚未检测到兼容的 FFmpeg 和 FFprobe'))}</p>
    {info?.ffmpegPath&&<small className="ir-media-path">{info.ffmpegPath}</small>}
    <section className="ir-media-download" data-media-phase={phase}>
      <div className="ir-media-actions">
        {phase==='transferring'&&pending!=='archive'
          ? <button type="button" data-media-action="cancel" disabled={stopping} onClick={()=>void media.pause()}>
              <Pause size={14}/>{stopping?ui('正在暂停…'):ui('暂停下载')}
            </button>
          : <button type="button" data-media-action="install" disabled={busy} onClick={()=>void media.run('install')}>
              {phase==='paused'?<Play size={14}/>:<Download size={14}/>}
              {phase==='paused'?ui('继续下载'):phase==='failed'?ui('重试下载'):info?.managed?ui('修复 · 119 MB'):ui('下载并安装 · 119 MB')}
            </button>}
        <button type="button" data-media-action="archive" disabled={busy} onClick={()=>void media.run('archive')}>
          <FileArchive size={14}/>{ui('导入离线 ZIP')}
        </button>
      </div>
      <div role="status" className="ir-media-state">{label}</div>
      {showTransfer&&progress&&<>
        <progress aria-label={label} max={100} value={phase==='checking'?undefined:percent}/>
        <div className="ir-media-metrics">
          <span>{formatBytes(progress.bytes)}{progress.total>0&&' / '+formatBytes(progress.total)}</span>
          {percent!=null&&phase!=='checking'&&<b>{percent}%</b>}
          {phase==='transferring'&&<>
            <span data-media-speed>{progress.speed>0?formatBytes(Math.round(progress.speed))+'/s':ui('正在计算速度…')}</span>
            <span data-media-eta>{timeRemaining(progress.secondsLeft)}</span>
            {progress.parallel&&<span>{ui('分段下载')}</span>}
            {progress.attempt>1&&<span>{ui('第 {} 次尝试',progress.attempt)}</span>}
          </>}
        </div>
      </>}
      <small>{phase==='transferring'?ui('可以关闭设置，下载将在后台继续。'):
        ui('仅接受 {}，导入前会校验压缩包和程序文件。',archiveName)}</small>
      {unavailable&&<small role="status">{ui('暂时无法读取下载进度。')}</small>}
    </section>
    <div className="ir-signed-links">
      {button('scan',ui('重新检测'))}{button('select',ui('指定可信目录'))}{button('reset',ui('自动查找'))}
      {info?.managed&&button('remove',ui('移除 IR 下载的组件'))}
    </div>
    {info&&<OpenPolicy en={en}/>}
    <p>{ui('注册打开方式和右键菜单后，可在 Windows 中分别指定图片、视频和音乐的默认应用。')}</p>
    {info?.previousRegistration&&<p style={{overflowWrap:'anywhere'}}>
      {ui('另一份 IR 已注册。接管后，原来交给 IR 打开的文件和右键菜单会使用当前版本。其他应用的默认设置不变。')}
      <br/><small>{info.previousRegistration}</small>
    </p>}
    {!!info?.choices?.length&&<p>{ui('已在系统中选择的格式')} · {info.choices.join(' · ')}</p>}
    <div className="ir-signed-links">
      {info?.registered?button('unregister',ui('取消注册')):
        info?.previousRegistration?button('transfer',ui('接管旧版打开方式')):button('register',ui('注册打开方式'))}
      {button('defaults',ui('管理默认应用'))}
    </div>
    <p role="status">{pending&&!preparing?ui('正在处理…'):error}</p>
  </>
}

export function IntegrationSettings({en}:{en:boolean}){
  useInterfaceLanguage()
  const [open,setOpen]=useState(false)
  return <details data-media-settings onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={15}/>{ui('音视频组件与 Windows 集成')}</summary>
    {open&&<MediaTools en={en}/>}
  </details>
}
