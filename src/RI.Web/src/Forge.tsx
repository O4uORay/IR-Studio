import { tr as ui, useInterfaceLanguage as useUiLocale } from './utils/uiLanguage.ts'
import { visibleInterval } from './utils/surfaceActivity.ts'
import {Component,type ReactNode,useLayoutEffect,useRef,useState} from 'react'
import {FolderOpen,ArrowRight,ArrowLeft,X,Images,Music2,Film,Clapperboard,UploadCloud,History} from 'lucide-react'
import {invoke} from './bridge'
import type {Asset} from './types'
import './forge.css'

type Item=Pick<Asset,'id'|'name'|'sizeBytes'>
type Result={before:number;after:number;name?:string;skip?:string;note?:string}
type Pair=Result&{left:string;right:string;width:number;height:number}
const bytes=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB'
const reason=(e:unknown)=>e instanceof Error&&/[一-龥]/.test(e.message)?e.message:ui("无法处理，请检查文件、目录权限和可用空间")
const kind=(a:Item)=>/\.(jpe?g|png|webp|heic|heif|ico|avif|bmp|tiff?)$/i.test(a.name)?"图片":
  /\.(mp3|wav|flac|aac|m4a|ogg|opus|wma|aiff?|alac)$/i.test(a.name)?"音频":
  /\.gif$/i.test(a.name)?"动图":/\.(mp4|mov|mkv|webm|avi|wmv|flv|m4v|ts|mpe?g)$/i.test(a.name)?"视频":"不支持"

const images='jpg png webp bmp tiff ico'.split(' ')
const audio='mp3 wav flac aac m4a alac ogg opus wma aiff extract'.split(' ')
const video='mp4 mkv mov webm hevc av1 remux rewrap gif frame'.split(' ')
const labels:Record<string,string>={mp4:'MP4 · H.264',mkv:'MKV · H.264',mov:'MOV · H.264',webm:'WebM · VP9 + Opus',hevc:'MP4 · HEVC',av1:'MP4 · AV1',m4a:'M4A · AAC',alac:'M4A · ALAC',ogg:'OGG · Vorbis',get remux() { return ui("MKV · 复制流") },get rewrap() { return ui("MP4 · 复制流") },get extract() { return ui("MKA · 原音轨") },get frame() { return ui("PNG · 单帧") },get gif() { return ui("GIF · 动图") }}
const defaults={quality:92,edge:0,width:0,height:0,lock:true,black:false,percent:100,same:true,rate:0,channels:0,bitrate:192,resolution:0,fps:0,crf:23,hardware:false,mute:false,start:0,seconds:6}

type Request={snapToken?:string;assets:Asset[];compress:boolean;close:()=>void}
type Row={status:string;info?:string;result?:Result}
const recent:string[]=[]
const groups=['图片','音频','视频','动图']
const icons=[Images,Music2,Film,Clapperboard]
const delta=(a:number,b:number)=>!a?'':a===b?ui("大小不变"):(b>a?ui("增加 "):ui("节省 "))+(Math.abs(b/a-1)*100).toFixed(1)+'%'
const initial=(list:Item[])=>list.map(kind).find(g=>groups.includes(g))||groups[0]

class ForgeBoundary extends Component<{children:ReactNode;close:()=>void},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(error:Error){
    console.error('格式工坊渲染异常',error)
    void invoke('forgeCancel').catch(()=>{})
  }
  render(){
    if(!this.state.failed)return this.props.children
    return <dialog className="ir-forge" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={this.props.close}>
      <div className="ff-recover"><strong>{ui("格式工坊未能正常显示")}</strong>
      <p>{ui("已停止当前队列。已保存的副本会保留，重新加载后请重新添加本地文件。")}</p>
      <button className="cs-ghost-btn" onClick={this.props.close}>{ui("返回画廊")}</button>
      <button className="cs-primary-btn" onClick={()=>this.setState({failed:false})}>{ui("重新加载")}</button></div>
    </dialog>
  }
}

export function Forge(props:Request){
  const group=useRef(initial(props.assets))
  return <ForgeBoundary close={props.close}><Workspace {...props} current={group}/></ForgeBoundary>
}

function Workspace({assets,compress,close,current,snapToken}:Request&{current:{current:string}}){
  const language = useUiLocale()

  const dialog=useRef<HTMLDialogElement>(null)
  const cancel=useRef(false)
  const [items,setItems]=useState<Item[]>(assets)
  const [group,setGroup]=useState(current.current)
  const [caps,C]=useState<string[]>()
  const [probeError,setProbeError]=useState('')
  const [folder,F]=useState('')
  const [pair,P]=useState<Pair>()
  const [msg,M]=useState('')
  const [state,S]=useState('')
  const [detail,D]=useState('')
  const [rows,R]=useState<Map<number,Row>>(new Map())
  const [mini,minimize]=useState(false)
  const [history,showHistory]=useState(false)
  const [choice,choose]=useState('')
  const [o,set]=useState({...defaults,quality:compress?78:92})
  const [shrink,smaller]=useState(compress)
  const [drag,highlight]=useState(false)
  const [stats,T]=useState({done:0,total:0})
  const busy=!!state
  const image=group===groups[0],movie=group===groups[2],animation=group===groups[3]
  const active=items.filter(a=>kind(a)===group)
  const Icon=icons[groups.indexOf(group)]||Images
  const formats=image?images:(animation?['mp4','gif','frame',...video.filter(f=>!['mp4','gif','frame','remux','rewrap'].includes(f))]:movie?[...video,...audio]:audio).filter(x=>caps?.includes(x))
  // Media tabs can mount before forgeInit replies, including gallery direct entry.
  const format=formats.includes(choice)?choice:(formats[0]??'')
  const music=audio.includes(format),gif=format==='gif',frame=format==='frame',copy=['extract','remux','rewrap'].includes(format)
  const sample=active[0]
  const failed=active.filter(a=>rows.get(a.id)?.status==='失败')
  const successes=active.flatMap(a=>{const r=rows.get(a.id)?.result;return r?.name?[r]:[]})
  const input=successes.reduce((n,r)=>n+r.before,0),output=successes.reduce((n,r)=>n+r.after,0)
  const total=active.reduce((n,a)=>n+a.sizeBytes,0)
  const skipped=active.filter(a=>rows.get(a.id)?.status==='跳过').length
  const lossy=image&&['jpg','webp'].includes(format)
  const rate=music&&['mp3','aac','m4a','opus','ogg','wma'].includes(format)
  const encode=(movie||animation)&&!music&&!copy&&!frame&&!gif
  const ready=!!format&&!!sample&&!!caps
  const leave=()=>busy?minimize(true):close()
  useLayoutEffect(()=>{
    const el=dialog.current!
    if(!mini)el.showModal()
    return ()=>el.close()
  },[mini])
  async function probe(first=false){
    C(undefined);setProbeError('')
    try{
      const values=await invoke<unknown>(first?'forgeInit':'forgeProbe')
      if(!Array.isArray(values)||values.some(v=>typeof v!=='string'))throw Error(ui("编码器检测返回异常"))
      C(values)
    }catch{C([]);setProbeError(ui("无法读取编码器列表，请重新检测。"))}
  }
  useLayoutEffect(()=>{
    let active=true
    void probe(true).then(async()=>{
      if(!snapToken||!active)return
      try{
        const list=await invoke<Item[]>('snapForge',{token:snapToken})
        if(active&&list.length)setItems(prev=>[...list,...prev])
      }catch{if(active)M(ui("截图导入失败，可从保存位置重新添加。"))}
    })
    return ()=>{active=false;cancel.current=true}
  },[])
  useLayoutEffect(()=>{
    if(!busy||image)return
    let alive=true
    const stop=visibleInterval(()=>void invoke<string>('forgeStatus').then(s=>{if(alive)D(s)}).catch(()=>{}),1000)
    return ()=>{alive=false;stop()}
  },[busy,image])
  function select(g:string){
    P(undefined);M('');showHistory(false);highlight(false)
    if(g!==group){setGroup(g);current.current=g;choose('');set({...defaults,quality:shrink?78:92});T({done:0,total:0})}
  }
  async function add(files?:File[]){
    if(busy||!caps)return
    try{
      const next=await invoke<Item[]>(files?'forgeDrop':'forgeFiles',{},files)
      if(!next.length){if(files)M(ui("请拖入支持的本地媒体文件"));return}
      select(initial(next));setItems(old=>[...old,...next])
      if(files&&next.length<files.length)M(ui("已忽略重复或不支持的文件"))
    }catch(e){M(reason(e))}
  }
  function stop(){cancel.current=true;S("正在取消");void invoke('forgeCancel').catch(()=>{})}
  function open(id?:number){void invoke('forgeOpen',id==null?{}:{id}).then(ok=>{if(!ok)M(ui("目录已失效"))}).catch(e=>M(reason(e)))}
  async function run(test:boolean,list=active){
    if(busy||!ready)return
    const form=dialog.current?.querySelector('form')
    if(!form?.checkValidity()){
      form?.querySelector('details')?.setAttribute('open','')
      form?.reportValidity()
      return
    }
    cancel.current=false;M('');D('');S(test?"正在试算":"正在导出")
    const args={...defaults,...(image?o:music?{rate:o.rate,channels:o.channels,bitrate:o.bitrate}:
      {resolution:o.resolution,fps:o.fps,crf:o.crf,mute:o.mute,hardware:o.hardware,seconds:o.seconds,start:o.start}),
      format,compress:image&&shrink,sample:test}
    try{
      if(!test)P(undefined)
      if(test){P(await invoke<Pair>('forgeItem',{...args,id:sample.id}));return}
      const next=new Map(rows)
      for(const a of list)next.set(a.id,{status:"等待中"})
      let done=0,last=0,ok=0,bad=0
      function publish(){R(new Map(next));T({done,total:list.length});last=performance.now()}
      for(const asset of list){
        if(cancel.current)break
        next.set(asset.id,{status:"处理中"})
        if(!done||performance.now()-last>125)publish()
        try{
          const r=await invoke<Result>('forgeItem',{...args,id:asset.id})
          if(r.name)ok++
          next.set(asset.id,{status:r.name?"成功":"跳过",result:r,info:r.skip||[r.name,r.note].filter(Boolean).join(' · ')})
        }catch(e){
          if(cancel.current)break
          bad++;next.set(asset.id,{status:"失败",info:reason(e)})
        }
        done++
      }
      for(const a of list)if(['等待中','处理中'].includes(next.get(a.id)?.status||''))next.set(a.id,{status:"已取消"})
      publish()
      const result=ui(cancel.current?"已取消":"处理完成")
      recent.unshift(new Date().toLocaleTimeString()+'　'+ui(group)+' → '+(labels[format]||format.toUpperCase())+'　'+result+ui("　成功 ")+ok+' / '+list.length+ui("　失败 ")+bad+ui("　跳过 ")+(done-ok-bad))
      recent.length=Math.min(20,recent.length)
      M(result)
    }catch(e){M(cancel.current?ui("已取消"):reason(e))}
    finally{S('');D('')}
  }
  type Key=keyof typeof defaults
  function change(k:Key,v:number|boolean){P(undefined);set({...o,...(k==='quality'?{same:false}:{}),[k]:v})}
  const number=(key:Key,label:string,max:number,min=0)=><label>{label}<input type="number" min={min} max={max} value={Number(o[key])||''} placeholder={ui("自动")} onChange={e=>change(key,+e.target.value)} required={min>0}/></label>
  const check=(key:Key,label:string)=><label className="ff-check"><input type="checkbox" checked={!!o[key]} onChange={e=>change(key,e.target.checked)}/> {label}</label>
  const menu=(key:Key,label:string,values:number[],text:string[]=[])=><label>{label}<select value={+o[key]} onChange={e=>change(key,+e.target.value)}>{values.map((v,i)=><option key={v} value={v}>{text[i]||v||ui("保持原值")}</option>)}</select></label>
  const presetKey=lossy?'quality':rate?'bitrate':'crf'
  const limited=['ogg','wma'].includes(format)
  const presetValues=lossy?[92,82,68]:rate?limited?[192,128]:[320,192,128]:[18,23,29]
  const presets=rate&&limited?[ui("高质量"),ui("小体积")]:[ui("高质量"),ui("均衡"),ui("小体积")]
  const hint = (image ? [
    o.same && !shrink && ui('同格式原尺寸将跳过。'),
    ['jpg','bmp'].includes(format)
      ? ui('透明区域将铺{}底。', o.black ? ui('黑') : ui('白'))
      : ui('保留透明区域。'),
    ui('不保留原图元数据。')
  ] : music ? [copy ? ui('复制首条音轨，不重新编码。') : ui('仅处理首条音轨。有损转无损无法恢复已丢失的音质。')]
    : gif ? [ui('按起点截取，最长 15 秒，最高 720p / 30 fps。')]
    : frame ? [ui('按起点提取一帧 PNG 图片。')]
    : copy ? [ui('仅限兼容的流，复制首个画面和音轨。MKV 会尝试保留字幕。')]
    : [ui('等比缩放，不自动放大。'), movie && ui('默认保留首音轨，WebM 使用 Opus，其他使用 AAC。')]
  ).filter(Boolean).join(language === 'en' ? ' ' : '')
  return <>{mini&&<button className="forge-mini cs-primary-btn" onClick={()=>minimize(false)}><Images size={15}/> {ui("格式工坊 ·")} {ui(state)||ui("已结束")} {stats.done}/{stats.total}　{ui("查看")}</button>}
  <dialog className="ir-forge" ref={dialog} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();leave()}}}
    onCancel={e=>{e.preventDefault();leave()}}
    onDragOver={e=>{e.preventDefault();e.stopPropagation();if(!busy)highlight(true)}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))highlight(false)}}
    onDrop={e=>{e.preventDefault();e.stopPropagation();highlight(false);void add(Array.from(e.dataTransfer.files))}}>
    <article>
      <header>
        <button className="cs-icon-btn" aria-label={ui("返回画廊")} title={busy?ui("返回画廊，后台继续"):ui("返回画廊")} onClick={leave}><ArrowLeft size={18}/></button>
        <strong>{ui("格式工坊")}</strong>
        <button className="cs-ghost-btn" aria-expanded={history} onClick={()=>showHistory(!history)}><History size={15}/>{ui("任务记录")}</button>
        {history&&<div className="ff-history"><b>{ui("本次启动 · 最近 20 批")}</b>{recent.length?recent.map((line,i)=><p key={i}>{line}</p>):<p>{ui("完成的批次会显示在这里")}</p>}<button onClick={()=>showHistory(false)}>{ui("收起记录")}</button></div>}
      </header>
      <nav>{groups.map((g,i)=>{const Glyph=icons[i],n=items.filter(a=>kind(a)===g).length
        return <button key={g} disabled={busy} aria-pressed={group===g} onClick={()=>select(g)}><Glyph size={16}/>{ui(g)}{!!n&&<small>{n}</small>}</button>})}</nav>
      <main>
        <section className="ff-queue">
          <button className={'ff-drop'+(drag?' over':'')+(sample?'':' empty')} disabled={busy||!caps} onClick={()=>add()}>
            <UploadCloud size={sample?20:34}/><b>{ui("添加文件")}</b><span>{ui("或拖入")}{animation?' GIF ':ui(group)}{ui("文件，支持多选")}</span>
          </button>
          {items.length>active.length&&<p>{ui("仅处理当前分类。其余")} {items.length-active.length} {ui("项不参与，其中")} {items.filter(a=>kind(a)==='不支持').length} {ui("项暂不支持。")}</p>}
          {sample&&<div className="ff-list">{active.map(a=>{
            const row=rows.get(a.id),r=row?.result
            return <div key={a.id} className="ff-file" data-status={row?.status}>
              <i><Icon size={18}/></i>
              <div><b title={a.name}>{a.name}</b><small>{bytes(r?.before??a.sizeBytes)}{r?.name&&' → '+bytes(r.after)+'　'+delta(r.before,r.after)}</small>
                {row?.info&&<small className="ff-info" title={row.info}>{row.info}</small>}</div>
              <span>{row?.status ? ui(row.status) : ui("待处理")}</span>
              {r?.name&&<button className="cs-icon-btn" title={ui("打开结果所在目录")} onClick={()=>open(a.id)}><FolderOpen size={15}/></button>}
              <button className="cs-icon-btn" disabled={busy} title={ui("移出队列")} aria-label={ui("移出列表 ")+a.name} onClick={()=>{P(undefined);setItems(items.filter(i=>i.id!==a.id))}}><X size={14}/></button>
            </div>})}</div>}
          {pair&&<div className="ff-pair">{[pair.left,pair.right].map((src,i)=><figure key={i}><img src={src}/><figcaption>{i?format.toUpperCase()+' · '+bytes(pair.after):ui("原图 · ")+bytes(pair.before)}</figcaption></figure>)}<p>{sample?.name}　{pair.width} × {pair.height}</p></div>}
        </section>
        <form onSubmit={e=>e.preventDefault()}>
          <fieldset disabled={busy}>
            <label>{ui("输出格式")}<select disabled={!format} value={format} onChange={e=>{P(undefined);choose(e.target.value);set({...o,fps:0,resolution:0,bitrate:192,crf:23,mute:false,start:0,seconds:6})}}>
              {!format&&<option value="">{caps?ui("无可用格式"):ui("检测中…")}</option>}
              {formats.map(f=><option key={f} value={f}>{movie&&audio.includes(f)?ui("提取 · "):''}{labels[f]||f.toUpperCase()}</option>)}
            </select></label>
            {!format&&caps&&<div role="alert">{probeError||ui("没有可用的编码器。请安装完整版 FFmpeg，重启 IR 后再试。")}<button type="button" className="cs-ghost-btn" onClick={()=>probe()}>{ui("重新检测")}</button></div>}
            {format&&<>
              {(lossy||rate||encode)&&<div className="ff-presets">{presets.map((p,i)=><button type="button" aria-pressed={o[presetKey]===presetValues[i]} key={p} onClick={()=>change(presetKey,presetValues[i])}>{p}</button>)}</div>}
              {lossy&&<label>{ui("质量")}　{o.quality}<input aria-label={format.toUpperCase()+ui(" 质量")} type="range" min={1} max={100} value={o.quality} onChange={e=>change('quality',+e.target.value)}/></label>}
              {rate&&menu('bitrate',ui("码率 kbps"),limited?[128,192]:[128,192,256,320])}
              {image&&<div className="ff-inline"><label className="ff-check"><input type="checkbox" checked={shrink} onChange={e=>smaller(e.target.checked)}/>{ui("仅保存变小的副本")}</label><button type="button" className="cs-ghost-btn" disabled={!sample} onClick={()=>run(true)}>{ui("试算对比")}</button></div>}
              {(encode||gif)&&menu('resolution',ui("最高分辨率"),gif?[0,480,720]:[0,480,720,1080,1440,2160],gif?[ui("默认 480p")]:[])}
              <details key={group+format}><summary>{ui("高级设置")}</summary>
                <div className="ff-grid">
                {image?<>{number('edge',ui("最长边 px"),32768)}{number('percent',ui("缩放 %"),800,1)}{number('width',ui("指定宽 px"),32768)}{number('height',ui("指定高 px"),32768)}{check('lock',ui("锁定比例"))}{['bmp','jpg'].includes(format)&&check('black',ui("改用黑底"))}{!shrink&&check('same',ui("跳过同格式原尺寸"))}<p>{ui("指定尺寸优先，锁定比例时按框内缩放。ICO 最大 256 px。")}</p></>:
                music?copy?<p>{ui("直接封装至 MKA。")}</p>:<>{format!=='opus'?menu('rate',ui("采样率 Hz"),[0,44100,48000]):<p>{ui("Opus 固定 48 kHz")}</p>}{menu('channels',ui("声道"),[0,1,2],[ui("原声道"),ui("单声道"),ui("立体声")])}</>:
                <>{(encode||gif)&&menu('fps',ui("帧率"),gif?[0,10,15,24,25,30]:[0,10,15,24,25,30,50,60],gif?[ui("默认 15")]:[])}
                {(gif||frame)?<>{number('start',ui("起点 秒"),86400)}{gif&&number('seconds',ui("时长 秒"),15,1)}</>:<>{!copy&&number('crf',ui("质量值 · 越低越清晰"),40,14)}{movie&&check('mute',ui("去除音轨"))}{['mp4','mkv','mov'].includes(format)&&check('hardware',ui("尝试硬件加速"))}</>}</>}
                </div>
              </details>
              <p>{hint}</p>
            </>}
            <div className="ff-path"><b>{ui("保存位置")}</b><button type="button" className="cs-ghost-btn" onClick={async()=>{try{F(await invoke<string>('forgeFolder')||'')}catch(e){M(reason(e))}}}><FolderOpen size={15}/>{ui("选择目录")}</button><p title={folder}>{folder||ui("各自源目录")} {ui("· 同名自动编号")}</p></div>
          </fieldset>
        </form>
      </main>
      {busy&&<progress value={stats.done} max={stats.total||1}/>}
      <footer>
        <div role="status"><b>{active.length} {ui("项")}　{bytes(total)}</b>
          <span>{ui(state)||msg} {busy&&state!=='正在试算'&&stats.done+'/'+stats.total} {busy&&detail}</span>
          {!!(successes.length+failed.length+skipped)&&<small>{ui("成功")} {successes.length}　{ui("失败")} {failed.length}　{ui("跳过")} {skipped}　{input>0&&bytes(input)+' → '+bytes(output)+'　'+delta(input,output)}</small>}
        </div>
        {busy?<><button className="cs-ghost-btn" onClick={leave}>{ui("收起")}</button><button className="cs-ghost-btn" onClick={stop}>{ui("取消处理")}</button></>:<>
          <button className="cs-ghost-btn" disabled={!items.length} onClick={()=>{setItems([]);P(undefined);R(new Map());M('')}}>{ui("清空列表")}</button>
          {!!successes.length&&<button className="cs-ghost-btn" onClick={()=>open(active.find(a=>rows.get(a.id)?.result?.name)?.id)}>{ui("打开目录")}</button>}
          {!!failed.length&&<button className="cs-ghost-btn" disabled={!ready} onClick={()=>run(false,failed)}>{ui("重试失败项")}</button>}
          <button className="cs-primary-btn" disabled={!ready} onClick={()=>run(false)}>{ui("导出副本")} <ArrowRight size={15}/></button>
        </>}
      </footer>
    </article>
  </dialog></>
}
