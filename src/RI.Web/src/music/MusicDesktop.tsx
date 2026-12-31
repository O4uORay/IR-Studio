import { resolveBundledFamily } from '../utils/fontRender.ts'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../utils/uiLanguage.ts'
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { Music2 } from 'lucide-react'
import { invoke } from '../bridge'
import { parseBilingualLyrics } from '../utils/lyricsParser'
import './music.css'

import {useIslandEnabled,useIslandMusic} from '../widgets/island/islandMusic'
type CloseMode = 'exit' | 'tray' | 'playing'
interface Options {
  visible: boolean; locked: boolean; closeMode: CloseMode; closeModeExplicit?: boolean; lines: string; font: string; followAppFont:boolean
  size: number; start: string; end: string; outline: number; shadow: number
  pendingTop: string; pendingBottom: string; stroke: string; pendingStroke: string
  weight: number; subScale: number
  opacity: number; gap: number; align: string
}
type Notice = { options: Options; background: boolean; action?: string; exitId?: number; wantsWidgetResidence?: boolean }
let options: Options | undefined
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
function interfaceFont(){
  const first=getComputedStyle(document.documentElement).getPropertyValue('--font-ui').split(',')[0].trim().replace(/["']/g,'')
  return first||'Source Han Sans VF'
}
const useOptions = () => useSyncExternalStore(subscribe, () => options)
const request = (action: string, data = {}) => invoke<Notice>('musicDesktop', { action, ...data })
let pending: Partial<Options> = {}
let timer: number | undefined
let writingLyrics: Promise<Notice> | undefined
let writingMode: Promise<Notice> | undefined
function commit() {
  window.clearTimeout(timer)
  timer = undefined
  if (!options || !Object.keys(pending).length) return
  const update = {...options,...pending}
  pending = {}
  const write = writingLyrics = request('set',{options:update})
  void write.catch(()=>{}).finally(()=>{ if (writingLyrics === write) writingLyrics = undefined })
}
const toggle = () => { commit(); void request('toggle').catch(() => {}) }

export async function flushMusicDesktopSettings() {
  commit()
  await Promise.all([writingMode, writingLyrics])
}

async function finishExit(exitId: number, prepare: () => Promise<boolean>) {
  try {
    if (await prepare()) {
      await request('confirmExit', {exitId})
      return
    }
  } catch { /* A failed save or confirmation must leave the workspace available. */ }
  await request('cancelExit', {exitId}).catch(()=>{})
}

export function useMusicDesktop(audio: RefObject<HTMLAudioElement | null>, id: number | undefined,
  title: string, artist: string, lyrics: string, showStage: () => void, showSettings: () => void, remote?: {song:{lyrics?:string};playing:boolean;seconds:number;stamp:number},
  prepareExit?: () => Promise<boolean>) {
  const exit = useRef(prepareExit)
  exit.current = prepareExit
  const stage = useRef(showStage)
  stage.current = showStage
  const settings = useRef(showSettings)
  settings.current = showSettings
  const island = useIslandEnabled()
  const enabled = useSyncExternalStore(subscribe, () => options?.visible)||island
  useEffect(() => {
    let alive = true
    const updateFont=()=>{
      if(!options?.followAppFont)return
      const font=interfaceFont()
      if(options.font===font||!/^[_\p{L}\p{N} -]{1,64}$/u.test(font))return
      options={...options,font}
      pending={...pending,font}
      commit()
    }
    const receive = (data: Notice) => {
      if (!alive || !data?.options) return
      const root = document.documentElement
      const wasHidden = root.hasAttribute('data-ir-background')
      root.toggleAttribute('data-ir-background', data.background)
      if (wasHidden !== data.background) {
        window.dispatchEvent(new Event('ir-visibility'))
        if (!data.background) audio.current?.dispatchEvent(new Event('timeupdate'))
      }
      options = { ...data.options, ...pending }
      updateFont()
      listeners.forEach(f => f())
      if (data.action === 'stage') stage.current()
      if (data.action === 'settings') {
        settings.current()
        window.dispatchEvent(new Event('ir-lyrics-settings'))
      }
      if ((data.action === 'exit' || data.action === 'close') && exit.current && typeof data.exitId === 'number') {
        void finishExit(data.exitId, exit.current)
      }
    }
    const handle = (event: Event) => receive((event as CustomEvent<Notice>).detail)
    window.addEventListener('ir-interface-font',updateFont)
    window.addEventListener('ir-music',handle)
    void request('get').then(receive).catch(() => {})
    return () => { alive = false; window.removeEventListener('ir-interface-font',updateFont); window.removeEventListener('ir-music',handle) }
  }, [audio])
  useEffect(() => {
    const el = audio.current
    if (!enabled || !el) return
    if(remote){
      const position=remote.seconds+(remote.playing?(performance.now()-remote.stamp)/1000:0)
      const parsed=parseBilingualLyrics(remote.song.lyrics??'')
      void request('sync',{track:{title,artist,lines:parsed.timed?parsed.lines:[]},clock:{position,rate:1,running:remote.playing}}).catch(()=>{})
      return
    }
    const parsed = parseBilingualLyrics(lyrics)
    const track = { title, artist, lines: parsed.timed ? parsed.lines : [] }
    let last = 0
    let stalled = el.readyState < 3
    const sync = (event?: Event) => {
      const now = performance.now()
      if (event?.type === 'timeupdate' && now - last < 5000) return
      if (event?.type === 'waiting' || event?.type === 'seeking') stalled = true
      if (event?.type === 'playing' || event?.type === 'seeked' || event?.type === 'canplay') stalled = false
      last = now
      const clock = { position: el.currentTime || 0, rate: el.playbackRate,
        running: id != null && !el.paused && !el.ended && !stalled && !el.seeking }
      void request('sync', { clock, track: event ? undefined : track }).catch(() => {})
    }
    sync()
    const events = ['playing','pause','waiting','seeking','seeked','ratechange','ended','canplay','timeupdate']
    events.forEach(name => el.addEventListener(name,sync))
    return () => events.forEach(name => el.removeEventListener(name,sync))
  }, [audio, enabled, island, id, title, artist, lyrics, remote])
}

export function useIslandTransport(session:Parameters<typeof useIslandMusic>[0],element:RefObject<HTMLAudioElement|null>){
  const visible=useSyncExternalStore(subscribe,()=>!!options?.visible)
  useIslandMusic({...session,command:(name,value)=>{
    if(name==='lyrics')toggle()
    else session.command(name,value)
  }},visible,element)
}

export function LyricsButton({ mini = false }: { mini?: boolean }) {
  useUiLocale()

  const prefs = useOptions()
  if (!prefs) return null
  const tip = prefs.visible ? ui("隐藏桌面歌词") : ui("显示桌面歌词")
  return <button type="button" data-no-drag="true" aria-label={tip} aria-pressed={prefs.visible} data-tip={tip}
    className={(mini ? 'cs-icon-btn ir-lyrics-switch' : 'cs-vms-pill-btn') + (prefs.visible ? ' active' : '')}
    onPointerDown={e=>e.stopPropagation()} onClick={e=>{ e.stopPropagation(); toggle() }}>{mini ? ui("词") : ui("桌面歌词")}</button>
}

const palettes = [
  ['杏灯','#ffe4ac','#ffa882'], ['汀兰','#cefff1','#69dacf'], ['藤月','#f0dfff','#c89aff'],
  ['暮樱','#ffe4eb','#ff89ab'], ['霜天','#e5faff','#87c4ff'], ['青竹','#f4ffd2','#94da86']
]
const reference = {start:'#1685ff',end:'#ffabb7',pendingTop:'#ececec',pendingBottom:'#ececec',
  stroke:'#16151c',pendingStroke:'#16151c',weight:400,size:38,subScale:78,gap:7,outline:0,shadow:0,opacity:100}
const fontNames:Record<string,string> = {get 'Microsoft YaHei UI'() { return ui("微软雅黑 UI") },get SimSun() { return ui("宋体") },get KaiTi() { return ui("楷体") },get SimHei() { return ui("黑体") }}
let fontRequest: Promise<string[]> | undefined
// This request changes only the close policy. Lyrics writes must not be
// allowed to overwrite the decision or silently mark an old profile explicit.
async function saveCloseMode(closeMode: CloseMode) {
  const write = writingMode = request('setCloseMode', {closeMode})
  try {
    const saved = await write
    if (saved.options.closeMode !== closeMode || !saved.options.closeModeExplicit) throw new Error('closeMode')
    options = {...(options ?? saved.options), closeMode, closeModeExplicit: true}
    listeners.forEach(fn => fn())
    return saved
  } finally {
    if (writingMode === write) writingMode = undefined
  }
}

type CloseFieldsProps = {
  mode: CloseMode
  explicit: boolean
  widgets: boolean
  busy?: boolean
  onSelect: (mode: CloseMode) => void
}
function CloseModeFields({mode, explicit, widgets, busy, onSelect}: CloseFieldsProps) {
  const choices = [
    ['exit', ui('完全退出 IR Studio'), ui('停止后台运行，同时关闭桌面组件。')],
    ['tray', ui('最小化到系统托盘'), ui('隐藏主窗口，点击托盘图标可重新打开。')],
    ['playing', ui('仅播放音乐时驻留托盘'), ui('关闭窗口时若没有音乐在播放，IR 将退出。')],
  ] as const
  return (
    <fieldset className="ir-close-options" disabled={busy}>
      <legend>{ui('关闭主窗口时')}</legend>
      {choices.map(([value, title, description]) => (
        <label key={value}>
          <input type="radio" name="ir-close-mode" value={value} checked={mode === value}
            data-tray-playing={value === 'playing' ? '' : undefined}
            onClick={mode === value && !explicit ? () => onSelect(value) : undefined}
            onChange={() => onSelect(value)} />
          <span><strong>{title}</strong><small>{description}</small></span>
        </label>
      ))}
      {widgets && <p role="status" className="ir-widget-residence">
        {mode === 'exit'
          ? explicit
            ? ui('已选择完全退出。桌面组件的保留偏好仍会保存，但不会让 IR 留在托盘。')
            : ui('为保留桌面组件，旧设置仍会让 IR 留在托盘。再次选择「完全退出 IR Studio」即可改为退出。')
          : ui('已启用保留桌面组件。有可见组件时，即使没有播放音乐，IR 也会留在托盘。')}
      </p>}
    </fieldset>
  )
}

export function GeneralCloseSettings() {
  useUiLocale()
  const p = useOptions()
  const [widgets, setWidgets] = useState(false)
  const [saving, setSaving] = useState<CloseMode>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    // Widget visibility can change without a music event. Only refresh its hint.
    void request('get').then(data => {
      if (!alive || !data?.options) return
      setWidgets(!!data.wantsWidgetResidence)
      if (!options) {
        options = data.options
        listeners.forEach(fn => fn())
      }
    }).catch(()=>{})
    return () => { alive = false }
  }, [])
  const select = async (mode: CloseMode) => {
    if (writingMode || saving) return
    setFailed(false)
    setSaving(mode)
    try {
      const saved = await saveCloseMode(mode)
      setWidgets(!!saved.wantsWidgetResidence)
    } catch { setFailed(true) }
    finally { setSaving(undefined) }
  }
  if (!p) return <p role="status">{ui('暂时无法读取关闭设置。')}</p>
  return <>
    <CloseModeFields mode={saving ?? p.closeMode} explicit={!!p.closeModeExplicit}
      widgets={widgets && !saving} busy={!!saving} onSelect={select} />
    {failed && <p role="alert">{ui('保存失败，已保留原设置')}</p>}
  </>
}

export function MusicSettings({onOpenGeneral}: {onOpenGeneral: () => void}) {
  useUiLocale()

  const [fonts,setFonts] = useState<string[]>([])
  const [filter,find]=useState('')
  const [choosing,choose]=useState(false)
  const [active,setActive] = useState(true)
  useEffect(()=>{
    fontRequest ??= invoke<string[]>('musicDesktop',{action:'fonts'})
    void fontRequest.then(setFonts).catch(()=>{fontRequest=undefined})
  },[])
  const p = useOptions()
  useEffect(() => () => commit(), [])
  if (!p) return <p>{ui("桌面音乐服务暂不可用")}</p>
  const set = (delta: Partial<Options>) => {
    options = { ...options!, ...delta }
    listeners.forEach(fn=>fn())
    pending = { ...pending, ...delta }
    if (delta.locked != null || delta.font || delta.align || delta.lines) commit()
    else if (timer == null) timer = window.setTimeout(commit,100)
  }
  const select = (name: 'lines'|'align'|'font', label: string, choices: string[][]) =>
    <label className="ir-verse-choice"><span>{label}</span><select value={p[name]} onChange={e=>set({[name]:e.target.value})}>
      {choices.map(([key,text])=><option key={key} value={key}>{text}</option>)}</select></label>
  const slider = (name: 'subScale'|'gap'|'size'|'opacity'|'outline'|'shadow', label:string,min:number,max:number) =>
    <div className="ir-slider"><label htmlFor={'verse-'+name}>{label}</label>
      <input type="number" aria-label={ui('{} · 数值',label)} min={min} max={max} key={p[name]} defaultValue={p[name]}
        onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
        onBlur={e=>{
          const el=e.currentTarget
          const n=Number.isFinite(el.valueAsNumber)?Math.round(Math.min(max,Math.max(min,el.valueAsNumber))):p[name]
          el.value=String(n)
          if(n!==p[name])set({[name]:n})
        }}/>
      <input id={'verse-'+name} type="range" min={min} max={max} value={p[name]} onChange={e=>set({[name]:Number(e.target.value)})}/>
    </div>
  const keys = active ? ['start','end','stroke'] as const : ['pendingTop','pendingBottom','pendingStroke'] as const
  const fade = (played:boolean) => 'linear-gradient(to bottom,'+(played?p.start:p.pendingTop)+','+(played?p.end:p.pendingBottom)+')'
  const ink = (played:boolean) => ({backgroundImage:fade(played),
    WebkitTextStroke:p.outline+'px '+(played?p.stroke:p.pendingStroke)})
  const displayFont = resolveBundledFamily(p.font)
  const families = [...new Set([displayFont,interfaceFont(),...Object.keys(fontNames),'Segoe UI',...fonts.map(resolveBundledFamily)])]
  const choices=families.filter(f=>(f+' '+(fontNames[f]||'')).toLowerCase().includes(filter.toLowerCase().trim()))
  const follow=()=>set({font:interfaceFont(),followAppFont:true})
  return <div className="ir-music-options">
    <div className="ir-sticky-preview"><div className="ir-verse-sample" style={{textAlign:p.align as 'center'}}>
      <div style={{fontFamily:p.followAppFont?"var(--font-ui)":displayFont,fontWeight:p.weight,fontSize:"min("+p.size*.7+"px,8.7cqw,5.5vh)",opacity:p.opacity/100,
        filter:p.shadow?'drop-shadow(0 2px '+p.shadow+'px #000)':'none'}}>
        <span style={ink(true)}>{ui("月落在")}</span><span style={ink(false)}>{ui("远山的肩上")}</span>
        {p.lines!=='one' && <small style={{marginTop:p.gap*.7,fontSize:p.subScale+'%'}}>
          <span style={ink(p.lines==='both')}>{p.lines==='both'?'Moonlight on the hills':ui("风吹过窗前的竹影")}</span></small>}
      </div>
    </div>
    </div>
    <div className="ir-verse-scroll">
    <div className="cs-setting-row">
      <strong>{ui("关闭主窗口时")}</strong>
      <button type="button" className="cs-ghost-btn" data-open-general onClick={onOpenGeneral}>{ui("前往常规设置")}</button>
    </div>
    <div className="cs-setting-row"><strong><Music2 size={14}/> {ui("桌面歌词")}</strong><div>
      <button className="cs-ghost-btn" onClick={toggle}>{p.visible?ui("隐藏"):ui("显示")}</button>
      <button className="cs-ghost-btn" onClick={()=>set({locked:!p.locked})}>{p.locked?ui("解锁"):ui("锁定穿透")}</button></div></div>
    <div className="ir-verse-head"><strong>{ui("字体与排版")}</strong>
      <button className="cs-ghost-btn" aria-pressed={p.followAppFont} data-verse-follow onClick={follow}>{ui("跟随软件")}</button></div>
    <div className="ir-verse-types">
      <div className="ir-verse-font">{ui("字体")}
        <button type="button" data-verse-family aria-expanded={choosing} onClick={()=>{find('');choose(!choosing)}}>
          <span>{fontNames[displayFont]||displayFont}</span><span aria-hidden>⌄</span></button></div>
      <label className="ir-verse-choice">{ui("字重")}<select value={p.weight} onChange={e=>set({weight:Number(e.target.value)})}>
        {[ui("细体"),ui("标准"),ui("中等"),ui("半粗"),ui("粗体"),ui("特粗")].map((name,i)=><option key={name} value={300+i*100}>{name}</option>)}
      </select></label>
      {choosing&&<div className="ir-font-menu" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();choose(false)}}}>
        <input type="search" autoFocus placeholder={ui("搜索字体")} aria-label={ui("搜索字体")} value={filter} onChange={e=>find(e.target.value)}/>
        <div>{choices.map(f=><button key={f} type="button" aria-pressed={f===displayFont}
          onClick={()=>{set({font:f,followAppFont:false});choose(false)}}>{fontNames[f]||f}</button>)}
        {!choices.length&&<span>{ui("未找到字体")}</span>}</div>
      </div>}
      {select('lines',ui("显示方式"),[['one',ui("单行原文")],['two',ui("当前句与下一句")],['both',ui("原文与翻译")]])}
      {select('align',ui("对齐"),[['left',ui("居左")],['center',ui("居中")],['right',ui("居右")]])}
    </div>
    <div className="ir-verse-head"><strong>{ui("歌词配色")}</strong>
      <button className="cs-ghost-btn" data-verse-reset onClick={()=>{set({...reference,align:'center',lines:'both',font:interfaceFont(),followAppFont:true});setActive(true);find('');choose(false)}}>{ui("恢复默认样式")}</button></div>
    <div className="ir-verse-colors">{palettes.map(([title,start,end])=><button key={title} title={ui(title)} aria-label={ui(title)}
      aria-pressed={p[keys[0]].toLowerCase()===start && p[keys[1]].toLowerCase()===end}
      style={{background:'linear-gradient('+start+','+end+')'}} onClick={()=>set({[keys[0]]:start,[keys[1]]:end})}/>)}</div>
    <div className="ir-ink-switch">
      {[true,false].map(state=><button key={String(state)} className="cs-ghost-btn" aria-pressed={state===active}
        onClick={()=>setActive(state)}><i style={{background:fade(state)}}/>{state?ui("已播放"):ui("未播放")}</button>)}

    </div>
    <div className="ir-ink-fields">{keys.map((key,i)=><label key={key}>
      {[ui("渐变上"),ui("渐变下"),ui("描边色")][i]}
      <div><input type="color" value={p[key]} onChange={e=>set({[key]:e.target.value})}/>
      <input type="text" aria-label={key+' HEX'} maxLength={7} key={p[key]} defaultValue={p[key]}
        onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
        onBlur={e=>{
          const value=e.target.value.trim().replace(/^#/,'')
          if(/^[0-9a-f]{6}$/i.test(value))set({[key]:'#'+value})
          else e.target.value=p[key]
        }}/></div></label>)}</div>
    <div className="ir-verse-ranges">{slider('size',ui("字号"),16,86)}{slider('subScale',ui("副行比例 %"),50,100)}
      {slider('gap',ui("行距"),0,30)}{slider('outline',ui("描边"),0,6)}
      {slider('shadow',ui("阴影"),0,18)}{slider('opacity',ui("不透明度 %"),25,100)}</div>
    <p>{ui("拖动歌词边缘调整大小。锁定后，悬停歌词上方即可解锁。")}</p>
    </div>
  </div>
}
