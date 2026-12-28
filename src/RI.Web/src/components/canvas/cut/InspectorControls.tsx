import { tr as ui } from '../../../utils/uiLanguage.ts'
import { createContext, useContext, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ChevronDown, Diamond, Timer, Spline } from 'lucide-react'
import { getValue, keyLabel, setValue, toggleKey } from './automation'
import { clamp, type Clip, type CutProps, type Ease, type Value } from './types'

import { easeKeys, keyShape } from './CurveOps'
import { useCurveDrag } from './CurveSelection'
import { gainDb,gainPercent } from './TimelineEdit'
import { withClip } from './timelineOps'

export type Editor = {
  api: CutProps
  raw: Clip
  shown: Clip
  local: number
  replace: (clip: Clip, merge?: string) => void
  change: (values: Record<string, Value>, merge?: string) => void
}
export const InspectorContext = createContext<Editor>(null!)
export const useEditor = () => useContext(InspectorContext)

export function Section({ label, children, collapsed = false, actions }: {
  label: string; children: ReactNode; collapsed?: boolean; actions?: ReactNode
}) {
  const [open, setOpen] = useState(!collapsed)
  return <section className="ci-section">
    <div className="ci-head">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={13}/>{label}
      </button>
      {actions}
    </div>
    {open && <div className="ci-body">{children}</div>}
  </section>
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ci-row"><span>{label}</span>{children}</div>
}

const interpolation: [Ease, string][] = [
  ['linear', '线性'], ['in', '缓入'], ['out', '缓出'], ['both', '缓入缓出'], ['hold', '保持'], ['bezier', '贝塞尔']
]

export const reveal = (id: string, path?: string) =>
  window.dispatchEvent(new CustomEvent('cut-reveal-keys', { detail: { id, path } }))

/** Key times are local to the media fragment. The inspector always displays the evaluated value. */
export function Animated({ path, label, children, also }: { path:string; label:string; children?:ReactNode; also?:string }) {
  const { api, raw, local, shown, replace } = useEditor()
  const keys = raw.keys[path] ?? []
  const eps = .49 / api.seq.fps
  const at = keys.find(k => Math.abs(k.t - local) <= eps)
  const visible = keys.filter(k => k.t >= -1e-5 && k.t < raw.duration + 1e-5)
  const prev = visible.filter(k => k.t < local - eps).at(-1)
  const next = visible.find(k => k.t > local + eps)
  const active = keys.length > 0
  const shape=at?keyShape(keys,keys.indexOf(at)):'linear'
  function showCurve(){
    reveal(raw.id,path)
    if(!api.curveVisible)api.toggleCurve?.()
  }

  const send = (next:Clip, merge?:string) => {
    if (also) {
      const updated = { ...next.keys }
      if (updated[path]?.length) updated[also] = updated[path].map(k => ({...k}))
      else delete updated[also]
      next = { ...next, keys:updated }
      const current = getValue(next,path)
      if (current !== undefined && !updated[also]) next = setValue(next,also,local,current)
    }
    replace(next,merge)
  }
  function toggle() {
    send(toggleKey(raw, path, at?.t ?? local))
    if (!active) reveal(raw.id, path)
  }
  function clear() {
    const updated = { ...raw.keys }
    delete updated[path]
    const value = getValue(shown, path)
    const plain = { ...raw, keys: updated }
    send(value !== undefined ? setValue(plain, path, local, value) : plain)
    api.notice(ui("已保留当前值并移除动画，可撤销"))
  }
  function patch(ease:Ease){
    if(!at)return
    const mode=ease==='in'?'incoming':ease==='out'?'outgoing':ease
    send(easeKeys(raw,[{path,key:at}],mode))
    if(ease==='bezier')showCurve()
  }
  const title = label + (active ? ui(" · 关闭动画，保留当前值") : ui(" · 启用关键帧"))
  return <div className="ci-animated" data-ci-path={path}>
    <div className="ci-line">
      <button type="button" className="ci-icon ci-watch" aria-label={title} title={title}
        aria-pressed={active} onClick={active ? clear : toggle}><Timer size={15}/></button>
      <button type="button" className="ci-label" title={label + (active ? ui(" · 在时间轴显示关键帧") : ui(" · 启用关键帧"))}
        onClick={() => active ? reveal(raw.id, path) : toggle()}>{label}</button>
      {children}
    </div>
    {active && <div className="ci-navigate">
      <button type="button" className="ci-icon" aria-label={label + ui(" · 上一关键帧")} title={ui("上一关键帧")}
        disabled={!prev} onClick={() => prev && api.seek(raw.start + prev.t)}><ChevronLeft size={14}/></button>
      <button type="button" className="ci-icon" aria-label={label + (at ? ui(" · 删除当前关键帧") : ui(" · 添加关键帧"))}
        title={at ? ui("删除当前关键帧") : ui("添加关键帧")} aria-pressed={!!at} onClick={toggle}>
        <Diamond size={12} fill={at ? 'currentColor' : 'none'}/>
      </button>
      <button type="button" className="ci-icon" aria-label={label + ui(" · 下一关键帧")} title={ui("下一关键帧")}
        disabled={!next} onClick={() => next && api.seek(raw.start + next.t)}><ChevronRight size={14}/></button>
      <button type="button" className="ci-count" title={ui("在时间轴显示关键帧")} onClick={() => reveal(raw.id, path)}>
        {visible.length} {ui("帧")}
      </button>
      {path !== 'text.content' && <>
        {at && <select aria-label={label+ui(" · 插值")} title={ui("关键帧插值")} value={shape}
          onChange={e=>patch(e.target.value as Ease)}>
          {interpolation.map(([value,name])=><option value={value} key={value}>{ui(name)}</option>)}
        </select>}
        <button type="button" className="ci-link ci-open-curve" aria-label={ui("编辑曲线")} title={ui("打开曲线面板，拖动橙色手柄")}
          disabled={visible.length<2} onClick={showCurve}><Spline size={13}/>{ui("曲线")}</button>
      </>}
    </div>}
  </div>
}

/** Keep incomplete tokens such as "-" and "0." while typing, then clamp on commit. */
export function Numeric({ value, label, min, max, step, suffix, update, preview }: {
  value:number; label:string; min:number; max:number; step:number; suffix?:string; update:(n:number)=>void; preview?:(v:number|null)=>void
}) {
  const [draft, setDraft] = useState<string>()
  const input=useRef<HTMLInputElement>(null)
  const drag=useCurveDrag()
  const digits = Math.min(4, (String(step).split('.')[1] ?? '').length)
  function accept(text: string) {
    if (text.trim() && Number.isFinite(Number(text))) update(clamp(+Number(text).toFixed(digits), min, max))
  }
  function start(e:PointerEvent<HTMLInputElement>){
    if(e.button!==0||document.activeElement===input.current)return
    const startX=e.clientX
    let next:number|undefined
    const clear=()=>{setDraft(undefined);preview?.(null)}
    drag(e,ev=>{
      const dx=ev.clientX-startX
      if(next===undefined&&Math.abs(dx)<2)return
      const amount=step<.1?step:Math.max(step,(max-min)>500?1:.2)
      next=clamp(+(value+dx*amount*(ev.shiftKey?10:ev.ctrlKey ? .1 : 1)).toFixed(Math.max(digits,ev.ctrlKey?1:0)),min,max)
      setDraft(String(next));preview?.(next)
    },()=>{
      clear()
      if(next!==undefined)update(next)
      else {input.current?.focus();input.current?.select()}
    },clear)
  }
  return <label className="ci-value">
    <input ref={input} type="number" onPointerDown={start} title={ui("横向拖动，单击输入 · Shift 加速，Ctrl 微调")} aria-label={label} min={min} max={max} step={step} value={draft ?? +value.toFixed(digits)}
      onFocus={e => e.currentTarget.select()}
      onChange={e => {
        const text = e.currentTarget.value
        setDraft(text)
        if (text && +text >= min && +text <= max) accept(text)
      }}
      onBlur={() => { if (draft !== undefined) accept(draft); setDraft(undefined) }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/>
    {suffix && <span>{suffix}</span>}
  </label>
}

export function Param({ path, label, min = 0, max = 100, step = .1, unit, also, slider = true }: {
  path:string; label?:string; min?:number; max?:number; step?:number; unit?:string; also?:string; slider?:boolean
}) {
  const { api, raw, local, shown, change } = useEditor()
  const name = label ?? keyLabel(path)
  const original = Number(getValue(shown, path) ?? 0)
  const value = path==='volume'?gainDb(original):original
  const asStored=(v:number)=>path==='volume'?gainPercent(v):v
  const update = (v:number) => change(also ? { [path]:v, [also]:v } : { [path]:asStored(v) },path)
  const preview=(value:number|null)=>{
    if(!api.previewDraft)return
    if(value===null)return api.previewDraft(null)
    const clip=setValue(raw,path,local,asStored(value))
    api.previewDraft(withClip(api.seq,also?setValue(clip,also,local,value):clip))
  }
  return <Animated path={path} label={name} also={also}>
    {slider && <input className="ci-slider" type="range" aria-label={name + ui("滑块")} min={min} max={max} step={step} value={value}
      onChange={e => update(+e.target.value)}/>}
    <Numeric label={name} value={value} min={min} max={max} step={step} suffix={unit} update={update} preview={preview}/>
  </Animated>
}

function hex(value:string) {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value
  const channels = value.match(/\d+/g)?.slice(0,3)
  return channels?.length === 3 ? '#' + channels.map(n => (+n).toString(16).padStart(2,'0')).join('') : '#000000'
}

export function Color({ label, value, update }: { label:string; value:string; update:(v:string)=>void }) {
  const color = hex(value)
  return <label className="ci-swatch"><span>{color.toUpperCase()}</span>
    <input type="color" value={color} aria-label={label} onChange={e => update(e.target.value)}/>
  </label>
}

export function Tint({ path, label }: { path:string; label:string }) {
  const { shown, change } = useEditor()
  return <Animated path={path} label={label}>
    <Color label={label} value={String(getValue(shown,path))} update={v => change({ [path]:v },path)}/>
  </Animated>
}
