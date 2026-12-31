import {useState,type RefObject} from 'react'
import {Clapperboard,Film,ListMusic,RotateCcw,Scissors,Trash2,X,Languages,SkipForward,History} from 'lucide-react'
import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {formatDuration} from '../utils/colorAndMedia'
import {watched,removeWatched} from '../components/canvas/VideoEpisodeDrawer'
import type {useExternalSubtitle} from '../components/canvas/VideoPlayerPopovers'
import type {useVideoPlayerSession} from '../hooks/useVideoPlayerSession'
import {isTimedText,defaultStyle,type usePlaybackLab} from './usePlaybackLab'
import FontPicker from '../components/canvas/FontPicker'
import './playback.css'
import type {useVideoOutput} from './useVideoOutput'
type Props={
 output:ReturnType<typeof useVideoOutput>
 lab:ReturnType<typeof usePlaybackLab>;session:ReturnType<typeof useVideoPlayerSession>;subtitle:ReturnType<typeof useExternalSubtitle>
 video:RefObject<HTMLVideoElement|null>;jump:(path:string)=>void;close:()=>void;now:number;length:number;initial?:number
}
export function PlaybackPanel({output,lab:v,session:s,subtitle:sub,video,jump,close,now,length,initial=0}:Props){

 useInterfaceLanguage()
 const [tab,open]=useState(initial),[seen,refresh]=useState(watched),[wipe,confirm]=useState(false)
 const [filter,query]=useState('')
 const tracks=v.captions.map((tr,i)=><option key={tr.index} value={tr.index} disabled={!isTimedText(tr)}>
   {i+1} · {[tr.language,tr.title,tr.codec,isTimedText(tr)?'':ui("图像轨")].filter(Boolean).join(' / ')}
 </option>)
 const side=v.info?.sidecars.map(name=><option key={name} value={'side:'+name}>{name}</option>)
 const list=Array.from(new Set([...Object.keys(s.progressByKey).sort((a,b)=>s.progressByKey[b].updatedAt-s.progressByKey[a].updatedAt),...seen]))
  .filter(path=>path.toLowerCase().includes(filter.toLowerCase()))
 const info=v.info?.media
 const status=v.job?ui("正在准备媒体…"):''
 const [subStyle,subChange]=[v.style,v.updateStyle]
 return <section className="iv-panel iv-playback" data-playback-panel>
  <header><Clapperboard size={18}/><strong>{ui("播放工具")}</strong>
    <button title={ui("关闭")} onClick={close}><X size={16}/></button></header>
  <div className="iv-switch iv-play-tabs">{[ListMusic,Languages,SkipForward,Scissors,History].map((Icon,i)=>
   <button data-playtab={i} key={i} aria-pressed={tab===i} title={[ui("音轨"),ui("字幕"),ui("连播"),ui("片段"),ui("历史")][i]}
     onClick={()=>open(i)}><Icon size={17}/>{[ui("音轨"),ui("字幕"),ui("连播"),ui("片段"),ui("历史")][i]}</button>
  )}</div>
  {v.job&&<div role="status">{status}<button onClick={v.cancel}>{ui("取消")}</button></div>}
  {v.error&&<p role="alert">{v.error}</p>}
  <div className="iv-scroll" key={tab}>
  {tab===0&&<>
    <h4>{ui("音频输出设备")}</h4>
    <select data-audio-device disabled={output.busy} value={output.selected} onFocus={()=>void output.refresh()}
      onChange={e=>{const d=output.devices.find(d=>d.id===e.target.value);if(d)void output.select(d)}}>
      {output.devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
    <h4>{ui("当前音轨")}</h4>
    <select disabled={!!v.job} data-stream-audio value={v.selected} onChange={e=>void v.perform('audio',()=>v.pickAudio(e.target.value))}>
     <option value="original">{ui("文件默认音轨")}</option>
     {v.audio.map((tr,i)=><option value={tr.index} key={tr.index}>{i+1} · {[tr.language,tr.title,tr.codec,tr.channels+' ch'].filter(Boolean).join(' / ')}</option>)}
    </select>
    <p>{ui("所选语言和轨道序号会用于同一文件夹。额外音轨按需生成临时音频。")}</p>
    <h4>{ui("播放兼容性")}</h4>
    <p>{!info?ui("正在读取轨道…"):info.probedBy==='fallback'?ui("未找到可用 FFmpeg 与 FFprobe。"):
      [info.videoCodec,info.fps?info.fps+' fps':'',v.audio.length+ui(" 条音轨"),v.captions.length+ui(" 条内嵌字幕")].filter(Boolean).join(' · ')}</p>
    <button className="iv-line-action" data-compatible disabled={!!v.job||info?.probedBy!=='ffprobe'} onClick={()=>void v.perform('compatible',()=>v.convert(false))}>
       <Film size={15}/>{ui("创建兼容播放副本")}</button>
    <p>{ui("仅在原视频播放异常时使用，按需转为临时 H.264 副本。")}</p>
    {!!info?.chapters?.length&&<><h4>{ui("章节")}</h4>{info.chapters.map((chapter,i)=>
     <button className="iv-line-action" key={i} onClick={()=>{if(video.current)video.current.currentTime=chapter.start}}>{formatDuration(chapter.start)}　{chapter.title||i+1}</button>)}</>}
  </>}
  {tab===1&&<>
    <h4>{ui("主字幕")}</h4>
    <select data-stream-sub disabled={!!v.job||v.source?.styled} value={v.caption}
      onChange={e=>{const value=e.target.value;if(value!=='auto')void v.perform('subtitle',()=>v.pickSub(value))}}>
      <option disabled value="auto">{sub.fileName||ui("选择内嵌或外挂字幕")}</option>
      <option value="none">{ui("已关闭")}</option>{tracks}{side}
    </select>
    <h4>{ui("第二字幕")}</h4>
    <select data-stream-dual disabled={!!v.job} value={v.second?.name??'none'} onChange={e=>void v.perform('subtitle',()=>v.pickSub(e.target.value,true))}>
      <option value="none">{ui("已关闭")}</option>{tracks}{side}</select>
    <label className="iv-open-file">{ui("选择本地字幕")}
      <input type="file" accept=".vtt,.srt,.ssa,.ass" onChange={e=>{
        const file=e.target.files?.[0];if(!file)return
        void v.perform('subtitle',async()=>{if(!(await sub.loadFile(file))?.ok)throw Error(ui("字幕读取失败"))})
        e.target.value=''
      }}/></label>
    <label>{ui("字幕偏移")}<input type="range" min={-30} max={30} step={.1} value={sub.offsetSec}
        onChange={e=>sub.nudgeOffset(+e.target.value-sub.offsetSec)}/><output>{sub.offsetSec}s</output></label>
    <h4>{ui("文字样式")}<button onClick={()=>{subChange(defaultStyle);sub.resetOffset()}}><RotateCcw size={13}/></button></h4>
    <FontPicker context="subtitle" style={{fontFamily:subStyle.font,fontWeight:subStyle.weight}} sample={sub.cues[0]?.text??'IR Studio'} onPreview={()=>{}} onChange={p=>subChange({font:p.fontFamily,weight:p.fontWeight})}/>
    {(['fontSize','outline','lift','box'] as const).map((k,i)=><label key={k}>
     {[ui("字号"),ui("描边"),ui("位置"),ui("底色")][i]}
     <input type="range" min={[12,0,0,0][i]} max={[68,6,85,100][i]} value={subStyle[k]} onChange={e=>subChange({[k]:+e.target.value})}/>
     <output>{subStyle[k]}</output></label>)}
    <label>{ui("文字颜色")}<input type="color" value={subStyle.color} onChange={e=>subChange({color:e.target.value})}/></label>
    {/\.(ass|ssa)$/i.test(sub.fileName)&&!v.source?.styled&&<>
    <button data-ass-render className="iv-line-action" disabled={!!v.job} onClick={()=>void v.perform('styled',()=>v.convert(true))}>
     {ui("使用 libass 渲染样式与特效")}</button>
    <p>{ui("使用当前偏移，生成临时播放副本。耗时和磁盘占用随片长增长，字体取决于本机环境。")}</p></>}
  </>}
  {tab===2&&<>
    <h4>{ui("同目录剧集")}</h4>
    <label>{ui("自动连播")}<input type="checkbox" checked={s.autoPlayNext} onChange={e=>s.setAutoPlayNext(e.target.checked)}/></label>
    <label>{ui("列表循环")}<input type="checkbox" checked={v.rule.loop} onChange={e=>v.patch({loop:e.target.checked})}/></label>
    <label>{ui("自动跳过片头片尾")}<input type="checkbox" checked={v.rule.skip} onChange={e=>v.patch({skip:e.target.checked})}/></label>
    {(['intro','outro'] as const).map((k,i)=><div className="iv-save" key={k}>
     <span>{i?ui("片尾秒数"):ui("片头秒数")}</span><input data-skip={k} type="number" min={0} max={1800} step={.1} value={v.rule[k]}
       onChange={e=>v.patch({[k]:Math.max(0,Math.min(1800,+e.target.value))})}/>
     <button onClick={()=>v.patch({[k]:Math.min(1800,Math.round((i?length-now:now)*10)/10)})}>{ui("标记此处")}</button>
    </div>)}
    <p>{ui("片头从开头计时，片尾从结束倒推。若两者合计超过片长，将忽略跳过规则。")}</p>
  </>}
  {tab===3&&<>
    <h4>{ui("当前画面")} · {formatDuration(now)}</h4>
    <button className="iv-line-action" data-frame-prism onClick={()=>void v.perform('prism',v.frame)}>{ui("发送当前帧到 Prism")}</button>
    <button className="iv-line-action" onClick={()=>void s.captureInstantScreenshot()}>{ui("保存当前帧")}</button>
    <h4>{ui("片段范围")}</h4>
    {([v.from,v.to]).map((value,i)=><div key={i} className="iv-save">
      {i?ui("出点"):ui("入点")}<input type="number" step={.01} min={0} max={length} value={value} data-segment={i}
       onChange={e=>(i?v.setTo:v.setFrom)(+e.target.value)}/>
      <button onClick={()=>(i?v.setTo:v.setFrom)(Math.floor(now*100)/100)}>{ui("标记此处")}</button>
     </div>)}
    <button data-segment-cut className="iv-line-action" disabled={!!v.job} onClick={()=>void v.perform('clip',()=>v.segment(true))}>
      {ui("作为片段送入 Cut")}</button>
    <button className="iv-line-action" disabled={!!v.job} onClick={()=>void v.perform('clip',()=>v.segment(false))}>
      {ui("另存 MP4 片段")}</button>
    <p>{ui("另存会使用当前音轨，转为 H.264 / AAC，宽度最多 1920 像素，不含字幕。")}</p>
   </>}
  {tab===4&&<>
    <h4>{ui("观看历史")}<button disabled={!list.length} onClick={()=>{
      if(!wipe){confirm(true);return}
      s.clearAllProgress();removeWatched();refresh([]);confirm(false)
    }}>{wipe?ui("确认清空全部"):ui("清空")}</button></h4>
    <input type="search" placeholder={ui("按文件名搜索")} value={filter} onChange={e=>query(e.target.value)}/>
    {list.slice(0,500).map(path=><div className="iv-history" key={path}>
      <button title={path} onClick={()=>jump(path)}><span>{path.split(/[\\/]/).at(-1)}</span>
       <small>{seen.includes(path)?ui("已看完"):formatDuration(s.progressByKey[path]?.positionSec||0)}</small></button>
      <button aria-label={ui("删除记录")} onClick={()=>{s.clearProgressFor(path);removeWatched(path);refresh(watched())}}><Trash2 size={13}/></button>
    </div>)}
    {!list.length&&<p>{ui("暂无记录")}</p>}
  </>}
  {!!v.source&&<button data-stream-reset className="iv-line-action" onClick={()=>v.changeStream()}>{ui("返回原视频")}</button>}
  </div>
 </section>
}
