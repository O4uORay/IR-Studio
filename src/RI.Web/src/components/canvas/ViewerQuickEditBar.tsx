import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { memo, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import {
  Check,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  ImageDown,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Redo2, X,
  Undo2
} from 'lucide-react'
import type { NormalizedCropRect, ViewerQuickColor } from '../../utils/prismHandoff'
import type { ViewerQuickCropAspect } from '../../hooks/useViewerQuickEdit'
import '../../styles/viewer-quick-edit.css'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export const ASPECT_OPTIONS: readonly { key: ViewerQuickCropAspect; label: string; ratio: number | null }[] = [
  { key: 'free', get label() { return ui("自由") }, ratio: null },
  { key: '1:1', label: '1:1', ratio: 1 },
  { key: '4:3', label: '4:3', ratio: 4 / 3 },
  { key:'3:4',label:'3:4',ratio:3/4 },
  { key:'9:16',label:'9:16',ratio:9/16 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 }
]

interface QuickCropOverlayProps {
  crop: NormalizedCropRect
  aspect: ViewerQuickCropAspect
  onChange: (next: NormalizedCropRect) => void
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e'

/**
 * Lightweight on-image interactive crop box for Viewer quick edit.
 * Operates strictly in normalized [0..1] coordinates; never flattens pixels.
 */
export const ViewerQuickCropOverlay = memo(function ViewerQuickCropOverlay({
  crop,
  aspect,
  onChange
}: QuickCropOverlayProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    handle: DragHandle
    startX: number
    startY: number
    init: NormalizedCropRect
    boxW: number
    boxH: number
  } | null>(null)

  const beginDrag = (handle: DragHandle) => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const host = hostRef.current
    if (!host) return
    const rect = host.getBoundingClientRect()
    if (rect.width < 10 || rect.height < 10) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      init: { ...crop },
      boxW: rect.width,
      boxH: rect.height
    }
  }

  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current
    if (!d) return
    e.stopPropagation()
    const dx = (e.clientX - d.startX) / d.boxW
    const dy = (e.clientY - d.startY) / d.boxH
    const minSize = 0.08
    let { x, y, width, height } = d.init
    const ratioOpt = ASPECT_OPTIONS.find(a => a.key === aspect)?.ratio ?? null
    const imgRatio = d.boxW / Math.max(1, d.boxH)

    if (d.handle === 'move') {
      x = clamp(d.init.x + dx, 0, 1 - d.init.width)
      y = clamp(d.init.y + dy, 0, 1 - d.init.height)
      onChange({ x, y, width, height })
      return
    }

    let left = d.init.x
    let top = d.init.y
    let right = d.init.x + d.init.width
    let bottom = d.init.y + d.init.height

    if (d.handle.includes('w')) left = clamp(d.init.x + dx, 0, right - minSize)
    if (d.handle.includes('e')) right = clamp(d.init.x + d.init.width + dx, left + minSize, 1)
    if (d.handle.includes('n')) top = clamp(d.init.y + dy, 0, bottom - minSize)
    if (d.handle.includes('s')) bottom = clamp(d.init.y + d.init.height + dy, top + minSize, 1)

    width = Math.max(minSize, right - left)
    height = Math.max(minSize, bottom - top)

    if (ratioOpt) {
      // Target normalized ratio: (width * boxW) / (height * boxH) = ratioOpt => width / height = ratioOpt / imgRatio
      const normRatio = ratioOpt / imgRatio
      if (d.handle === 'n' || d.handle === 's') {
        width = clamp(height * normRatio, minSize, 1 - left)
        height = width / normRatio
      } else {
        height = clamp(width / normRatio, minSize, 1 - top)
        width = height * normRatio
      }
      if (d.handle.includes('w')) left = clamp(right - width, 0, 1 - width)
      if (d.handle.includes('n')) top = clamp(bottom - height, 0, 1 - height)
    }

    onChange({
      x: clamp(left, 0, 1 - minSize),
      y: clamp(top, 0, 1 - minSize),
      width: clamp(width, minSize, 1 - left),
      height: clamp(height, minSize, 1 - top)
    })
  }

  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (!dragRef.current) return
    e.stopPropagation()
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  return (
    <div
      ref={hostRef}
      className="vqe-crop-overlay"
      data-viewer-crop-overlay="true"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
    >
      <div
        className="vqe-crop-box"
        style={{
          left: `${(crop.x * 100).toFixed(2)}%`,
          top: `${(crop.y * 100).toFixed(2)}%`,
          width: `${(crop.width * 100).toFixed(2)}%`,
          height: `${(crop.height * 100).toFixed(2)}%`
        }}
        onPointerDown={beginDrag('move')}
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <i className="vqe-grid-h1" aria-hidden="true" />
        <i className="vqe-grid-h2" aria-hidden="true" />
        <i className="vqe-grid-v1" aria-hidden="true" />
        <i className="vqe-grid-v2" aria-hidden="true" />
        {(['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e'] as const).map(h => (
          <span
            key={h}
            className={`vqe-handle vqe-h-${h}`}
            onPointerDown={beginDrag(h)}
            onPointerMove={onMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        ))}
      </div>
    </div>
  )
})

interface ViewerQuickEditBarProps {
  controls?:{undo:()=>void;redo:()=>void;canUndo:boolean;canRedo:boolean;layers:()=>void;close:()=>void;beginGesture:()=>void}
  cropMode: boolean
  cropAspect: ViewerQuickCropAspect
  normalizedCrop: NormalizedCropRect
  color: ViewerQuickColor
  hasChanges: boolean
  savingCopy: boolean
  onToggleCropMode: () => void
  onChangeCropAspect: (aspect: ViewerQuickCropAspect) => void
  onChangeCrop: (next: NormalizedCropRect) => void
  onRotateCcw: () => void
  onRotateCw: () => void
  onFlipX: () => void
  onFlipY: () => void
  onChangeColor: (patch: Partial<ViewerQuickColor>) => void
  onReset: () => void
  onSaveCopy: () => void
  onOpenInPrism: () => void
}

export const ViewerQuickEditBar = memo(function ViewerQuickEditBar({
  cropMode,
  cropAspect,
  color,
  controls,
  hasChanges,
  savingCopy,
  onToggleCropMode,
  onChangeCropAspect,
  onChangeCrop,
  onRotateCcw,
  onRotateCw,
  onFlipX,
  onFlipY,
  onChangeColor,
  onReset,
  onSaveCopy,
  onOpenInPrism
}: ViewerQuickEditBarProps) {
  useUiLocale()

  const applyAspectPreset = (aspect: ViewerQuickCropAspect) => {
    onChangeCropAspect(aspect)
    if (aspect === 'free') return
    const target = ASPECT_OPTIONS.find(a => a.key === aspect)?.ratio
    if (!target) return
    const bounds=document.querySelector('.vqe-crop-overlay')?.getBoundingClientRect()
    const ratio=target*(bounds?.height||1)/Math.max(1,bounds?.width||1)
    // Start with a centered 82% crop box matching requested aspect ratio in normalized space
    const w = ratio >= 1 ? 0.82 : 0.82 * ratio
    const h = ratio >= 1 ? 0.82 / ratio : 0.82
    const cw = clamp(w, 0.02, 0.92)
    const ch = clamp(h, 0.02, 0.92)
    onChangeCrop({ x: (1 - cw) * 0.5, y: (1 - ch) * 0.5, width: cw, height: ch })
  }

  return (
    <div
      className="vqe-bar"
      data-viewer-quick-edit="true"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
    >
      {controls&&<header className="iv-adjust-head">
        <button onClick={controls.layers}>{ui('图层')}</button>
        <button aria-pressed="true" onClick={controls.close}>{ui('调色')}</button>
        <button title={ui('撤销')} disabled={!controls.canUndo} onClick={controls.undo}><Undo2 size={15}/></button>
        <button title={ui('重做')} disabled={!controls.canRedo} onClick={controls.redo}><Redo2 size={15}/></button>
        <button title={ui('关闭')} onClick={controls.close}><X size={15}/></button>
      </header>}
      <div className="vqe-row vqe-row-top">
        <div className="vqe-group">
          <button
            type="button"
            className={`vqe-btn ${cropMode ? 'is-active' : ''}`}
            data-vqe-crop-btn="true"
            title={cropMode ? ui("完成裁剪预览") : ui("画布裁剪")}
            onClick={onToggleCropMode}
          >
            {cropMode ? <Check size={13} /> : <Crop size={13} />}
            <span>{cropMode ? ui("完成裁剪") : ui("裁剪")}</span>
          </button>

          {cropMode && (
            <div className="vqe-aspect-pills" role="group" aria-label={ui("裁剪比例")}>
              {ASPECT_OPTIONS.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`vqe-pill ${cropAspect === opt.key ? 'is-active' : ''}`}
                  onClick={() => applyAspectPreset(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <span className="vqe-sep" aria-hidden="true" />

          <button type="button" className="vqe-btn is-icon" title={ui("向左旋转 90°")} onClick={onRotateCcw}>
            <RotateCcw size={13} />
          </button>
          <button type="button" className="vqe-btn is-icon" title={ui("向右旋转 90°")} onClick={onRotateCw}>
            <RotateCw size={13} />
          </button>
          <button type="button" className="vqe-btn is-icon" title={ui("水平翻转")} onClick={onFlipX}>
            <FlipHorizontal2 size={13} />
          </button>
          <button type="button" className="vqe-btn is-icon" title={ui("垂直翻转")} onClick={onFlipY}>
            <FlipVertical2 size={13} />
          </button>
        </div>

        <div className="vqe-group vqe-actions-right">
          <button
            type="button"
            className="vqe-btn"
            disabled={!hasChanges}
            title={ui("复位全部轻量调整")}
            onClick={onReset}
          >
            <Undo2 size={13} />
            <span>{ui("复位")}</span>
          </button>
          <button
            type="button"
            className="vqe-btn"
            disabled={!hasChanges || savingCopy}
            title={ui("无损另存为新 PNG 副本")}
            onClick={onSaveCopy}
          >
            <ImageDown size={13} />
            <span>{savingCopy ? ui("保存中…") : ui("另存")}</span>
          </button>
          <button
            type="button"
            className="vqe-btn vqe-prism-cta"
            data-vqe-open-prism="true"
            title={ui("将当前调整无损转换为节点并在 IR Prism 独立窗口中继续精修 (E)")}
            onClick={onOpenInPrism}
          >
            <SlidersHorizontal size={13} />
            <span>{ui("在 IR Prism 中打开")}</span>
            <kbd>E</kbd>
          </button>
        </div>
      </div>

      <ColorSliders color={color} onChangeColor={onChangeColor} beginGesture={controls?.beginGesture}/>
    </div>
  )
})


export function ColorSliders({color,onChangeColor,beginGesture}:{
  color:ViewerQuickColor;onChangeColor:(patch:Partial<ViewerQuickColor>)=>void;beginGesture?:()=>void
}){
  useUiLocale()
  return (      <div className="vqe-row vqe-row-sliders" onPointerDownCapture={beginGesture}>
        {(['exposure','brightness','contrast','highlights','shadows','saturation','temperature','tint','clarity'] as const).map((key,n)=>{
          const value=color[key]??0, limit=key==='exposure'?2:100
          const title=[ui('曝光'),ui('亮度'),ui('对比度'),ui('高光'),ui('阴影'),ui('饱和度'),ui('色温'),ui('色调'),ui('清晰度')][n]
          const update=(v:number)=>onChangeColor({[key]:clamp(v,-limit,limit)})
          return <div className="vqe-slider-item" key={key} onDoubleClick={()=>update(0)} title={ui('双击归零')}>
            <span>{title}</span>
            <input aria-label={title} type="range" min={-limit} max={limit} step={limit===2?.05:1}
              data-vqe-slider={key} value={value} onChange={e=>update(+e.target.value)}/>
            <input type="number" aria-label={title+' · '+ui('数值')} className="vqe-num"
              min={-limit} max={limit} step={limit===2?.05:1} key={value} defaultValue={limit===2?value.toFixed(2):value}
              onDoubleClick={e=>e.stopPropagation()} onFocus={e=>e.target.select()}
              onKeyDown={e=>{
                if(e.key==='Escape'){e.stopPropagation();e.currentTarget.value=String(value);e.currentTarget.blur()}
                if(e.key==='Enter')e.currentTarget.blur()
              }}
              onBlur={e=>{
                const next=e.target.valueAsNumber
                if(Number.isFinite(next))update(limit===2?Math.round(next*100)/100:Math.round(next))
                e.target.value=String(Number.isFinite(next)?clamp(next,-limit,limit):value)
              }}/>
          </div>
        })}
      </div>
  )
}
