import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useCallback, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Eraser, PaintBucket,
  Hand,
  MoreHorizontal,
  Move,
  Redo2,
  SlidersHorizontal,
  Trash2,
  Undo2
} from 'lucide-react'
import { FloatingInkShell } from './FloatingInkShell'
import { InkColorPicker } from './InkColorPicker'
import { pens, Slider } from './InkSettings'
import { clamp } from '../../utils/bookArt'
import type { Dock, Pen, Tip } from '../../utils/brushEngine'

const ISLAND_STORAGE_KEY = 'ir-art-island-v1'
const DEFAULT_OPEN_POS: Dock = [0.5, 0]
const DEFAULT_MINI_POS: Dock = [0.5, 0]

type IslandPrefs = {
  folded: boolean
  open: Dock
  mini: Dock
}

function loadIslandPrefs(): IslandPrefs {
  try {
    const raw = localStorage.getItem(ISLAND_STORAGE_KEY)
    if (!raw) return { folded: false, open: DEFAULT_OPEN_POS, mini: DEFAULT_MINI_POS }
    const p = JSON.parse(raw) as Partial<IslandPrefs>
    const validDock = (d: unknown, fb: Dock): Dock =>
      Array.isArray(d) && d.length === 2 && Number.isFinite(d[0]) && Number.isFinite(d[1])
        ? [clamp(d[0]), clamp(d[1])]
        : fb
    return {
      folded: Boolean(p.folded),
      open: validDock(p.open, DEFAULT_OPEN_POS),
      mini: validDock(p.mini, DEFAULT_MINI_POS)
    }
  } catch {
    return { folded: false, open: DEFAULT_OPEN_POS, mini: DEFAULT_MINI_POS }
  }
}

function saveIslandPrefs(next: IslandPrefs) {
  try {
    localStorage.setItem(ISLAND_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
}

export type ArtIslandTool = Pen | 'erase' | 'pan' | 'bucket'

type Props = {
  tool: ArtIslandTool
  pen: Pen
  tip: Tip
  recentColors: string[]
  wholeErase: boolean
  eraserDiameter: number
  transforming: boolean
  canUndo: boolean
  canRedo: boolean
  paper: string
  disabled?: boolean
  onSelectTool: (tool: ArtIslandTool) => void
  onUpdateTip: (patch: Partial<Tip>) => void
  onCommitColor: (hexColor: string) => void
  onSetWholeErase: (whole: boolean) => void
  onSetEraserDiameter: (size: number) => void
  onStartTransform: () => void
  onUndo: () => void
  onRedo: () => void
  onClearLayer: () => void
  onSetPaper: (paper: string) => void
}

const SIZE_PRESETS = [1, 3, 6, 12, 24, 48]
const ERASER_PRESETS = [8, 16, 28, 48, 80, 140]

export function ArtInkIsland({
  tool,
  pen,
  tip,
  recentColors,
  wholeErase,
  eraserDiameter,
  transforming,
  canUndo,
  canRedo,
  paper,
  disabled,
  onSelectTool,
  onUpdateTip,
  onCommitColor,
  onSetWholeErase,
  onSetEraserDiameter,
  onStartTransform,
  onUndo,
  onRedo,
  onClearLayer,
  onSetPaper
}: Props) {
  useUiLocale()

  const [prefs, setPrefs] = useState<IslandPrefs>(loadIslandPrefs)
  const [panel, setPanel] = useState<'' | 'color' | 'tip' | 'more' | 'clear'>('')

  const updatePrefs = useCallback((patch: Partial<IslandPrefs>) => {
    setPrefs(prev => {
      const next = { ...prev, ...patch }
      saveIslandPrefs(next)
      return next
    })
  }, [])

  const closePanel = useCallback(() => setPanel(''), [])
  const togglePanel = (target: 'color' | 'tip' | 'more' | 'clear') => {
    if (disabled && target !== 'more') return
    setPanel(cur => (cur === target ? '' : target))
  }

  const folded = prefs.folded
  const posKey = folded ? 'mini' : 'open'
  const ActiveIcon = tool==='bucket'?PaintBucket:tool === 'erase'
    ? Eraser
    : tool === 'pan'
      ? Hand
      : (pens.find(([id]) => id === tool)?.[2] ?? pens[0][2])

  const activeSizeLabel = tool === 'erase'
    ? (wholeErase ? ui("整笔") : `${eraserDiameter}`)
    : `${tip.size}`

  const panelContent = panel === 'color' ? (
    <div className="art-island-pop-body">
      <div className="ir-ink-row">
        <strong>{ui("画笔颜色")}</strong>
        <small>{tip.color.toUpperCase()}</small>
      </div>
      <InkColorPicker
        color={tip.color}
        recent={recentColors}
        disabled={disabled}
        compact
        onChange={color => {
          if (tool === 'erase' || tool === 'pan') onSelectTool(pen)
          onUpdateTip({ color })
        }}
        onCommit={color => {
          if (tool === 'erase' || tool === 'pan') onSelectTool(pen)
          onCommitColor(color)
        }}
      />
      <Slider label={ui("不透明度")} value={tip.opacity} min={1} set={opacity => onUpdateTip({ opacity })} />
    </div>
  ) : panel === 'tip' ? (
    <div className="art-island-pop-body">
      {tool === 'erase' ? (
        <>
          <div className="ir-ink-row">
            <strong>{ui("橡皮擦设置")}</strong>
            <small>{wholeErase ? ui("整笔删除") : ui("局部 {}px", eraserDiameter)}</small>
          </div>
          <div className="art-mode-seg" role="group" aria-label={ui("橡皮擦模式")}>
            <button type="button" aria-pressed={!wholeErase} onClick={() => onSetWholeErase(false)}>{ui("局部擦除")}</button>
            <button type="button" aria-pressed={wholeErase} onClick={() => onSetWholeErase(true)}>{ui("整笔擦除")}</button>
          </div>
          {!wholeErase && (
            <>
              <Slider label={ui("橡皮直径")} min={4} max={240} unit="px" value={eraserDiameter} set={onSetEraserDiameter} />
              <div className="ir-sizes">
                {ERASER_PRESETS.map(n => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={n === eraserDiameter}
                    onClick={() => onSetEraserDiameter(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="ir-ink-row">
            <strong>{ui("笔尖与平滑")}</strong>
            <span
              className="art-tip-dot-preview"
              style={{
                background: tip.color,
                opacity: tip.opacity / 100,
                height: Math.min(20, Math.max(2, tip.size))
              }}
            />
          </div>
          <Slider label={ui("笔尖大小")} min={1} max={120} unit="px" value={tip.size} set={size => onUpdateTip({ size })} />
          <div className="ir-sizes">
            {SIZE_PRESETS.map(n => (
              <button
                key={n}
                type="button"
                aria-pressed={n === tip.size}
                onClick={() => onUpdateTip({ size: n })}
              >
                {n}
              </button>
            ))}
          </div>
          <Slider label={ui("笔迹平滑")} value={tip.smooth} set={smooth => onUpdateTip({ smooth })} />
          <Slider label={ui("不透明度")} value={tip.opacity} min={1} set={opacity => onUpdateTip({ opacity })} />
        </>
      )}
    </div>
  ) : panel === 'more' ? (
    <div className="art-island-more-menu">
      <div className="art-more-section">
        <small>{ui("画纸底色")}</small>
        <div className="art-mode-seg">
          <button type="button" aria-pressed={paper === '#ffffff'} onClick={() => { onSetPaper('#ffffff'); closePanel() }}>{ui("纯白纸")}</button>
          <button type="button" aria-pressed={paper === '#faf6ee'} onClick={() => { onSetPaper('#faf6ee'); closePanel() }}>{ui("暖和纸")}</button>
          <button type="button" aria-pressed={paper === 'transparent'} onClick={() => { onSetPaper('transparent'); closePanel() }}>{ui("透明底")}</button>
        </div>
      </div>
      <div className="art-more-sep" />
      <button
        type="button"
        className="art-more-item is-danger"
        disabled={disabled}
        onClick={() => setPanel('clear')}
      >
        <Trash2 size={14} />
        <span>{ui("清空当前图层…")}</span>
      </button>
    </div>
  ) : panel === 'clear' ? (
    <div className="art-island-confirm">
      <span>{ui("确认清空当前图层的全部笔迹？")}</span>
      <div className="art-island-confirm-actions">
        <button type="button" onClick={closePanel}>{ui("取消")}</button>
        <button
          type="button"
          className="is-danger"
          onClick={() => {
            onClearLayer()
            closePanel()
          }}
        >
          {ui("确认清空")}
        </button>
      </div>
    </div>
  ) : null

  return (
    <FloatingInkShell
      folded={folded}
      pos={prefs[posKey]}
      defaultPos={folded ? DEFAULT_MINI_POS : DEFAULT_OPEN_POS}
      insets={{ top: 48, bottom: 64, left: 12, right: 12 }}
      panelOpen={Boolean(panel)}
      panelKey={panel}
      panelContent={panelContent}
      onCommitPos={nextPos => updatePrefs({ [posKey]: nextPos })}
      onClosePanel={closePanel}
    >
      {folded ? (
        <button
          type="button"
          className="art-island-mini-btn"
          title={ui("展开画笔灵动岛")}
          aria-label={ui("展开画笔灵动岛")}
          onClick={() => {
            closePanel()
            updatePrefs({ folded: false })
          }}
        >
          <ActiveIcon size={15} />
          <i className="ir-dot" style={{ background: tip.color }} />
          <span>{activeSizeLabel}</span>
          <ChevronUp size={14} />
        </button>
      ) : (
        <>
          {pens.map(([id, name, Icon]) => (
            <button
              key={id}
              type="button"
              title={name}
              aria-label={name}
              aria-pressed={!transforming && tool === id}
              disabled={disabled}
              onClick={() => {
                onSelectTool(id)
                closePanel()
              }}
            >
              <Icon size={16} />
            </button>
          ))}
          <button
            type="button"
            title={wholeErase ? ui("整笔橡皮擦 (E)") : ui("局部橡皮擦 (E)")}
            aria-label={ui("橡皮擦")}
            aria-pressed={!transforming && tool === 'erase'}
            disabled={disabled}
            onClick={() => {
              onSelectTool('erase')
              closePanel()
            }}
          >
            <Eraser size={16} />
          </button>
          <button type="button" title={ui("油漆桶 (G)")} aria-label={ui("油漆桶")} aria-pressed={tool==='bucket'} disabled={disabled}
            onClick={()=>{onSelectTool('bucket');closePanel()}}><PaintBucket size={16}/></button>
          <button
            type="button"
            title={ui("平移画布 (按住空格)")}
            aria-label={ui("平移画布")}
            aria-pressed={tool === 'pan'}
            onClick={() => {
              onSelectTool(tool === 'pan' ? pen : 'pan')
              closePanel()
            }}
          >
            <Hand size={15} />
          </button>
          <button
            type="button"
            title={ui("自由变换当前图层 (Ctrl+T)")}
            aria-label={ui("自由变换")}
            aria-pressed={transforming}
            disabled={disabled && !transforming}
            onClick={() => {
              closePanel()
              onStartTransform()
            }}
          >
            <Move size={15} />
          </button>
          <em aria-hidden="true" />
          <button
            type="button"
            className="art-island-color-btn"
            title={ui("画笔颜色")}
            aria-label={ui("颜色")}
            aria-pressed={panel === 'color'}
            disabled={disabled}
            onClick={() => togglePanel('color')}
          >
            <i className="ir-dot" style={{ background: tip.color }} />
          </button>
          <button
            type="button"
            title={tool === 'erase' ? ui("橡皮擦直径与模式") : ui("笔尖大小与平滑")}
            aria-label={ui("快捷尺寸")}
            aria-pressed={panel === 'tip'}
            disabled={disabled}
            onClick={() => togglePanel('tip')}
          >
            <SlidersHorizontal size={14} />
            <span>{activeSizeLabel}</span>
          </button>
          <em aria-hidden="true" />
          <button
            type="button"
            title={ui("撤销 (Ctrl+Z)")}
            aria-label={ui("撤销")}
            disabled={disabled || !canUndo}
            onClick={onUndo}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            title={ui("重做 (Ctrl+Y)")}
            aria-label={ui("重做")}
            disabled={disabled || !canRedo}
            onClick={onRedo}
          >
            <Redo2 size={15} />
          </button>
          <button
            type="button"
            title={ui("更多画布操作")}
            aria-label={ui("更多")}
            aria-pressed={panel === 'more' || panel === 'clear'}
            onClick={() => togglePanel('more')}
          >
            <MoreHorizontal size={15} />
          </button>
          <button
            type="button"
            title={ui("收起画笔灵动岛")}
            aria-label={ui("收起画笔灵动岛")}
            onClick={() => {
              closePanel()
              updatePrefs({ folded: true })
            }}
          >
            <ChevronDown size={15} />
          </button>
        </>
      )}
    </FloatingInkShell>
  )
}
