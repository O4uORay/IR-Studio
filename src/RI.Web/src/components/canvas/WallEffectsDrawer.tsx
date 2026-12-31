import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, Download, FileJson, RotateCcw, SlidersHorizontal, Upload, X } from 'lucide-react'
import { tr as ui, useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import {
  DEFAULT_WALL_EFFECTS, WALL_RANGES, parseWallPreset, serializeWallPreset, type WallEffects
} from '../../utils/photoWall/effects.ts'
import '../../styles/photowall-effects.css'

type Props = {
  open: boolean
  value: WallEffects
  onChange: (value: WallEffects) => void
  onClose: () => void
}

type Slider = keyof typeof WALL_RANGES
type Switch = Exclude<keyof WallEffects, Slider>
type Feedback = 'large' | 'read' | 'invalid' | 'adjusted' | 'applied' | 'reset' | 'saved' | 'saveFailed'
type SavePicker = (options: {
  suggestedName: string
  types: { accept: Record<string, string[]> }[]
}) => Promise<{ createWritable(): Promise<{
  write(data: string): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}> }>

function message(key: Feedback) {
  switch (key) {
    case 'large': return ui("预设过大，请使用不超过 65,536 个字符的 JSON")
    case 'read': return ui("读取失败，请检查文件后重试")
    case 'invalid': return ui("预设格式无效，请检查 JSON 内容")
    case 'adjusted': return ui("已导入预设，超出范围的参数已调整")
    case 'applied': return ui("已导入预设")
    case 'reset': return ui("已恢复默认效果")
    case 'saved': return ui("已保存预设")
    case 'saveFailed': return ui("无法保存文件，请全选并复制下方文本")
  }
}

function displayValue(key: Slider, n: number) {
  switch (key) {
    case 'maxVisibleCards':
    case 'snapStiffness': return String(n)
    case 'friction': return n.toFixed(1)
    case 'hoverTiltMaxDeg': return n + '°'
    default: return Math.round(n * 100) + '%'
  }
}

export function WallEffectsDrawer({open, ...props}: Props) {
  return open ? <DrawerBody {...props}/> : null
}

function DrawerBody({value, onChange, onClose}: Omit<Props, 'open'>) {
  useInterfaceLanguage()
  const root = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const exported = useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = useState<'import' | 'export'>()
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<Feedback>()
  const [busy, setBusy] = useState(false)
  const fileRead = useRef(0)
  const requestClose = useRef(onClose)
  requestClose.current = onClose
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  const json = mode === 'export' ? serializeWallPreset(value) : ''

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element) || root.current?.contains(target) || target.closest('[data-wall-effects]')) return
      // The stage must still receive the original pointerdown to begin a drag.
      requestClose.current()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => {
      fileRead.current++
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [])

  useLayoutEffect(() => {
    if ((mode || notice) && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [mode, notice])

  function update(next: WallEffects) {
    fileRead.current++
    setNotice(undefined)
    onChange(next)
  }
  function range(key: Slider, title: string, enabled = true) {
    const limits = WALL_RANGES[key]
    const n = value[key]
    const text = displayValue(key, n)
    const amount = (n - limits.min) / (limits.max - limits.min)
    return (
      <label className="ir-fx-row ir-fx-range" data-disabled={!enabled}>
        <span>{title}</span>
        <input type="range" data-wall-control={key} aria-label={title} aria-valuetext={text}
          {...limits} value={n} disabled={!enabled} style={{'--fx-fill': amount * 100 + '%'} as CSSProperties}
          onChange={event => update({...value, [key]: event.currentTarget.valueAsNumber})}/>
        <span className="ir-fx-value" aria-hidden="true">{text}</span>
      </label>
    )
  }
  function toggle(key: Switch, title: string) {
    return (
      <label className="ir-fx-row ir-fx-toggle">
        <span>{title}</span>
        <input type="checkbox" role="switch" data-wall-control={key} checked={value[key]}
          onChange={event => update({...value, [key]: event.currentTarget.checked})}/>
      </label>
    )
  }
  function choose(next: 'import' | 'export') {
    fileRead.current++
    setNotice(undefined)
    setMode(mode === next ? undefined : next)
  }
  function applyPreset(raw: string) {
    if (raw.length > 65536) { setNotice('large'); return }
    const parsed = parseWallPreset(raw)
    if (!parsed.ok) { setNotice('invalid'); return }
    onChange(parsed.value)
    setDraft('')
    setMode(undefined)
    setNotice(parsed.adjusted ? 'adjusted' : 'applied')
  }
  async function readPreset(selected: File) {
    const ticket = ++fileRead.current
    // Reject an oversized file before allocating text. UTF-8 can use several bytes per character.
    if (selected.size > 4 * 65536 + 3) { setNotice('large'); return }
    try {
      const text = await selected.text()
      if (ticket === fileRead.current) applyPreset(text)
    } catch {
      if (ticket === fileRead.current) setNotice('read')
    }
  }
  async function savePreset() {
    if (!picker || busy) return
    setBusy(true)
    setNotice(undefined)
    try {
      const handle = await picker.call(window, {
        suggestedName: 'IR-Studio-Wall-v6.json',
        types: [{accept:{'application/json':['.json']}}]
      })
      const stream = await handle.createWritable()
      try {
        await stream.write(json)
        await stream.close()
      } catch (error) {
        await stream.abort().catch(() => {})
        throw error
      }
      setNotice('saved')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice('saveFailed')
    } finally { setBusy(false) }
  }

  const problem = notice === 'large' || notice === 'read' || notice === 'invalid' || notice === 'saveFailed'
  return (
    <aside className="ir-pw-effects" ref={root} data-wall-drawer aria-label={ui("效果调节")}
      onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      <header className="ir-fx-head">
        <SlidersHorizontal size={16} aria-hidden="true"/>
        <strong>{ui("效果调节")}</strong>
        <button type="button" className="ir-fx-close" aria-label={ui("关闭效果调节")} onClick={onClose}><X size={16}/></button>
      </header>
      <div className="ir-fx-scroll" ref={scroll}>
        <section>
          <h3>{ui("画面与光影")}</h3>
          {toggle('wallBlur',ui("背景模糊"))}
          {range('stageDimStrength',ui("背景压暗"))}
          {range('maxOuterShade',ui("边缘暗度"))}
          {range('fisheyeStrength',ui("鱼眼强度"))}
          {range('domeCurvature',ui("穹顶曲率"))}
          {range('wallDensity',ui("卡片密度"))}
          {range('maxVisibleCards',ui("卡片数上限"))}
        </section>
        <section>
          <h3>{ui("运动与手感")}</h3>
          {range('friction',ui("惯性阻尼"))}
          {toggle('magneticSnapEnabled',ui("磁吸对齐"))}
          {range('snapStiffness',ui("磁吸力度"),value.magneticSnapEnabled)}
          {toggle('velocityTiltEnabled',ui("跟随速度倾斜"))}
          {toggle('enableHoverTilt',ui("悬停倾斜"))}
          {range('hoverTiltMaxDeg',ui("最大倾角"),value.enableHoverTilt)}
          {toggle('orbitAutoReturn',ui("松手自动回正"))}
        </section>
        <section>
          <div className="ir-fx-caption">
            <h3>{ui("效果预设")}</h3>
            <button type="button" data-wall-reset disabled={busy} onClick={() => {
              update({...DEFAULT_WALL_EFFECTS})
              setMode(undefined)
              setNotice('reset')
            }}><RotateCcw size={12}/>{ui("恢复默认（v6 推荐值）")}</button>
          </div>
          <div className="ir-fx-actions">
            <button type="button" data-wall-import aria-expanded={mode==='import'} disabled={busy}
              onClick={()=>choose('import')}><Upload size={14}/>{ui("导入预设")}</button>
            <button type="button" data-wall-export aria-expanded={mode==='export'} disabled={busy}
              onClick={()=>choose('export')}><Download size={14}/>{ui("导出预设")}</button>
          </div>
          {mode==='import' && <div className="ir-fx-preset">
            <input ref={file} type="file" hidden accept=".json,application/json" data-wall-control="presetFile"
              aria-label={ui("选择 JSON 文件")} onChange={event=>{
                const selected=event.currentTarget.files?.[0]
                event.currentTarget.value=''
                if(selected)void readPreset(selected)
              }}/>
            <button type="button" onClick={()=>file.current?.click()}><FileJson size={14}/>{ui("选择 JSON 文件")}</button>
            <textarea aria-label={ui("粘贴预设 JSON")} placeholder={ui("粘贴预设 JSON")} data-wall-paste
              spellCheck={false} value={draft} onChange={e=>{
                fileRead.current++
                setNotice(undefined)
                setDraft(e.currentTarget.value)
              }}/>
            <button type="button" data-wall-apply disabled={!draft.trim()} onClick={()=>applyPreset(draft)}>
              <Check size={14}/>{ui("应用预设")}
            </button>
          </div>}
          {mode==='export' && <div className="ir-fx-preset">
            <textarea ref={exported} aria-label={ui("预设内容")} data-wall-json readOnly value={json} spellCheck={false}/>
            <small>{ui("可全选后按 Ctrl+C 复制")}</small>
            <div className="ir-fx-actions">
              <button type="button" data-wall-select-all onClick={()=>{exported.current?.focus();exported.current?.select()}}>
                {ui("全选文本")}
              </button>
              {picker && <button type="button" data-wall-save disabled={busy} onClick={()=>void savePreset()}>
                <Download size={13}/>{ui("保存文件")}
              </button>}
            </div>
          </div>}
          {notice && <p data-problem={problem} role={problem?'alert':'status'}>{message(notice)}</p>}
        </section>
      </div>
    </aside>
  )
}
