import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Italic,
  Layers,
  Lock,
  Palette,
  Plus,
  Sliders,
  Trash2,
  Type,
  Unlock
} from 'lucide-react'
import {
  BLEND_MODE_OPTIONS,
  TEXT_STYLE_PRESETS,
  type CreativeBlendMode,
  type CreativeLayer,
  type TextLayerStyle
} from '../../../utils/creativeLayers'
import FontPicker, {type FontPatch} from '../FontPicker'
import {weightOf} from '../../../utils/fontRender'
import { ColorGradientSlider } from './ColorGradientSlider'

export interface LayerManagerPanelProps {
  layers: CreativeLayer[]
  selectedLayerId: string
  selectedIds: string[]
  onSelectLayer: (id: string, event?:React.MouseEvent) => void
  onLayerAction: (action:'copy'|'cut'|'paste'|'duplicate'|'delete'|'paint'|'transform'|'new'|'library') => void
  library?:boolean
  onAddAdjustmentLayer: () => void
  onAddTextLayer: () => void
  onAddSolidLayer: () => void
  onAddImageOverlayLayer: () => void
  onUpdateLayer: (id: string, patch: Partial<CreativeLayer>, commit?: boolean) => void
  onUpdateTextStyle: (id: string, patch: Partial<TextLayerStyle>, commit?: boolean) => void
  onPreviewFont: (id: string, patch: FontPatch | null) => void
  onDuplicateLayer: (id: string) => void
  onDeleteLayer: (id: string) => void
  onReorderLayer: (fromIdx: number, toIdx: number) => void
  onCommit: () => void
  disabled?: boolean
}

function LayerKindBadge({ kind }: { kind: CreativeLayer['kind'] }) {
  switch (kind) {
    case 'adjustment': return <Sliders size={12} />
    case 'text': return <Type size={12} />
    case 'solid': return <Palette size={12} />
    case 'image': return <ImageIcon size={12} />
    default: return <Layers size={12} />
  }
}

function layerKindName(kind: CreativeLayer['kind']): string {
  switch (kind) {
    case 'adjustment': return tr("调整图层")
    case 'text': return tr("文字")
    case 'solid': return tr("纯色")
    case 'mark':return tr('标注')
    case 'image': return tr("图片")
    default: return tr("原图")
  }
}

/**
 * IR Prism Phase 2 Left-Drawer Layer Panel:
 * - Strong selection indicator: 3px left accent bar + crisp neutral highlight (zero card clutter).
 * - Adding an Adjustment Layer inserts & selects it at top WITHOUT forcing the Tool Library open;
 *   bottom Effect Chain immediately locks onto the selected adjustment layer's pipeline.
 * - Bottom docked creation bar + selected layer Blend Mode, Opacity & Text Typography controls.
 */
export const LayerManagerPanel = memo(function LayerManagerPanel({
  layers,
  selectedLayerId,
  onSelectLayer, selectedIds, onLayerAction, library,
  onAddAdjustmentLayer,
  onAddTextLayer,
  onAddSolidLayer,
  onAddImageOverlayLayer,
  onUpdateLayer,
  onUpdateTextStyle, onPreviewFont,
  onDuplicateLayer,
  onDeleteLayer,
  onReorderLayer,
  onCommit,
  disabled = false
}: LayerManagerPanelProps) {
  useInterfaceLanguage()
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [overIdx, setOverIdx] = useState<number | null>(null)
  const [context,setContext]=useState<{left:number;top:number}>()
  useEffect(()=>{
    if(!context)return
    const dismiss=(e:PointerEvent)=>{if(!(e.target as HTMLElement)?.closest('.creative-layer-menu'))setContext(undefined)}
    document.addEventListener('pointerdown',dismiss,true)
    return ()=>document.removeEventListener('pointerdown',dismiss,true)
  },[context])

  const selectedLayer = layers.find(l => l.id === selectedLayerId) ?? layers[layers.length - 1]
  // A delayed face lookup may finish after a layer switch, close or lock.
  // Keep one commit target for the current render, independent of preview renders.
  const fontTarget = useRef({ layer:selectedLayer, disabled, update:onUpdateTextStyle })
  useLayoutEffect(() => {
    fontTarget.current = { layer:selectedLayer, disabled, update:onUpdateTextStyle }
    return () => { fontTarget.current.disabled = true }
  }, [selectedLayer, disabled, onUpdateTextStyle])
  const previewFont = useCallback((patch: FontPatch | null) => {
    const {layer, disabled} = fontTarget.current
    if (layer?.id !== selectedLayerId || (patch && (disabled || layer.locked))) return
    onPreviewFont(selectedLayerId, patch)
  }, [onPreviewFont, selectedLayerId])
  const chooseFont = useCallback((patch: FontPatch) => {
    const {layer, disabled, update} = fontTarget.current
    if (layer?.id !== selectedLayerId || disabled || layer.locked || !layer.text) return
    previewFont(null)
    update(layer.id, patch, true)
  }, [previewFont, selectedLayerId])
  // Top-to-bottom visual stacking order (top adjustment layers affect all layers beneath them)
  const displayOrder = [...layers].reverse()

  const commands=[
    ['duplicate',tr("创建副本"),'Ctrl+J'],['copy',tr("复制图层"),'Ctrl+C'],['cut',tr("剪切图层"),'Ctrl+X'],['paste',tr("粘贴图层"),'Ctrl+V'],
    ['transform',tr("自由变换"),'Ctrl+T'],['paint',tr("送到画册修绘"),''],['new',tr("添加本地图片"),''],['delete',tr("删除图层"),'Del']
  ] as const

  return (
    <div className="ilm-panel prism-layer-panel" data-layer-panel="true">
      <div className="creative-layer-bar">
        <span>{selectedIds.length>1?tr("已选择 ")+selectedIds.length+tr(" 层"):layers.length+tr(" 个图层")}</span>
        {library&&<button disabled={disabled} type="button" data-prism-library onClick={()=>onLayerAction('library')}>{tr("IR 素材库")}</button>}
        <button type="button" title={tr("送到画册修绘")} data-prism-paint disabled={disabled||selectedIds.length!==1} onClick={()=>onLayerAction('paint')}>{tr("修绘")}</button>
        <button type="button" title={tr("图层操作")} data-layer-actions disabled={disabled} onClick={e=>{
          const box=e.currentTarget.getBoundingClientRect()
          setContext({left:Math.max(0,box.left-115),top:box.bottom})
        }}>•••</button>
      </div>
      {context&&<div role="menu" className="creative-layer-menu" style={context} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setContext(undefined)}}}>
        {commands.map(([key,label,hot])=><button key={key} role="menuitem" type="button" data-layer-command={key}
          onClick={()=>{setContext(undefined);onLayerAction(key)}}>{label}<small>{hot}</small></button>)}
      </div>}
      {/* Scrollable Layer Stack + Active Layer Properties */}
      <div className="prism-layer-scroll">
        <div className="ilm-stack prism-layer-stack" role="list" aria-label={tr('非破坏图层栈')}>
          {displayOrder.map(layer => {
            const realIdx = layers.findIndex(x => x.id === layer.id)
            const active = selectedIds.includes(layer.id)
            const displayName = layer.kind === 'base' && layer.name === '原图底层' ? tr(layer.name) : layer.name
            const fxCount = layer.kind === 'adjustment'||layer.kind==='image' ? (layer.effects?.filter(n => n.enabled).length ?? 0) : 0
            return (
              <div
                key={layer.id}
                role="listitem"
                draggable={!disabled && !layer.locked}
                data-layer-id={layer.id}
                data-layer-kind={layer.kind}
                data-layer-selected={active ? 'true' : 'false'}
                className={`prism-layer-row ${active ? 'is-selected' : ''} ${!layer.visible ? 'is-hidden' : ''} ${overIdx === realIdx && dragIdx !== null && dragIdx !== realIdx ? 'is-drop-target' : ''}`}
                onClick={e => onSelectLayer(layer.id,e)}
                onContextMenu={e=>{
                  e.preventDefault();e.stopPropagation()
                  if(!active)onSelectLayer(layer.id)
                  setContext({left:Math.max(8,Math.min(e.clientX,window.innerWidth-210)),top:Math.max(8,Math.min(e.clientY,window.innerHeight-276))})
                }}
                onDragStart={e => {
                  if (layer.locked) return
                  setDragIdx(realIdx)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(realIdx))
                }}
                onDragOver={e => {
                  if (dragIdx === null) return
                  e.preventDefault()
                  setOverIdx(realIdx)
                }}
                onDragLeave={() => { if (overIdx === realIdx) setOverIdx(null) }}
                onDrop={e => {
                  e.preventDefault()
                  if (dragIdx !== null && dragIdx !== realIdx) {
                    const target = realIdx
                    onReorderLayer(dragIdx, target)
                  }
                  setDragIdx(null)
                  setOverIdx(null)
                }}
                onDragEnd={() => { setDragIdx(null); setOverIdx(null) }}
              >
                <button
                  type="button"
                  className="ilm-icon-btn"
                  title={layer.visible ? tr('隐藏图层') : tr('显示图层')}
                  aria-label={layer.visible ? tr("隐藏{}", displayName) : tr("显示{}", displayName)}
                  onClick={e => {
                    e.stopPropagation()
                    onUpdateLayer(layer.id, { visible: !layer.visible }, true)
                  }}
                >
                  {layer.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                </button>

                <span className={`ilm-kind-chip is-${layer.kind}`} title={layerKindName(layer.kind)}>
                  <LayerKindBadge kind={layer.kind} />
                </span>

                <div className="ilm-row-main">
                  {renamingId === layer.id ? (
                    <input
                      className="ilm-rename-input"
                      value={renameText}
                      autoFocus
                      onClick={e => e.stopPropagation()}
                      onChange={e => setRenameText(e.currentTarget.value)}
                      onBlur={() => {
                        const trimmed = renameText.trim()
                        if (trimmed) onUpdateLayer(layer.id, { name: trimmed }, true)
                        setRenamingId(null)
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setRenamingId(null)
                      }}
                    />
                  ) : (
                    <strong
                      className="ilm-row-name"
                      onDoubleClick={e => {
                        e.stopPropagation()
                        setRenamingId(layer.id)
                        setRenameText(layer.name)
                      }}
                      title={tr('双击重命名图层')}
                    >
                      {displayName}
                    </strong>
                  )}
                  <small className="ilm-row-meta">
                    {layer.mask?'◩ ':''}{layer.kind === 'adjustment'
                      ? tr("{} 项效果 · {}%", fxCount, layer.opacity)
                      : layer.kind === 'text'
                        ? `${(layer.text?.content || '').slice(0, 12) || tr("空文字")} · ${layer.opacity}%`
                        : `${tr(layerKindName(layer.kind))} · ${layer.opacity}%`}
                  </small>
                </div>

                <div className="ilm-row-ops">
                  <button
                    type="button"
                    className="ilm-icon-btn"
                    title={layer.locked ? tr('解锁图层') : tr('锁定图层')}
                    onClick={e => {
                      e.stopPropagation()
                      onUpdateLayer(layer.id, { locked: !layer.locked }, true)
                    }}
                  >
                    {layer.locked ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                  {layer.kind !== 'base' && (
                    <>
                      <button
                        type="button"
                        className="ilm-icon-btn"
                        title={tr('复制图层')}
                        onClick={e => { e.stopPropagation(); onDuplicateLayer(layer.id) }}
                      >
                        <Copy size={11} />
                      </button>
                      <button
                        type="button"
                        className="ilm-icon-btn is-danger"
                        title={tr('删除图层')}
                        onClick={e => { e.stopPropagation(); onDeleteLayer(layer.id) }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Selected Layer Properties (Blend Mode, Opacity, Kind-specific Controls) */}
        {selectedLayer && (
          <div className="ilm-props prism-layer-props" data-layer-props={selectedLayer.kind}>
            <div className="prism-props-heading">{selectedLayer.kind === 'base' ? tr(selectedLayer.name) : selectedLayer.name}</div>

            <div className="ilm-blend-row">
              <label htmlFor="ilm-blend-select">{tr('混合模式')}</label>
              <select
                id="ilm-blend-select"
                disabled={disabled || selectedLayer.locked}
                value={selectedLayer.blendMode}
                onChange={e => onUpdateLayer(selectedLayer.id, { blendMode: e.currentTarget.value as CreativeBlendMode }, true)}
              >
                {BLEND_MODE_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{tr(o.label)}</option>
                ))}
              </select>
            </div>

            <ColorGradientSlider
              label={tr('不透明度')}
              value={selectedLayer.opacity}
              min={0}
              max={100}
              unit="%"
              defaultValue={100}
              disabled={disabled || selectedLayer.locked}
              onChange={opacity => onUpdateLayer(selectedLayer.id, { opacity }, false)}
              onCommit={onCommit}
            />

            {selectedLayer.kind === 'adjustment' && (
              <p className="prism-adj-hint">
                {tr("底部效果链已锁定至此调整图层（当前")} {selectedLayer.effects?.length ?? 0} {tr("个节点），效果将非破坏性地作用于其下方全部图层。")}
              </p>
            )}

            {selectedLayer.kind === 'solid' && (
              <div className="ilm-color-row">
                <label>{tr('填充颜色')}</label>
                <input
                  type="color"
                  disabled={disabled || selectedLayer.locked}
                  value={selectedLayer.solidColor || '#5b95ff'}
                  onChange={e => onUpdateLayer(selectedLayer.id, { solidColor: e.currentTarget.value }, true)}
                />
              </div>
            )}

            {selectedLayer.kind === 'image' && (
              <div className="irc-slider-stack">
                <ColorGradientSlider
                  label={tr('缩放')}
                  value={Math.round((selectedLayer.scale ?? 0.6) * 100)}
                  min={10}
                  max={300}
                  unit="%"
                  defaultValue={60}
                  disabled={disabled || selectedLayer.locked}
                  onChange={v => onUpdateLayer(selectedLayer.id, { scale: v / 100 }, false)}
                  onCommit={onCommit}
                />
                <ColorGradientSlider
                  label={tr('旋转')}
                  value={selectedLayer.rotation ?? 0}
                  min={-180}
                  max={180}
                  unit="°"
                  defaultValue={0}
                  disabled={disabled || selectedLayer.locked}
                  onChange={rotation => onUpdateLayer(selectedLayer.id, { rotation }, false)}
                  onCommit={onCommit}
                />
              </div>
            )}

            {selectedLayer.kind === 'text' && selectedLayer.text && (() => {
              const t = selectedLayer.text
              const locked = disabled || selectedLayer.locked
              const bold = weightOf(t) >= 600
              return (
                <div className="ilm-text-editor" data-text-inspector="true">
                  <textarea
                    className="ilm-textarea"
                    rows={3}
                    dir="auto"
                    spellCheck={false}
                    onKeyDown={e => {
                      e.stopPropagation()
                      if (e.nativeEvent.isComposing) return
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      }
                    }}
                    disabled={locked}
                    aria-label={tr('文字内容')}
                    placeholder={tr('输入文字，Ctrl + Enter 完成')}
                    value={t.content}
                    onChange={e => onUpdateTextStyle(selectedLayer.id, { content: e.currentTarget.value }, false)}
                    onBlur={onCommit}
                  />

                  <div className="ilm-style-presets">
                    {TEXT_STYLE_PRESETS.map(preset => (
                      <button
                        key={preset.id}
                        type="button"
                        className="prism-tbtn"
                        disabled={locked}
                        onClick={() => onUpdateTextStyle(selectedLayer.id, preset.patch, true)}
                      >
                        {tr(preset.name)}
                      </button>
                    ))}
                  </div>

                  <FontPicker key={selectedLayer.id} context="prism" style={t} sample={t.content}
                    disabled={locked} onPreview={previewFont} onChange={chooseFont}/>

                  <div className="ilm-text-format-bar">
                    <button
                      type="button"
                      className={`prism-tbtn is-icon ${bold ? 'is-active' : ''}`}
                      disabled={locked}
                      aria-pressed={bold}
                      title={tr('粗体')}
                      onClick={() => onUpdateTextStyle(selectedLayer.id, { bold: !bold, fontWeight: bold ? 400 : 700 }, true)}
                    >
                      <Bold size={12} />
                    </button>
                    <button
                      type="button"
                      className={`prism-tbtn is-icon ${t.italic ? 'is-active' : ''}`}
                      disabled={locked}
                      aria-pressed={t.italic}
                      title={tr('斜体')}
                      onClick={() => onUpdateTextStyle(selectedLayer.id, { italic: !t.italic }, true)}
                    >
                      <Italic size={12} />
                    </button>
                    <i className="prism-vsep" aria-hidden="true" />
                    {([['left', AlignLeft, tr("左对齐")], ['center', AlignCenter, tr("居中对齐")], ['right', AlignRight, tr("右对齐")]] as const).map(([a, Icon, tip]) => (
                      <button
                        key={a}
                        type="button"
                        className={`prism-tbtn is-icon ${t.align === a ? 'is-active' : ''}`}
                        disabled={locked}
                        aria-pressed={t.align === a}
                        title={tip}
                        onClick={() => onUpdateTextStyle(selectedLayer.id, { align: a }, true)}
                      >
                        <Icon size={12} />
                      </button>
                    ))}
                    <i className="prism-vsep" aria-hidden="true" />
                    <input
                      type="color"
                      className="ilm-color-swatch"
                      disabled={locked}
                      title={tr('文字颜色')}
                      aria-label={tr('文字颜色')}
                      value={t.color.startsWith('#') ? t.color : '#ffffff'}
                      onChange={e => onUpdateTextStyle(selectedLayer.id, { color: e.currentTarget.value }, true)}
                    />
                  </div>

                  <div className="irc-slider-stack">
                    <ColorGradientSlider label={tr('字号')} value={t.fontSize} min={14} max={180} defaultValue={54} unit=" px" disabled={locked} onChange={fontSize => onUpdateTextStyle(selectedLayer.id, { fontSize }, false)} onCommit={onCommit} />
                    <ColorGradientSlider label={tr('字间距')} value={t.letterSpacing} min={-4} max={36} defaultValue={2} unit=" px" disabled={locked} onChange={letterSpacing => onUpdateTextStyle(selectedLayer.id, { letterSpacing }, false)} onCommit={onCommit} />
                    <ColorGradientSlider label={tr('行距')} value={t.lineHeight} min={0.9} max={2.4} step={0.05} precision={2} defaultValue={1.3} disabled={locked} onChange={lineHeight => onUpdateTextStyle(selectedLayer.id, { lineHeight }, false)} onCommit={onCommit} />
                    <ColorGradientSlider label={tr('旋转')} value={selectedLayer.rotation ?? 0} min={-180} max={180} defaultValue={0} unit="°" disabled={locked} onChange={rotation => onUpdateLayer(selectedLayer.id, { rotation }, false)} onCommit={onCommit} />
                    <ColorGradientSlider label={tr('描边宽')} value={t.strokeWidth} min={0} max={16} step={0.5} precision={1} defaultValue={0} unit=" px" disabled={locked} onChange={strokeWidth => onUpdateTextStyle(selectedLayer.id, { strokeWidth }, false)} onCommit={onCommit} />
                    <ColorGradientSlider label={tr('阴影')} value={t.shadowBlur} min={0} max={36} defaultValue={12} unit=" px" disabled={locked} onChange={shadowBlur => onUpdateTextStyle(selectedLayer.id, { shadowBlur }, false)} onCommit={onCommit} />
                  </div>

                  <div className="ilm-text-extras">
                    <label className="iep-check-row">
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={t.bgEnabled}
                        onChange={e => onUpdateTextStyle(selectedLayer.id, { bgEnabled: e.currentTarget.checked }, true)}
                      />
                      <span>{tr('启用文字底板')}</span>
                    </label>
                    <div className="ilm-mini-colors">
                      <label>{tr('描边')}<input type="color" disabled={locked} value={t.strokeColor.startsWith('#') ? t.strokeColor : '#11131a'} onChange={e => onUpdateTextStyle(selectedLayer.id, { strokeColor: e.currentTarget.value }, true)} /></label>
                      {t.bgEnabled && (
                        <label>{tr('底板')}<input type="color" disabled={locked} value={t.bgColor.startsWith('#') ? t.bgColor : '#141824'} onChange={e => onUpdateTextStyle(selectedLayer.id, { bgColor: e.currentTarget.value }, true)} /></label>
                      )}
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        )}
      </div>

      {/* Bottom Docked Quick Layer Creation Bar */}
      <div className="prism-layer-create-dock">
        <button
          type="button"
          className="prism-create-btn is-primary"
          data-add-layer="adjustment"
          disabled={disabled}
          title={tr("在列表顶部新建调整图层（可挂载独立效果管线作用于下方全部图层）")}
          onClick={onAddAdjustmentLayer}
        >
          <Plus size={12} /><span>{tr('调整图层')}</span>
        </button>
        <button
          type="button"
          className="prism-create-btn"
          data-add-layer="text"
          disabled={disabled}
          title={tr('新建画布文字图层')}
          onClick={onAddTextLayer}
        >
          <Type size={12} /><span>{tr('文字')}</span>
        </button>
        <button
          type="button"
          className="prism-create-btn"
          data-add-layer="solid"
          disabled={disabled}
          title={tr('新建纯色叠加层')}
          onClick={onAddSolidLayer}
        >
          <Palette size={12} /><span>{tr('纯色')}</span>
        </button>
        <button
          type="button"
          className="prism-create-btn"
          data-add-layer="image"
          disabled={disabled}
          title={tr('导入本地图片作为叠加层')}
          onClick={onAddImageOverlayLayer}
        >
          <ImageIcon size={12} /><span>{tr('叠图')}</span>
        </button>
      </div>
    </div>
  )
})
