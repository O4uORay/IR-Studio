import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useState} from 'react'
import {Download,Video,AudioLines,Settings2,X} from 'lucide-react'
import {durationOf,type Sequence} from './types'
import {formatTimecode} from '../../../utils/srtSubtitles'
import {defaults,profiles,videoCodecs,isAudio,exportPlan,selectedRange,type OutputFormat,type VideoCodec,type ExportSettings,type CutRange} from './exportSettings'
import {proxyStatus,clearMediaProxies,type ProxyStatus} from './media'
import './export-panel.css'

type Props={seq:Sequence;selected:string[];workArea?:CutRange|null;onCancel:()=>void;onExport:(options:ExportSettings)=>void}
export default function ExportPanel({seq,selected,workArea,onCancel,onExport}:Props){
  const [o,set]=useState(()=>defaults(seq,seq.clips.some(c=>c.kind!=='audio')?'mp4':'wav'))
  const [cache,report]=useState<ProxyStatus>()
  const [status,error]=useState('')
  const [scope,scopeTo]=useState('all')
  useEffect(()=>{let alive=true;void proxyStatus().then(x=>{if(alive&&x)report(x)}).catch(()=>{});return()=>{alive=false}},[])
  const selection=selectedRange(seq,selected)
  const range=scope==='work'?workArea:scope==='selection'||scope==='selected-audio'?selection:{start:0,end:durationOf(seq)}
  const format=o.format,profile=profiles[format],audioOnly=isAudio(format)
  const settings={...o,range:range??o.range,onlyClipIds:scope==='selected-audio'&&isAudio(o.format)?seq.clips.filter(c=>selected.includes(c.id)).map(c=>c.id):undefined}
  let plan:ReturnType<typeof exportPlan>|undefined,problem=''
  try{plan=exportPlan(seq,settings)}catch(e){problem=(e as Error).message}
  function change(patch:Partial<ExportSettings>){set(old=>({...old,...patch}))}
  function select(f:OutputFormat){if(!isAudio(f)&&scope==='selected-audio')scopeTo('selection');set({...defaults(seq,f),range:o.range})}
  const codecs=profile.codecs as readonly VideoCodec[]
  const lossless=profile.sound.includes('PCM')||profile.sound.includes('FLAC')
  const scaleChoices=[...new Set([1,.5,.25,2,720/Math.max(seq.width,seq.height),1280/Math.max(seq.width,seq.height),1920/Math.max(seq.width,seq.height),3840/Math.max(seq.width,seq.height),o.scale])]
    .filter(s=>s<=8&&s*Math.max(seq.width,seq.height)<=8192).sort((a,b)=>b-a)
  const scales=Array.from(new Map(scaleChoices.map(k=>[Math.round(seq.width*k/2)*2+' × '+Math.round(seq.height*k/2)*2,k])).entries())
  const canAudio=!!profile.sound
  return <div className="cut-export-panel">
    <header><h2>{ui("导出序列")}</h2><button title={ui("关闭")} onClick={onCancel}><X size={16}/></button></header>
    <div className="ce-pick">
      <button aria-pressed={!audioOnly} onClick={()=>select('mp4')}><Video size={15}/>{ui("视频与图像")}</button>
      <button aria-pressed={audioOnly} onClick={()=>select('wav')}><AudioLines size={15}/>{ui("仅音频")}</button>
    </div>
    <div className="ce-info">{seq.name}　·　{plan?formatTimecode(plan.end-plan.start):'—'}{plan&&!audioOnly?'　·　'+plan.frames+ui(" 帧"):''}</div>
    <label>{ui("格式")}<select aria-label={ui("导出格式")} value={format} onChange={e=>select(e.target.value as OutputFormat)}>
      {([ui("视频与图像"),ui("音频")] as const).map((label,index)=><optgroup key={label} label={label}>
        {(Object.keys(profiles) as OutputFormat[]).filter(f=>isAudio(f)===!!index).map(f=><option key={f} value={f}>{ui(profiles[f].title)}</option>)}
      </optgroup>)}
    </select></label>
    <label>{ui("范围")}<select aria-label={ui("导出范围")} value={scope} onChange={e=>scopeTo(e.target.value)}>
      <option value="all">{ui("整个序列")}</option>
      <option value="work" disabled={!workArea||workArea.end<=workArea.start}>{ui("工作区")}</option>
      <option value="selection" disabled={!selection}>{ui("选中片段所在时段 · 全轨合成")}</option>
      {audioOnly&&<option value="selected-audio" disabled={!seq.clips.some(c=>selected.includes(c.id)&&(c.kind==='audio'||c.kind==='video'))}>{ui('仅选中片段的声音')}</option>}
    </select></label>
    {range&&scope!=='all'&&<small>{ui('从')} {formatTimecode(plan?.start??range.start)} {ui("到")} {formatTimecode(plan?.end??range.end)}</small>}
    {!audioOnly&&<>
      <label>{ui("视频编码")}<select aria-label={ui("视频编码")} value={o.codec} onChange={e=>change({codec:e.target.value as VideoCodec})}>
        {codecs.map(c=><option key={c} value={c}>{ui(videoCodecs[c])}</option>)}
      </select></label>
      <label>{ui("输出尺寸")}<select aria-label={ui("输出尺寸")} value={o.scale} onChange={e=>change({scale:Number(e.target.value)})}>
        {scales.map(([label,k])=><option key={k} value={k}>{label}{k===1?ui(" · 序列尺寸"):''}</option>)}
      </select></label>
      <label>{ui("帧率")}<select aria-label={ui("输出帧率")} value={o.fps} onChange={e=>change({fps:Number(e.target.value)})}>
        {Array.from(new Set([seq.fps,12,15,23.976,24,25,29.97,30,50,59.94,60])).map(fps=><option key={fps} value={fps}>{fps} fps{fps===seq.fps?ui(" · 跟随序列"):''}</option>)}
      </select></label>
      {['h264','hevc','vp9'].includes(o.codec)&&<label>{ui("画质")}<select aria-label={ui("画质")} value={o.quality} onChange={e=>change({quality:+e.target.value})}>
        <option value={14}>{ui("精细 · CRF 14")}</option><option value={18}>{ui("高 · CRF 18")}</option><option value={23}>{ui("平衡 · CRF 23")}</option><option value={28}>{ui("节省空间 · CRF 28")}</option>
      </select></label>}
      {plan?.alpha&&<p>{ui("保留画面透明区域")}{format==='png'?ui("。选择文件名后，将输出到新建的同名 -frames 文件夹。"):ui("，适合后期合成。")}</p>}
      {canAudio&&<label className="ce-check"><input type="checkbox" checked={!o.mute} onChange={e=>change({mute:!e.target.checked})}/>{ui("包含音频 ·")} {ui(profile.sound)}</label>}
    </>}
    {canAudio&&!o.mute&&<>
      <label>{ui("采样率")}<select aria-label={ui("采样率")} value={o.sampleRate} onChange={e=>change({sampleRate:+e.target.value})}>
        {profile.sound!=='Opus'&&<option value={44100}>44.1 kHz</option>}<option value={48000}>48 kHz</option>{lossless&&<option value={96000}>96 kHz</option>}
      </select></label>
      <label>{ui("声道")}<select aria-label={ui("声道")} value={o.channels} onChange={e=>change({channels:+e.target.value})}><option value={2}>{ui("立体声")}</option><option value={1}>{ui("单声道")}</option></select></label>
      {!lossless&&<label>{format==='ogg'?ui("质量目标"):ui("音频码率")}<select aria-label={ui("音频码率")} value={o.bitrate} onChange={e=>change({bitrate:+e.target.value})}>
        {(format==='ogg'?[96,192,256]:[64,96,128,160,192,256,320]).map(k=><option key={k} value={k}>{k} kbps</option>)}
      </select></label>}
    </>}
    {cache&&<details className="ce-cache"><summary><Settings2 size={12}/>{ui("兼容缓存 ·")} {(cache.bytes/1048576).toFixed(1)} MB</summary>
      <p>{ui("仅在浏览器无法解码时创建本机兼容副本，上限")} {cache.limit/1073741824} {ui("GiB。清理后需要时会重建。")}</p>
      <button disabled={!cache.files} onClick={()=>void clearMediaProxies().then(x=>{report(x);error('')}).catch(e=>error(String(e)))}>{ui("清理副本")}</button>
    </details>}
    {(status||problem)&&<p role="alert">{problem||status}</p>}
    <footer><button onClick={onCancel}>{ui("取消")}</button><button className="cut-cta" data-cut-render disabled={!plan||!range} onClick={()=>onExport(settings)}><Download/>{ui("选择位置并导出")}</button></footer>
  </div>
}
