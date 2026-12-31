import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Aperture, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, FolderOpen,
  Grid3X3, Layers, RotateCcw, SlidersHorizontal
} from 'lucide-react'
import { invoke } from '../../../bridge'
import type { Section } from '../../../App'
import type { FolderNode } from '../../../types'
import { tr as ui, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { PortalPopover } from '../PortalPopover'
import '../../../styles/photowall-header.css'
import './PhotoWallControlIsland.css'

type Props = {
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  focused?: boolean
  breadcrumb: string
  count: number
  sections: readonly { key: Section; label: string }[]
  folders: readonly FolderNode[]
  activeSection: Section
  activeFolderId?: number
  onSelectSection: (section: Section) => void
  onSelectFolder: (folderId: number) => void
  blurred: boolean
  onBlurChange?: (enabled: boolean) => void
  effectsOpen: boolean
  onToggleEffects: () => void
  onResetView: () => void
  onExitWall: () => void
}

type Panel = 'scope' | 'help' | null

function WallShortcuts() {
  const rows = [
    [ui('左键拖动'), ui('漫游照片墙')],
    [ui('右键拖动'), ui('旋转视角')],
    [ui('Ctrl + 滚轮'), ui('缩放视角')],
    ['R', ui('重置视角')],
    [ui('单击照片'), ui('查看特写')],
    [ui('音频与视频'), ui('单击播放或暂停，双击查看特写')],
  ]
  return <dl className="ir-pw-keys" data-wall-panel="help">
    {rows.map(([key, label]) => <div key={key}><dt>{key}</dt><dd>{label}</dd></div>)}
  </dl>
}

export function PhotoWallControlIsland({
  expanded = false, onExpandedChange, focused, breadcrumb, count, sections, folders,
  activeSection, activeFolderId, onSelectSection, onSelectFolder, blurred, onBlurChange,
  effectsOpen, onToggleEffects, onResetView, onExitWall
}: Props) {
  useInterfaceLanguage()
  const [panel, setPanel] = useState<Panel>(null)
  // The camera sets the native flag imperatively. A React disabled prop would
  // continue blocking clicks after the camera enables the physical button.
  const resetRef = useCallback((button: HTMLButtonElement | null) => {
    if (button) button.disabled = true
  }, [])
  const scope = useRef<HTMLButtonElement>(null)
  const help = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const hover = useRef<number | undefined>(undefined)
  const pinned = useRef(false)
  const allowed = expanded && !focused && !effectsOpen
  const open = allowed ? panel : null

  const dismiss = useCallback(() => {
    window.clearTimeout(hover.current)
    pinned.current = false
    setPanel(null)
  }, [])
  useEffect(() => {
    if (!allowed) dismiss()
    return () => window.clearTimeout(hover.current)
  }, [allowed, dismiss])
  useLayoutEffect(() => {
    if (!open) return
    const trigger = open === 'scope' ? scope.current : help.current
    if (open === 'scope') {
      const current = list.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      const target = current ?? list.current?.querySelector('button')
      target?.focus({preventScroll:true})
      current?.scrollIntoView({block:'nearest'})
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss()
      trigger?.focus({preventScroll:true})
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [open, dismiss])

  function choose(action: () => void) {
    dismiss()
    scope.current?.focus({preventScroll:true})
    action()
  }

  const press = useRef<{id: number; x: number; y: number} | null>(null)
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (press.current?.id !== e.pointerId) return
    press.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  return (
    <header className="ir-pw-header">
      <div className="ir-pw-caption" data-wall-drag aria-hidden="true"
        onPointerDown={e => {
          if (e.target !== e.currentTarget || e.button !== 0 || !e.isPrimary) return
          press.current = {id:e.pointerId, x:e.clientX, y:e.clientY}
          try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* A synthetic pointer may lack capture. */ }
        }}
        onPointerMove={e => {
          const from = press.current
          if (!from || from.id !== e.pointerId) return
          if (!(e.buttons & 1)) { end(e); return }
          // Calling the native drag handler on a stationary click would
          // restore a maximized window before a double-click is recognized.
          if (Math.hypot(e.clientX-from.x, e.clientY-from.y) < 3) return
          end(e)
          void invoke('windowDrag').catch(()=>{})
        }}
        onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={e => {
          if (e.button !== 0 || e.target !== e.currentTarget) return
          e.preventDefault()
          void invoke('windowMaximize').catch(()=>{})
        }}/>
      <div className="ir-pw-controls" data-wall-island data-expanded={expanded} data-no-drag
        role="group" aria-label={ui('照片墙控制岛')} inert={!!focused}>
        {expanded && <>
          <button ref={scope} type="button" className="ir-pw-range-picker" data-wall-scope
            aria-label={ui('照片墙范围') + ' · ' + breadcrumb + ' (' + count + ')'}
            data-tip={ui('照片墙范围') + ' · ' + breadcrumb}
            aria-expanded={open === 'scope'} aria-haspopup="menu"
            onClick={() => {
              dismiss()
              if (effectsOpen) onToggleEffects()
              if (panel !== 'scope') setPanel('scope')
            }}>
            <Layers size={15}/><span>{breadcrumb}</span><small>{count}</small><ChevronDown size={13}/>
          </button>
          <button type="button" data-wall-blur aria-label={ui('背景模糊')} data-tip={ui('背景模糊')}
            aria-pressed={blurred} onClick={() => onBlurChange?.(!blurred)}>
            <Aperture size={16}/><span>{ui('背景模糊')}</span>
          </button>
          <button type="button" data-wall-effects aria-label={ui('效果调节')} data-tip={ui('效果调节')}
            aria-expanded={effectsOpen} onClick={() => { dismiss(); onToggleEffects() }}>
            <SlidersHorizontal size={16}/><span>{ui('效果调节')}</span>
          </button>
        </>}
        {/* Keep the same node across both states. The camera owns its disabled flag. */}
        <button type="button" data-wall-view-reset className="ir-pw-reset-view-btn" ref={resetRef}
          aria-label={ui('重置视角 (R)')} data-tip={ui('重置视角 (R)')} onClick={onResetView}>
          <RotateCcw size={15}/><span>{ui('重置视角 (R)')}</span>
        </button>
        {expanded && <button type="button" ref={help} data-wall-help
          aria-label={ui('照片墙快捷键')} aria-expanded={open === 'help'}
          onMouseEnter={() => {
            if (!allowed || panel) return
            window.clearTimeout(hover.current)
            hover.current = window.setTimeout(() => setPanel('help'), 240)
          }}
          onMouseLeave={() => {
            window.clearTimeout(hover.current)
            if (!pinned.current && panel === 'help') dismiss()
          }}
          onClick={() => {
            if (panel === 'help' && pinned.current) { dismiss(); return }
            window.clearTimeout(hover.current)
            if (effectsOpen) onToggleEffects()
            pinned.current = true
            setPanel('help')
          }}>
          <CircleHelp size={17}/>
        </button>}
        <button type="button" data-wall-back aria-label={ui('返回瀑布流')} data-tip={ui('返回瀑布流')}
          onClick={onExitWall}>
          <Grid3X3 size={15}/><span>{ui('返回瀑布流')}</span>
        </button>
        <button type="button" data-wall-expand={!expanded || undefined} data-wall-collapse={expanded || undefined}
          aria-expanded={expanded}
          aria-label={expanded ? ui('收起控制岛') : ui('展开控制岛')}
          data-tip={expanded ? ui('收起控制岛') : ui('展开控制岛')}
          onClick={() => {
            dismiss()
            if (effectsOpen) onToggleEffects()
            onExpandedChange?.(!expanded)
          }}>
          {expanded ? <ChevronRight size={17}/> : <ChevronLeft size={17}/>}
        </button>
      </div>
      {open === 'help' && <PortalPopover open anchorEl={help.current} align="end"
        role="tooltip" ariaLabel={ui('照片墙快捷键')} className="ir-pw-popover ir-pw-help-panel cs-anim-pop"
        maxWidth={358} onClose={dismiss}>
        <WallShortcuts/>
      </PortalPopover>}
      {open === 'scope' && <PortalPopover open anchorEl={scope.current} align="start"
        role="menu" ariaLabel={ui('照片墙范围')} className="ir-pw-popover ir-pw-scope-panel cs-anim-pop"
        maxWidth={286} onClose={dismiss}>
        <div ref={list} data-wall-panel="scope"
          onKeyDown={event => {
            if (event.key === 'Tab') { dismiss(); return }
            if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
            if (!buttons.length) return
            const i = buttons.indexOf(event.target as HTMLButtonElement)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
              (i + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
            buttons[next].focus()
          }}>
          {sections.map(s => (
            <button type="button" role="menuitemradio" key={s.key} className="cs-menu-item"
              aria-checked={activeSection === s.key && activeFolderId == null}
              onClick={() => choose(() => onSelectSection(s.key))}>
              <span>{s.label}</span><Check size={14}/>
            </button>
          ))}
          {!!folders.length && <div className="cs-menu-divider" role="separator"/>}
          {folders.map(f => (
            <button type="button" role="menuitemradio" key={f.id} className="cs-menu-item"
              aria-checked={activeFolderId === f.id} onClick={() => choose(() => onSelectFolder(f.id))}>
              <FolderOpen size={14}/><span>{f.name}</span><Check size={14}/>
            </button>
          ))}
        </div>
      </PortalPopover>}
    </header>
  )
}
