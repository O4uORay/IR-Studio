import {OpenPolicy} from '../../viewer/OpenPolicy'
import {useState} from 'react'
import {ChevronRight} from 'lucide-react'
import {invoke} from '../../bridge'

type MediaStatus={previousRegistration?:string;choices?:string[];available:boolean;registered:boolean;managed:boolean;version?:string;ffmpegPath?:string}
export function IntegrationSettings({en}:{en:boolean}){
  const [info,set]=useState<MediaStatus>()
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  async function run(action:string){
    if(busy)return
    wait(true);fail('')
    try{
      const result=await invoke<MediaStatus>('mediaComponent',{action,previous:action==='transfer'?info?.previousRegistration:undefined})
      if(result)set(result)
    }catch(e){fail(String(e))}
    finally{wait(false)}
  }
  const button=(action:string,zh:string,english:string)=><button type="button" disabled={busy} onClick={()=>void run(action)}>{en?english:zh}</button>
  return <details onToggle={e=>{if(e.currentTarget.open&&!info)void run('scan')}}>
    <summary><ChevronRight size={15}/>{en?'Media tools & Windows integration':'音视频组件与 Windows 集成'}</summary>
    <p>{info?.version??(en?'FFmpeg + FFprobe · not detected':'尚未检测到兼容的 FFmpeg 和 FFprobe')}</p>
    <small style={{overflowWrap:'anywhere'}}>{info?.ffmpegPath}</small>
    <div className="ir-signed-links">
      {button('scan','重新检测','Scan')}{button('select','指定可信目录','Choose trusted folder')}{button('reset','自动查找','Auto')}
      {button('install',info?.managed?'修复 · 119 MB':'下载并安装 · 119 MB','Download / repair · 119 MB')}
      {info?.managed&&button('remove','移除 IR 下载的组件','Remove IR download')}
    </div>
    {info&&<OpenPolicy en={en}/>}
    <p>{en?'IR can register Open with and context menus. Choose each default in Windows.':'注册打开方式和右键菜单后，可在 Windows 中分别指定图片、视频和音乐的默认应用。'}</p>
    {info?.previousRegistration&&<p style={{overflowWrap:'anywhere'}}>
      {en?'Another IR copy is registered. Switch its Open with and file menus to this copy. Your Windows defaults stay unchanged.':
        '另一份 IR 已注册。接管后，原来交给 IR 打开的文件和右键菜单会使用当前版本。其他应用的默认设置不变。'}
      <br/><small>{info.previousRegistration}</small>
    </p>}
    {!!info?.choices?.length&&<p>{en?'Selected defaults':'已在系统中选择的格式'} · {info.choices.join(' · ')}</p>}
    <div className="ir-signed-links">
      {info?.registered?button('unregister','取消注册','Unregister'):
        info?.previousRegistration?button('transfer','接管旧版打开方式','Switch to this copy'):button('register','注册打开方式','Register')}
      {button('defaults','管理默认应用','Default apps')}
    </div>
    <p role="status">{busy?(en?'Working…':'正在处理…'):error}</p>
  </details>
}
