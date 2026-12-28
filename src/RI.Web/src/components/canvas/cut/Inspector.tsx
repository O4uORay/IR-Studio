import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignCenter, AlignLeft, AlignRight, Bold, ChevronRight, Diamond, Italic,
  LockKeyhole, MousePointer2, Scissors, X, AlignStartVertical, AlignCenterVertical, AlignEndVertical,
  AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, SlidersHorizontal
} from 'lucide-react'
import { BLEND_MODE_OPTIONS, TEXT_STYLE_PRESETS, type TextLayerStyle } from '../../../utils/creativeLayers'
import type { SubtitleCue, SubtitleTrackStyle } from '../../../utils/srtSubtitles'
import { evaluate, setValue } from './automation'
import { kindNames } from './project'
import { clamp, frame, type Clip, type CutProps, type Transition, type Value, type Sequence } from './types'
import { Animated, Color, InspectorContext, Numeric, Param, reveal, Row, Section, Tint, useEditor } from './InspectorControls'
import InspectorEffects from './InspectorEffects'
import FontPicker, {type FontPatch} from '../FontPicker'
import {weightOf} from '../../../utils/fontRender'
import '../../../styles/image-editor.css'
import './inspector.css'

import { bounds, transform } from './render'
import { withClip } from './timelineOps'
import './InspectorPanels.css'
const transitions: [Transition, string][] = [
  ['fade','透明度渐变'],['black','淡黑'],['white','淡白'],['dissolve','交叉溶解'],['push','推移']
]

type TypefaceStyle={fontFamily:string;fontWeight?:number;bold:boolean;italic?:boolean}
function boldStyle(style:TypefaceStyle){
  return weightOf(style)>=600
}
function boldChange(bold:boolean){return {bold,fontWeight:bold?700:400}}

// One immutable change for family, weight and bold. Old clips can have no
// fontWeight field at all. Keep any independently animated text attributes.
function styledClip(clip:Clip,local:number,patch:Partial<TextLayerStyle>){
  const applied=patch.bold!==undefined&&patch.fontWeight===undefined?{...patch,...boldChange(patch.bold)}:patch
  let next=clip
  const plain:Partial<TextLayerStyle>={}
  for(const [key,value] of Object.entries(applied)){
    const path='text.'+key
    if(value===undefined)continue
    if(typeof value!=='boolean'&&clip.keys[path]?.length)next=setValue(next,path,local,value)
    else Object.assign(plain,{[key]:value})
  }
  return {...next,text:{...next.text,...plain}}
}

type PickerProps={
  api:CutProps;owner:string;context:'cut'|'subtitle';style:TypefaceStyle;sample:string
  locked:boolean;apply:(patch:FontPatch)=>Sequence
}
function Typeface(props:PickerProps){
  const {api,owner,context,style,sample,locked}=props
  const current=useRef<PickerProps|null>(null)
  const previewing=useRef(false)
  useLayoutEffect(()=>{current.current=props})
  useLayoutEffect(()=>()=>{
    const last=current.current
    current.current=null
    if(previewing.current)last?.api.previewDraft?.(null)
    previewing.current=false
  },[api.seq.id,owner,locked])
  // A late callback from an unmounted picker cannot write a former clip
  // back into the active sequence. A cancelled hover leaves history untouched.
  const change=useCallback((patch:FontPatch|null,commit:boolean)=>{
    const p=current.current
    if(!p)return
    if(previewing.current&&(!patch||commit||p.locked)){
      p.api.previewDraft?.(null);previewing.current=false
    }
    if(!patch||p.locked||p.api.selected[0]!==p.owner)return
    if(commit){
      if(patch.fontFamily===p.style.fontFamily&&patch.fontWeight===weightOf(p.style)&&patch.bold===p.style.bold)return
      p.api.commit(p.apply(patch))
    }else{
      previewing.current=true
      p.api.previewDraft?.(p.apply(patch))
    }
  },[])
  const onPreview=useCallback((patch:FontPatch|null)=>change(patch,false),[change])
  const onChange=useCallback((patch:FontPatch)=>change(patch,true),[change])
  return <FontPicker context={context} disabled={locked} style={style} sample={sample}
    onPreview={onPreview} onChange={onChange}/>
}

function SubtitleControls({ api, cue }: { api:CutProps; cue:SubtitleCue }) {
  const { seq, commit } = api
  const style = seq.subStyle
  const prevEnd = Math.max(0,...seq.subtitles.filter(c => c.endSec <= cue.startSec).map(c => c.endSec))
  const nextStart = Math.min(86400,...seq.subtitles.filter(c => c.startSec >= cue.endSec).map(c => c.startSec))
  function edit(patch:Partial<SubtitleCue>) {
    commit({ ...seq, subtitles:seq.subtitles.map(c => c.id === cue.id ? { ...c,...patch } : c) }, cue.id + Object.keys(patch)[0])
  }
  function format(patch:Partial<SubtitleTrackStyle>) {
    commit({ ...seq, subStyle:{ ...style,...patch } }, 'subStyle.' + Object.keys(patch)[0])
  }
  return <>
    <div className="ci-tabs"><strong>{ui("字幕")}</strong>{seq.subLocked && <LockKeyhole size={13}/>}</div>
    <fieldset className="ci-scroll" disabled={seq.subLocked}>
      <Section label={ui("字幕内容")}>
        <textarea data-cut-text rows={3} value={cue.text} aria-label={ui("字幕内容")} onChange={e => edit({ text:e.target.value })}/>
        <div className="ci-pair">
          <span>{ui("起")}</span><Numeric label={ui("字幕开始时间")} min={prevEnd} max={cue.endSec - .001} step={.001} suffix="s"
            value={cue.startSec} update={startSec => edit({ startSec })}/>
          <span>{ui("止")}</span><Numeric label={ui("字幕结束时间")} min={cue.startSec + .001} max={nextStart} step={.001} suffix="s"
            value={cue.endSec} update={endSec => edit({ endSec })}/>
        </div>
      </Section>
      <Section label={ui("字幕轨样式")}>
        <Typeface key={seq.id+cue.id+seq.subLocked} api={api} owner={cue.id} context="subtitle" style={style} sample={cue.text}
          locked={seq.subLocked} apply={patch=>({...seq,subStyle:{...style,...patch}})}/>
        <Row label={ui("字号")}><Numeric label={ui("字幕字号")} value={style.fontSize} update={fontSize => format({ fontSize })} min={6} max={256} step={1} suffix="px"/></Row>
        <Row label={ui("颜色")}><Color label={ui("字幕颜色")} value={style.color} update={color => format({ color })}/></Row>
        <Row label={ui("描边")}><Numeric label={ui("字幕描边宽度")} value={style.outlineWidth} update={outlineWidth => format({ outlineWidth })} min={0} max={40} step={.1} suffix="px"/></Row>
        <Row label={ui("描边颜色")}><Color label={ui("字幕描边颜色")} value={style.outlineColor} update={outlineColor => format({ outlineColor })}/></Row>
        <Row label={ui("底边距")}><Numeric label={ui("字幕底边距")} value={style.bottomMarginPct} update={bottomMarginPct => format({ bottomMarginPct })} min={0} max={95} step={.1} suffix="%"/></Row>
        <div className="ci-pair">
          <label><input type="checkbox" checked={boldStyle(style)} onChange={e => format(boldChange(e.target.checked))}/>{ui("粗体")}</label>
          <label><input type="checkbox" checked={style.bgEnabled} onChange={e => format({ bgEnabled:e.target.checked })}/>{ui("字幕底色")}</label>
        </div>
        {style.bgEnabled && <Row label={ui("底色")}><Color label={ui("字幕底色")} value={style.bgColor} update={bgColor => format({ bgColor })}/></Row>}
      </Section>
    </fieldset>
  </>
}

function TextControls() {
  const { api,shown:{text},raw,replace,change,local }=useEditor()
  const locked=api.seq.tracks[raw.track].locked
  function style(patch:Partial<TextLayerStyle>){replace(styledClip(raw,local,patch))}
  return <><Section label={ui("字符")} actions={<select aria-label={ui("文字样式预设")} value="" onChange={e => {
    const match = TEXT_STYLE_PRESETS.find(p => p.id === e.target.value)
    if (match) style(match.patch)
  }}><option value="">{ui("样式预设")}</option>{TEXT_STYLE_PRESETS.map(p => <option key={p.id} value={p.id}>{ui(p.name)}</option>)}</select>}>
    <Animated label={ui("文字内容")} path="text.content"/>
    <textarea data-cut-text rows={2} aria-label={ui("文字内容")} value={text.content}
      onChange={e => change({ 'text.content':e.target.value }, 'text.content')}/>
    <Typeface key={api.seq.id+raw.id+locked} api={api} owner={raw.id} context="cut" style={text} sample={text.content}
      locked={locked} apply={patch=>withClip(api.seq,styledClip(raw,local,patch))}/>
    <div className="ci-format ci-font">
      <button type="button" className="ci-icon" title={ui("粗体")} aria-label={ui("粗体")} aria-pressed={boldStyle(text)} onClick={()=>style(boldChange(!boldStyle(text)))}><Bold size={14}/></button>
      <button type="button" className="ci-icon" title={ui("斜体")} aria-label={ui("斜体")} aria-pressed={text.italic} onClick={() => style({ italic:!text.italic })}><Italic size={14}/></button>
    </div>
    <Param path="text.fontSize" label={ui("字号")} min={4} max={512} step={1}/>
    <Tint path="text.color" label={ui("颜色")}/>
    <Param path="text.letterSpacing" label={ui("字距")} min={-20} max={100}/>
    <Param path="text.lineHeight" label={ui("行距")} min={.5} max={3} step={.01}/>
    <Param path="text.strokeWidth" label={ui("描边")} max={20}/>
    <Tint path="text.strokeColor" label={ui("描边颜色")}/>
    <details><summary>{ui("阴影与底色")}</summary>
      <Tint path="text.shadowColor" label={ui("阴影颜色")}/>
      <Param path="text.shadowBlur" label={ui("阴影模糊")} max={40}/>
      <Param path="text.shadowOffsetX" label={ui("阴影 X")} min={-60} max={60}/>
      <Param path="text.shadowOffsetY" label={ui("阴影 Y")} min={-60} max={60}/>
      <label className="ci-check"><input type="checkbox" checked={text.bgEnabled} onChange={e => style({ bgEnabled:e.target.checked })}/>{ui("文字底色")}</label>
      {text.bgEnabled && <>
        <Tint path="text.bgColor" label={ui("底色")}/>
        <Param path="text.bgPadding" label={ui("边距")} max={64}/>
        <Param path="text.bgRadius" label={ui("圆角")} max={64}/>
      </>}
    </details>
  </Section>
  <Section label={ui("段落")}>
    <div className="ci-format">
      {([['left',ui("左对齐"),AlignLeft],['center',ui("居中"),AlignCenter],['right',ui("右对齐"),AlignRight]] as const).map(([align,label,Icon]) =>
        <button type="button" className="ci-icon" key={align} aria-label={label} title={label} aria-pressed={text.align === align}
          onClick={() => style({ align })}><Icon size={15}/></button>)}
    </div>
  </Section></>
}

function TransitionControls({ audio = false }:{audio?:boolean}) {
  const { raw, api, replace } = useEditor()
  const previous = api.seq.clips.some(c => c.id !== raw.id && c.track === raw.track && c.kind !== 'audio' &&
    Math.abs(c.start + c.duration - raw.start) < 1 / api.seq.fps / 2)
  const across = raw.transition === 'dissolve' || raw.transition === 'push'
  return <Section label={audio ? ui("淡入淡出") : ui("转场")} collapsed={!audio&&!raw.fadeIn&&!raw.fadeOut}>
    {!audio && <>
      <Row label={ui("方式")}><select aria-label={ui("转场方式")} value={raw.transition}
        onChange={e => replace({ ...raw, transition:e.target.value as Transition, fadeIn:raw.fadeIn || Math.min(.5, raw.duration / 2) })}>
        {transitions.map(([value,label]) =>
          <option key={value} value={value} disabled={!previous && (value === 'dissolve' || value === 'push')}>{ui(label)}</option>)}
      </select></Row>
      {!previous && <small>{across ? ui("前方缺少相邻画面") : ui("与前一画面紧邻后可选溶解、推移")}</small>}
    </>}
    {(['in','out'] as const).map((dir,i) => {
      const prop = audio ? (i ? 'audioOut' : 'audioIn') : (i ? 'fadeOut' : 'fadeIn')
      const title = i ? ui("淡出时长") : !audio && across ? ui("转场时长") : ui("淡入时长")
      const update = (v:number) => replace({ ...raw, [prop]:v }, prop)
      return <Row label={title} key={dir}>
        <input className="ci-slider" aria-label={title + ui("滑块")} type="range" min="0" max={raw.duration} step=".01" value={raw[prop]}
          onChange={e => update(+e.target.value)}/>
        <Numeric value={raw[prop]} min={0} max={raw.duration} step={.01} label={title} suffix="s" update={update}/>
      </Row>
    })}
  </Section>
}

function SoundControls() {
  const { raw, replace } = useEditor()
  return <>
    <Section label={ui("音频")} collapsed={raw.kind!=='audio'} actions={<label><input type="checkbox" checked={raw.muted}
      onChange={e => replace({ ...raw, muted:e.target.checked })}/>{ui("静音")}</label>}>
      <Param path="volume" label={ui("音频电平")} min={-96} max={6.0206} step={.1} unit="dB"/>
      <Param path="pan" min={-100} max={100} label={ui("左右声像")}/>
    </Section>
    <TransitionControls audio/>
  </>
}

function MatteControls(){
  const {api,raw,replace}=useEditor()
  const matte=raw.cutout
  function update(patch:Partial<NonNullable<Clip['cutout']>>,merge?:string){
    if(matte)replace({...raw,cutout:{...matte,...patch}},merge)
  }
  return <Section label={ui("人物抠图")} actions={matte&&<>
    <label><input type="checkbox" checked={matte.enabled} onChange={e=>update({enabled:e.target.checked})}/>{ui("启用")}</label>
    <button className="ci-icon" title={ui("移除人物蒙版")} onClick={()=>replace({...raw,cutout:undefined})}><X size={13}/></button>
  </>}>
    <button className="ci-add" data-cutout-clip onClick={()=>api.openCutout?.(raw.id)}><Scissors size={13}/>{matte?ui("重新抠图"):ui("一键抠图")}</button>
    {matte&&<>
      <Row label={ui("柔化边缘")}><Numeric label={ui("人物柔化")} min={0} max={12} value={matte.softness} update={softness=>update({softness},'cutout.softness')} step={.1} suffix="px"/></Row>
      <Row label={ui("收缩边缘")}><Numeric label={ui("人物边缘")} min={-60} max={60} value={matte.edge} update={edge=>update({edge},'cutout.edge')} step={1}/></Row>
    </>}
  </Section>
}
function MaskControls(){
  const {raw,replace,api}=useEditor()
  const mask=raw.mask
  if(!mask)return null
  function clear(){
    const keys=Object.fromEntries(Object.entries(raw.keys).filter(([p])=>!p.startsWith('mask.')))
    replace({...raw,mask:undefined,keys})
  }
  return <Section label={ui("蒙版")} actions={<>
    <label><input type="checkbox" checked={mask.enabled} onChange={e=>replace({...raw,mask:{...mask,enabled:e.target.checked}})}/>{ui("启用")}</label>
    <button className="ci-icon" data-mask-remove aria-label={ui("删除蒙版")} title={ui("删除蒙版")} onClick={clear}><X size={13}/></button>
  </>}>
    <Row label={ui("形状")}>
      {mask.kind==='path'?<span>{ui("钢笔路径")}</span>:<select aria-label={ui("蒙版形状")} value={mask.kind} onChange={e=>replace({...raw,mask:{...mask,kind:e.target.value as typeof mask.kind}})}>
        <option value="ellipse">{ui("椭圆")}</option><option value="rect">{ui("矩形")}</option><option value="roundRect">{ui("圆角矩形")}</option>
      </select>}
      <label className="ci-check"><input type="checkbox" checked={mask.invert} onChange={e=>replace({...raw,mask:{...mask,invert:e.target.checked}})}/>{ui("反向")}</label>
    </Row>
    <Param path="mask.feather" label={ui("羽化")} min={0} max={Math.min(1000,Math.max(api.seq.width,api.seq.height))} unit="px" slider/>
    <Param path="mask.opacity" label={ui("不透明度")} unit="%" slider/>
    <Param path="mask.x" label={ui("位置 X")} min={-api.seq.width*4} max={api.seq.width*4} unit="px" slider={false}/>
    <Param path="mask.y" label={ui("位置 Y")} min={-api.seq.height*4} max={api.seq.height*4} unit="px" slider={false}/>
    <Param path="mask.width" label={ui("宽度")} min={1} max={api.seq.width*4} unit="px" slider={false}/>
    <Param path="mask.height" label={ui("高度")} min={1} max={api.seq.height*4} unit="px" slider={false}/>
    <Param path="mask.rotation" label={ui("旋转")} min={-36000} max={36000} unit="°" slider={false}/>
    {mask.kind==='roundRect'&&<Param path="mask.radius" label={ui("圆角")} max={Math.max(mask.width,mask.height)/2} unit="px"/>}
  </Section>
}

const alignments=[
  ['left','靠左',AlignStartVertical],['centerX','水平居中',AlignCenterVertical],['right','靠右',AlignEndVertical],
  ['top','靠上',AlignStartHorizontal],['centerY','垂直居中',AlignCenterHorizontal],['bottom','靠下',AlignEndHorizontal]
] as const
function AlignPanel(){
  const {api}=useEditor()
  function align(side:typeof alignments[number][0]){
    const {seq,selected,time}=api
    const target=new Set(selected)
    const ctx=document.createElement('canvas').getContext('2d')!
    const horizontal=side==='left'||side==='centerX'||side==='right'
    const axis=horizontal?'x':'y'
    const clips=seq.clips.map(c=>{
      if(!target.has(c.id)||c.kind==='adjustment'||c.kind==='audio')return c
      const t=clamp(frame(time-c.start,seq.fps),0,c.duration)
      const v=evaluate(c,t)
      const {w,h}=bounds(v,seq,ctx)
      const m=transform(v,w,h)
      const edges=[[0,0],[w,0],[w,h],[0,h]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(m)[axis])
      const min=Math.min(...edges),max=Math.max(...edges)
      const length=horizontal?seq.width:seq.height
      const delta=side==='top'||side==='left'?-min:side==='right'||side==='bottom'?length-max:(length-min-max)/2
      return setValue(c,axis,t,Math.round((v[axis]+delta)*1000)/1000)
    })
    api.commit({...seq,clips})
  }
  return <Section label={ui("对齐")} actions={<small>{ui("相对画面")}</small>}>
    <div className="ci-align">{alignments.map(([side,name,Icon])=>
      <button type="button" className="ci-icon" data-align={side} key={side} title={ui(name)} aria-label={ui(name)} onClick={()=>align(side)}><Icon size={15}/></button>)}</div>
  </Section>
}
function Properties() {
  const { raw, shown, replace, api } = useEditor()
  const shape = raw.kind === 'ellipse' || raw.kind === 'rect'
  return <>
    {raw.kind === 'text' && <TextControls/>}
    {raw.kind === 'image' && <MatteControls/>}
    {raw.mask && <MaskControls/>}
    {(shape || raw.kind === 'solid') && <Section label={shape ? ui("形状") : ui("纯色")}>
      <Tint path="color" label={ui("填充颜色")}/>
      <Param path="width" min={1} max={api.seq.width * 3} step={1} unit="px"/>
      <Param path="height" min={1} max={api.seq.height * 3} step={1} unit="px"/>
      {raw.kind === 'rect' && <Param path="radius" max={Math.max(1,Math.min(shown.width,shown.height)/2)} step={1}/>}
      {shape && <><Param path="strokeWidth" max={100}/><Tint path="strokeColor" label={ui("描边颜色")}/></>}
    </Section>}
    {raw.kind!=='adjustment'&&<AlignPanel/>}
    <Section label={ui("合成")} collapsed={raw.kind==='text'}>
      <Param path="opacity" unit="%"/>
      <Row label={ui("混合模式")}><select aria-label={ui("混合模式")} value={raw.blendMode}
        onChange={e => replace({ ...raw,blendMode:e.target.value as Clip['blendMode'] })}>
        {BLEND_MODE_OPTIONS.map(b => <option key={b.value} value={b.value}>{ui(b.label)}</option>)}
      </select></Row>
      {raw.track !== 0 && raw.kind !== 'adjustment' && <label className="ci-check">
        <input type="checkbox" checked={raw.clipBelow} onChange={e => replace({ ...raw,clipBelow:e.target.checked })}/>{ui("剪贴到下方图层")}
      </label>}
    </Section>
    <TransitionControls/>
  </>
}

function ClipControls({ raw, api, effects=false }: {raw:Clip; api:CutProps; effects?:boolean}) {
  const { seq, media, time } = api
  const sound = raw.kind === 'audio' || (raw.kind === 'video' && media.some(m => m.id === raw.mediaId && m.hasAudio))
  const locked = seq.tracks[raw.track].locked
  const [textOpen,reopen]=useState(0)
  const local = clamp(frame(time - raw.start,seq.fps),0,raw.duration)
  const shown = evaluate(raw,local)
  const count = Object.values(raw.keys).filter(a => a.length).length
  function replace(next:Clip, merge?:string) {
    if (!locked && raw !== next) api.commit(withClip(seq,next),merge && raw.id+'.'+merge)
  }
  function change(values:Record<string,Value>, merge?:string) {
    let next = raw
    for (const [path,value] of Object.entries(values)) next = setValue(next,path,local,value)
    replace(next,merge)
  }
  useEffect(() => {
    if(effects)return
    function edit(e:Event) {
      if ((e as CustomEvent).detail.id === raw.id) {
        reopen(v=>v+1)
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.cut-inspector [data-cut-text]')?.focus())
      }
    }
    window.addEventListener('cut-inspect-text',edit)
    return () => window.removeEventListener('cut-inspect-text',edit)
  }, [raw.id])
  return <InspectorContext.Provider value={{raw,shown,api,local,replace,change}}>
    {effects?<fieldset className="ci-scroll" disabled={locked}><InspectorEffects/></fieldset>:<>
    <div className="ci-tabs"><SlidersHorizontal size={13}/><strong>{ui("属性")}</strong>
      {locked && <LockKeyhole size={13} aria-label={ui("轨道已锁定")}/>}
    </div>
    <div className="ci-title"><small>{ui(kindNames[raw.kind])}</small><ChevronRight size={12}/>
      <input className="ci-input" disabled={locked} aria-label={ui("片段名称")} value={raw.name} onChange={e => replace({ ...raw,name:e.target.value }, 'name')}/>
      {count > 0 && <button type="button" className="ci-link" title={ui("展开所有动画属性")} onClick={() => reveal(raw.id)}>
        <Diamond size={11} fill="currentColor"/>{count}
      </button>}
    </div>
    <fieldset disabled={locked} className="ci-scroll" key={textOpen}>
      {raw.kind!=='audio'&&<Properties/>}
      {sound&&<SoundControls/>}
    </fieldset></>}
  </InspectorContext.Provider>
}

export function EffectsPanel(api: CutProps){
  const raw=api.seq.clips.find(c=>c.id===api.selected[0]&&c.kind!=='audio')
  return <aside className="cut-inspector ci-left-effects" aria-label={ui("效果控件")}>
    {raw?<ClipControls key={raw.id} raw={raw} api={api} effects/>:
      <div className="ci-empty"><SlidersHorizontal size={20}/><strong>{ui("选择画面片段")}</strong><span>{ui("在此处右键添加效果")}</span></div>}
  </aside>
}
export default function Inspector(api: CutProps) {
  const id = api.selected[0]
  const raw = api.seq.clips.find(c => c.id === id)
  const cue = api.seq.subtitles.find(c => c.id === id)
  return <aside className="cut-inspector ci-right" aria-label={ui("片段检查器")}>
    {raw ? <ClipControls key={id} raw={raw} api={api}/> :
      cue ? <SubtitleControls key={id} cue={cue} api={api}/> : <>
        <div className="ci-tabs"><strong>{ui("属性")}</strong></div>
        <div className="ci-empty"><MousePointer2 size={25} strokeWidth={1.35}/>
          <strong>{ui("选择时间轴上的片段")}</strong>
          <span>{ui("调整画面、声音和关键帧")}</span>
        </div>
      </>}
  </aside>
}
