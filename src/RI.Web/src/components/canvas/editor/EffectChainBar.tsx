import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useState, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { readEffect } from '../../../utils/effectClipboard'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Plus,
  RotateCcw,
  Sliders,
  Trash2
} from 'lucide-react'
import { EFFECT_CATALOG, type AnyEffectNode, type EffectType } from '../../../utils/imageEffects'
import { EffectVisualTileArt } from './EffectToolLibrary'

export interface EffectChainBarProps {
  preferredHeight: number
  onHeightChange: (height:number) => void
  effects: AnyEffectNode[]
  selectedId: string | null
  /** Pipeline context: main image vs specific adjustment layer */
  pipelineKind?: 'base' | 'adjustment' | 'image'
  /** Strong context lock label shown at far left (e.g. '原图' or '调整图层 1') */
  pipelineName: string
  /** Whether all effects are temporarily bypassed */
  allBypassed?: boolean
  onToggleBypassAll?: () => void
  onSelect: (id: string) => void
  onAdd: (type: EffectType, insertIndex?: number) => void
  onOpenToolLibrary: () => void
  toolLibraryActive?: boolean
  onToggle: (id: string) => void
  onDuplicate: (id: string) => void
  onTransfer: (id: string, cut: boolean) => void
  onPaste: (afterId?: string) => void
  onDelete: (id: string) => void
  onReorder: (fromIndex: number, toIndex: number) => void
  onResetNode: (id: string) => void
  onClearAll: () => void
  disabled?: boolean
}

/**
 * IR Prism Phase 2 Bottom Effect Chain Dock:
 * - Permanent strong context lock badge on the far left ("作用于[图标] 调整图层 1" / "原图").
 * - Renders ordered effect nodes left-to-right with matching dark optical SVG icons and 2px category color bar.
 * - Accepts drag-and-drop from the slide-out Tool Library drawer with glowing insertion beam.
 * - Empty pipeline shows gentle non-intrusive guidance ("点击 + 添加效果到此调整图层") without forcing tool drawer open.
 */
export const EffectChainBar = memo(function EffectChainBar({
  preferredHeight,
  onHeightChange,
  effects,
  selectedId,
  pipelineKind = 'base',
  pipelineName,
  allBypassed = false,
  onToggleBypassAll,
  onSelect,
  onAdd,
  onOpenToolLibrary,
  toolLibraryActive = false,
  onToggle,
  onDuplicate,
  onTransfer,
  onPaste,
  onDelete,
  onReorder,
  onResetNode,
  onClearAll,
  disabled
}: EffectChainBarProps) {
  useInterfaceLanguage()
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [insertSlot, setInsertSlot] = useState<number | null>(null)
  const [dropActive, setDropActive] = useState(false)

  const selectedIndex = selectedId ? effects.findIndex(n => n.id === selectedId) : -1
  const selectedNode = selectedIndex >= 0 ? effects[selectedIndex] : null

  const track = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{x:number;y:number;id?:string;paste:boolean}>()
  const menuNode = menu?.id ? effects.find(node => node.id === menu.id) : undefined
  const [liveHeight, setLiveHeight] = useState<number>()
  const resized = !!(liveHeight || preferredHeight)
  const height = liveHeight ?? (preferredHeight || 156)
  const drag = useRef<{start:number; height:number; next?:number} | null>(null)
  const remember = (value: number) => {
    const next = value ? Math.max(114, Math.min(320, Math.round(value))) : 0
    setLiveHeight(undefined)
    if (next !== preferredHeight) onHeightChange(next)
  }
  const openMenu = (x:number, y:number, id?:string) => {
    if (disabled) return
    if (id) onSelect(id)
    setMenu({ x, y, id, paste: !!readEffect() })
  }
  useLayoutEffect(() => {
    if (!menu) return
    const popup = menuRef.current!
    const anchor = dock.current!
    const restore = (document.activeElement as HTMLElement)?.closest<HTMLElement>('.ir-prism-editor')
      ?? anchor.closest<HTMLElement>('.ir-prism-editor')
    // Use the browser top layer to escape the dock's clipped horizontal scroller.
    if (typeof popup.showPopover === 'function') popup.showPopover()
    const bounds = popup.getBoundingClientRect()
    popup.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8)) + 'px'
    popup.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8)) + 'px'
    const first = popup.querySelector<HTMLElement>('button:enabled')
    ;(first ?? popup).focus({ preventScroll:true })
    const close = () => setMenu(undefined)
    const outside = (e: Event) => { if (!popup.contains(e.target as Node)) close() }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      const refocus = popup.contains(document.activeElement) || document.activeElement === document.body
      if (popup.matches(':popover-open')) popup.hidePopover()
      if (refocus) restore?.focus({preventScroll:true})
    }
  }, [menu])
  const item = (label: string, shortcut: string, run: () => void, blocked = false) => (
    <button role="menuitem" disabled={blocked || disabled} type="button" onClick={() => { setMenu(undefined); run() }}>
      {tr(label)}{shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )

  useLayoutEffect(() => {
    const row = track.current
    const tile = row?.querySelector<HTMLElement>('.prism-chain-node.is-selected')
    if (!row || !tile) return
    const view = row.getBoundingClientRect(), box = tile.getBoundingClientRect()
    if (box.right > view.right) row.scrollLeft += box.right - view.right + 6
    else if (box.left < view.left) row.scrollLeft -= view.left - box.left + 6
  }, [selectedId, selectedIndex])

  const handleTrackDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return
    const types = Array.from(e.dataTransfer.types || [])
    if (dragIdx !== null || types.includes('application/x-ir-effect-type')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = dragIdx !== null ? 'move' : 'copy'
      setDropActive(true)
      const row = track.current
      if (!row) return
      const bounds = row.getBoundingClientRect()
      if (e.clientX > bounds.right - 26) row.scrollLeft += 12
      if (e.clientX < bounds.left + 26) row.scrollLeft -= 12
      const slot = [...row.querySelectorAll<HTMLElement>('.iep-node-slot')].findIndex(cell => {
        const r = cell.getBoundingClientRect()
        return e.clientX < r.left + r.width / 2
      })
      setInsertSlot(slot < 0 ? effects.length : slot)
    }
  }

  const handleTrackDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (disabled) return
    const toolType = e.dataTransfer.getData('application/x-ir-effect-type') as EffectType
    const targetIdx = insertSlot ?? effects.length
    setDropActive(false)
    setInsertSlot(null)

    if (toolType && EFFECT_CATALOG.some(c => c.type === toolType)) {
      onAdd(toolType, targetIdx)
      return
    }
    if (dragIdx !== null) {
      const clampedTo = Math.min(effects.length - 1, targetIdx > dragIdx ? targetIdx - 1 : targetIdx)
      if (clampedTo !== dragIdx) onReorder(dragIdx, clampedTo)
      setDragIdx(null)
    }
  }

  const handleTrackDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDropActive(false)
      setInsertSlot(null)
    }
  }

  return (
    <div
      className={`iep-chain-dock prism-chain-dock ${dropActive ? 'is-drop-ready' : ''}`}
      ref={dock}
      style={{ '--preferred-chain-height': height + 'px' } as CSSProperties}
      data-effect-chain="true" data-resized={resized}
      onContextMenu={e => {
        e.preventDefault()
        const id = (e.target as HTMLElement).closest<HTMLElement>('[data-effect-id]')?.dataset.effectId
        openMenu(e.clientX, e.clientY, id)
      }}
      data-pipeline-kind={pipelineKind}
      onDragOver={handleTrackDragOver}
      onDragLeave={handleTrackDragLeave}
      onDrop={handleTrackDrop}
    >
      <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={tr('调整效果链高度')}
        aria-valuemin={114} aria-valuemax={320} aria-valuenow={height}
        className="prism-chain-resize"
        onDoubleClick={() => remember(0)}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const current = Math.max(114, dock.current?.offsetHeight || height)
          drag.current = { start:e.clientY, height:current }
        }}
        onPointerMove={e => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const size = Math.max(114, Math.min(320, Math.floor(window.innerHeight * .38),
            Math.round(drag.current.height + drag.current.start - e.clientY)))
          drag.current.next = size
          setLiveHeight(size)
        }}
        onLostPointerCapture={() => {
          if (drag.current?.next !== undefined) remember(drag.current.next)
          drag.current = null
        }}
        onKeyDown={e => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          remember((dock.current?.offsetHeight || height) + (e.key === 'ArrowUp' ? 12 : -12))
        }}
      />
      {menu && (
        <div ref={menuRef} role="menu" popover="manual" className="prism-effect-menu" tabIndex={-1}
          aria-label={tr('效果操作')} onContextMenu={e => { e.preventDefault(); e.stopPropagation() }}
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(undefined); return }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
              const i = items.indexOf(document.activeElement as HTMLButtonElement)
              items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
            } else if (e.ctrlKey || e.metaKey || e.key === 'Delete') setMenu(undefined)
          }}>
          {menuNode && item('剪切', 'Ctrl+X', () => onTransfer(menuNode.id, true))}
          {menuNode && item('复制', 'Ctrl+C', () => onTransfer(menuNode.id, false))}
          {item('粘贴', 'Ctrl+V', () => onPaste(menuNode?.id), !menu.paste)}
          {menuNode && <>
            {item('创建副本', 'Ctrl+D', () => onDuplicate(menuNode.id))}
            <hr/>
            {item(menuNode.enabled ? '禁用效果' : '启用效果', '', () => onToggle(menuNode.id))}
            {item('重置参数', '', () => onResetNode(menuNode.id))}
            <hr/>
            {item('删除', 'Delete', () => onDelete(menuNode.id))}
          </>}
        </div>
      )}
      {/* Top Strip: Strong Context Lock Badge + Pipeline Global Controls + Selected Node Actions */}
      <div className="iep-chain-toolbar prism-chain-head">
        <div className="iep-chain-leading">
          <div
            className={`prism-pipeline-lock ${pipelineKind === 'adjustment' ? 'is-adjustment' : 'is-base'}`}
            data-chain-context="true"
            data-chain-target={pipelineName}
            title={pipelineKind === 'image'?tr("正在编辑图片图层「{}」的独立效果",pipelineName):pipelineKind === 'adjustment' ? tr("正在编辑调整图层「{}」的独立效果管线", pipelineName) : tr("正在编辑原图效果管线")}
          >
            <span className="prism-pipeline-prefix">{tr('作用于')}</span>
            {pipelineKind === 'adjustment' ? <Sliders size={12} /> : <ImageIcon size={12} />}
            <strong>{pipelineName}</strong>
          </div>

          {effects.length > 0 && onToggleBypassAll && (
            <button
              type="button"
              className={`prism-tbtn ${allBypassed ? 'is-active' : ''}`}
              disabled={disabled}
              aria-pressed={allBypassed}
              aria-label={allBypassed ? tr('恢复全部效果节点') : tr('临时旁路当前图层全部效果')}
              title={allBypassed ? tr('恢复全部效果节点') : tr('临时旁路当前图层全部效果')}
              onClick={onToggleBypassAll}
            >
              {allBypassed ? <EyeOff size={12} /> : <Eye size={12} />}
              <span>{allBypassed ? tr('已旁路') : tr('旁路全部')}</span>
            </button>
          )}

          {effects.length > 0 && (
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled}
              onClick={onClearAll}
              title={tr('清空当前图层全部效果')}
              aria-label={tr('清空当前图层全部效果')}
            >
              <RotateCcw size={12} />
            </button>
          )}
        </div>

        {selectedNode && (
          <div className="prism-chain-node-ops" role="toolbar" aria-label={tr('当前节点操作')}>
            <span className="prism-chain-sel-label">
              {tr(selectedNode.name)}
            </span>
            <i className="prism-vsep" aria-hidden="true" />
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled}
              aria-pressed={selectedNode.enabled}
              title={selectedNode.enabled ? tr('关闭此效果') : tr('启用此效果')}
              aria-label={selectedNode.enabled ? tr('关闭此效果') : tr('启用此效果')}
              onClick={() => onToggle(selectedNode.id)}
            >
              {selectedNode.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled || selectedIndex <= 0}
              title={tr('左移一位')}
              aria-label={tr('左移一位')}
              onClick={() => onReorder(selectedIndex, selectedIndex - 1)}
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled || selectedIndex >= effects.length - 1}
              title={tr('右移一位')}
              aria-label={tr('右移一位')}
              onClick={() => onReorder(selectedIndex, selectedIndex + 1)}
            >
              <ChevronRight size={13} />
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled}
              title={tr('创建副本')}
              aria-label={tr('创建副本')}
              onClick={() => onDuplicate(selectedNode.id)}
            >
              <Copy size={12} />
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon"
              disabled={disabled}
              title={tr('重置节点参数')}
              aria-label={tr('重置节点参数')}
              onClick={() => onResetNode(selectedNode.id)}
            >
              <RotateCcw size={12} />
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon is-danger"
              disabled={disabled}
              title={tr('删除节点')}
              aria-label={tr('删除节点')}
              onClick={() => onDelete(selectedNode.id)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Horizontal Ordered Effect Chain Strip */}
      <div ref={track} className="iep-chain-track prism-chain-track" role="list" aria-label={tr('非破坏性效果管线')}>
        {effects.length === 0 ? (
          <div className={`prism-chain-empty ${dropActive ? 'is-drop-hover' : ''}`} data-chain-empty="true">
            <button
              type="button"
              className={`prism-chain-add-slot is-empty-trigger ${toolLibraryActive ? 'is-active' : ''}`}
              data-add-effect-trigger="true"
              disabled={disabled}
              onClick={onOpenToolLibrary}
              title={tr('添加效果')}
            >
              <Plus size={15} />
            </button>
            <div className="prism-chain-empty-copy">
              {dropActive ? (
                <strong>{tr("松开鼠标，将效果插入到「")}{pipelineName}」</strong>
              ) : (
                <>
                  <span>
                    {pipelineKind === 'image'?tr("点击 + 添加效果到此图片图层（{}）",pipelineName):pipelineKind === 'adjustment'
                      ? tr("点击 + 添加效果到此调整图层（{}）", pipelineName)
                      : tr('从右侧选择效果，或拖到这里')}
                  </span>
                  {pipelineKind === 'adjustment' && (
                    <small><Layers size={11} /> {tr('效果将非破坏性地作用于该调整图层下方的全部图层')}</small>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            {effects.map((node, index) => {
              const active = node.id === selectedId
              const meta = EFFECT_CATALOG.find(c => c.type === node.type)
              const showLeftBeam = dropActive && insertSlot === index && dragIdx !== index
              const displacedRight = dropActive && insertSlot !== null && index >= insertSlot && dragIdx !== index
              return (
                <div key={node.id} className={`iep-node-slot ${displacedRight ? 'is-displaced-right' : ''}`}>
                  {showLeftBeam && <span className="iep-insert-beam" aria-hidden="true" />}
                  <div
                    role="listitem" tabIndex={0}
                    aria-label={tr(node.name)}
                    onKeyDown={e => {
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                        e.preventDefault()
                        const r = e.currentTarget.getBoundingClientRect()
                        openMenu(r.left, r.top, node.id)
                      } else if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelect(node.id)
                      }
                    }}
                    draggable={!disabled}
                    data-effect-node={node.type}
                    data-effect-id={node.id}
                    className={`iep-node-card prism-chain-node ${active ? 'is-selected' : ''} ${!node.enabled || allBypassed ? 'is-bypassed' : ''} ${dragIdx === index ? 'is-dragging' : ''}`}
                    onClick={() => onSelect(node.id)}
                    onDragStart={e => {
                      setDragIdx(index)
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', String(index))
                    }}
                    onDragEnd={() => {
                      setDragIdx(null)
                      setInsertSlot(null)
                      setDropActive(false)
                    }}
                  >
                    <div className="prism-node-art-wrap">
                      <span className="iep-node-order" aria-hidden="true">{index + 1}</span>
                      <button
                        type="button"
                        className="iep-node-eye-dot" disabled={disabled}
                        title={node.enabled ? tr('点击旁路此效果') : tr('点击启用此效果')}
                        aria-label={node.enabled ? tr("旁路{}", tr(node.name)) : tr("启用{}", tr(node.name))}
                        onClick={e => {
                          e.stopPropagation()
                          onToggle(node.id)
                        }}
                      >
                        {node.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button type="button" className="iep-node-eye-dot prism-node-remove" disabled={disabled}
                        aria-label={tr('删除节点')} title={tr('删除节点')}
                        onClick={e => { e.stopPropagation(); onDelete(node.id) }}>
                        <Trash2 size={13} />
                      </button>
                      <EffectVisualTileArt type={node.type} />
                    </div>
                    <span className="iep-node-title" title={tr(node.name)}>
                      {tr(meta?.shortName ?? node.name)}
                    </span>
                  </div>
                </div>
              )
            })}
            {dropActive && insertSlot === effects.length && (
              <span className="iep-insert-beam is-tail" aria-hidden="true" />
            )}
            <button
              type="button"
              className={`prism-chain-add-slot ${toolLibraryActive ? 'is-active' : ''}`}
              data-add-effect-trigger="true"
              disabled={disabled}
              title={tr('继续添加效果')}
              aria-label={tr('添加更多效果')}
              onClick={onOpenToolLibrary}
            >
              <Plus size={16} />
            </button>
          </>
        )}
      </div>
    </div>
  )
})
