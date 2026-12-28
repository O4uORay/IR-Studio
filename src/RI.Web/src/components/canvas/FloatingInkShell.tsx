import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from 'react'
import { GripVertical } from 'lucide-react'
import { clamp } from '../../utils/bookArt'
import type { Dock } from '../../utils/brushEngine'

type Insets = { top?: number; right?: number; bottom?: number; left?: number }

type Props = {
  className?: string
  folded: boolean
  pos: Dock
  defaultPos: Dock
  insets?: Insets
  panelOpen: boolean
  panelContent?: ReactNode
  panelClassName?: string
  panelKey?: string
  onCommitPos: (pos: Dock) => void
  onClosePanel: () => void
  children: ReactNode
}

export function FloatingInkShell({
  className = '',
  folded,
  pos,
  defaultPos,
  insets,
  panelOpen,
  panelContent,
  panelClassName = '',
  panelKey = '',
  onCommitPos,
  onClosePanel,
  children
}: Props) {
  useUiLocale()

  const barRef = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [moving, setMoving] = useState<Dock>()
  const movingRef = useRef<Dock | undefined>(undefined)
  const originRef = useRef<{ id: number; x: number; y: number; pos: Dock } | undefined>(undefined)

  const padLeft = insets?.left ?? 12
  const padRight = insets?.right ?? 12
  const padTop = insets?.top ?? 12
  const padBottom = insets?.bottom ?? 12

  const getPlacementBounds = (elNode: HTMLElement, hostNode: HTMLElement) => {
    const w = hostNode.clientWidth
    const h = hostNode.clientHeight
    const elW = elNode.offsetWidth
    let minLeft = padLeft
    let minTop = padTop
    const tl = hostNode.parentElement?.querySelector<HTMLElement>('[data-art-capsule="top-left"]')
    if (tl) {
      const hr = hostNode.getBoundingClientRect()
      const tr = tl.getBoundingClientRect()
      const tlRight = Math.max(0, tr.right - hr.left)
      const tlBottom = Math.max(0, tr.bottom - hr.top)
      if (tlRight > 0 && tlBottom > padTop - 4) {
        if (tlRight + 10 + elW + padRight <= w) {
          minLeft = Math.max(padLeft, tlRight + 10)
        } else {
          minTop = Math.max(padTop, tlBottom + 8)
        }
      }
    }
    return { w, h, minLeft, minTop }
  }

  useLayoutEffect(() => {
    const el = barRef.current
    const host = el?.parentElement
    if (!el || !host) return

    function place() {
      const elNode = barRef.current
      const hostNode = elNode?.parentElement
      if (!elNode || !hostNode) return
      const { w, h, minLeft, minTop } = getPlacementBounds(elNode, hostNode)
      const [nx, ny] = moving ?? pos
      const isNearTop = ny < 0.08
      const effLeft = isNearTop ? minLeft : padLeft
      const effTop = isNearTop ? minTop : padTop
      const usableW = Math.max(0, w - elNode.offsetWidth - effLeft - padRight)
      const usableH = Math.max(0, h - elNode.offsetHeight - effTop - padBottom)
      const left = effLeft + usableW * clamp(nx)
      const top = effTop + usableH * clamp(ny)
      elNode.style.left = `${Math.round(left)}px`
      elNode.style.top = `${Math.round(top)}px`

      const pop = popRef.current
      if (pop) {
        const popW = pop.offsetWidth
        const clampedLeft = clamp(left + (elNode.offsetWidth - popW) / 2, 10, Math.max(10, w - popW - 10))
        pop.style.left = `${Math.round(clampedLeft)}px`
        const below = top + elNode.offsetHeight + 8
        const above = top - 8
        const placeDown = h - below >= above || h - below >= 260
        const availH = Math.max(96, (placeDown ? h - below - 10 : above - 10))
        pop.style.maxHeight = `${Math.round(availH)}px`
        const actualH = Math.min(pop.scrollHeight, availH)
        pop.style.top = `${Math.round(placeDown ? below : Math.max(10, above - actualH))}px`
      }
    }

    const observer = new ResizeObserver(place)
    observer.observe(host)
    observer.observe(el)
    if (popRef.current) observer.observe(popRef.current)
    place()
    return () => observer.disconnect()
  }, [moving, pos, panelOpen, panelKey, folded, padLeft, padRight, padTop, padBottom])

  useEffect(() => {
    if (!panelOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null
      if (!target) return
      if (barRef.current?.contains(target) || popRef.current?.contains(target)) return
      onClosePanel()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onClosePanel()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [panelOpen, onClosePanel])

  const onStartDrag = (e: PE<HTMLDivElement>) => {
    e.stopPropagation()
    if (e.button !== 0 || originRef.current || (e.target as Element).closest('button,input,select')) return
    e.preventDefault()
    if (panelOpen) onClosePanel()
    originRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pos }
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
  }

  const onMoveDrag = (e: PE<HTMLDivElement>) => {
    const a = originRef.current
    const el = e.currentTarget
    const host = el.parentElement
    if (!a || a.id !== e.pointerId || !host) return
    const usableW = Math.max(1, host.clientWidth - el.offsetWidth - padLeft - padRight)
    const usableH = Math.max(1, host.clientHeight - el.offsetHeight - padTop - padBottom)
    const next: Dock = [
      clamp(a.pos[0] + (e.clientX - a.x) / usableW),
      clamp(a.pos[1] + (e.clientY - a.y) / usableH)
    ]
    movingRef.current = next
    setMoving(next)
  }

  const onReleaseDrag = () => {
    const latest = movingRef.current
    movingRef.current = undefined
    originRef.current = undefined
    setMoving(undefined)
    const el = barRef.current
    const host = el?.parentElement
    if (latest && el && host) {
      const usableW = Math.max(1, host.clientWidth - el.offsetWidth - padLeft - padRight)
      const usableH = Math.max(1, host.clientHeight - el.offsetHeight - padTop - padBottom)
      const snap = (v: number, span: number) => (v * span < 18 ? 0 : (1 - v) * span < 18 ? 1 : v)
      onCommitPos([snap(latest[0], usableW), snap(latest[1], usableH)])
    }
  }

  return (
    <>
      <div
        ref={barRef}
        className={`ink-bar ir-island art-ink-island ${moving ? 'moving' : ''} ${className}`}
        data-folded={folded}
        data-panel={panelKey}
        data-art-island
        onPointerDown={onStartDrag}
        onPointerMove={onMoveDrag}
        onPointerUp={onReleaseDrag}
        onLostPointerCapture={onReleaseDrag}
        onDoubleClick={e => {
          if (!(e.target as Element).closest('button,input')) {
            onCommitPos(defaultPos)
          }
        }}
      >
        <span className="ir-grip" title={ui("拖动工具栏 · 双击复位")} aria-hidden="true">
          <GripVertical size={15} />
        </span>
        {children}
      </div>
      {panelOpen && panelContent && (
        <div
          ref={popRef}
          className={`ink-bar ir-pop art-ink-pop ${panelClassName}`}
          data-art-island-pop={panelKey}
          onPointerDown={e => e.stopPropagation()}
        >
          {panelContent}
        </div>
      )}
    </>
  )
}
