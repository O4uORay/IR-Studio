import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { clampAnchoredPopoverPosition, type RectLike } from '../../utils/menuClamp'

type PortalPopoverProps = {
  open: boolean
  anchorEl: HTMLElement | null
  className: string
  role?: string
  ariaLabel?: string
  align?: 'start' | 'end'
  placement?: 'bottom' | 'right'
  offset?: number
  minWidth?: number
  maxWidth?: number
  onClose?: () => void
  portalHost?: Element | null
  children: ReactNode
}

export function PortalPopover({
  open,
  anchorEl,
  className,
  role,
  ariaLabel,
  align = 'start',
  placement = 'bottom',
  offset = 6,
  minWidth,
  maxWidth,
  onClose,
  portalHost,
  children
}: PortalPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({
    position: 'fixed',
    left: 8,
    top: 8,
    visibility: 'hidden'
  })

  useLayoutEffect(() => {
    if (!open || !anchorEl) return
    const update = () => {
      const panel = panelRef.current
      if (!panel || !anchorEl) return
      const rect = anchorEl.getBoundingClientRect()
      const anchorRect: RectLike = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      }
      const vw = window.innerWidth
      const vh = window.innerHeight
      const measuredW = panel.offsetWidth || minWidth || 184
      const clampedW = maxWidth ? Math.min(measuredW, maxWidth, vw - 16) : Math.min(measuredW, vw - 16)
      const measuredH = panel.offsetHeight || 180
      const pos = clampAnchoredPopoverPosition(anchorRect, clampedW, measuredH, { width: vw, height: vh }, {
        align,
        placement,
        offset,
        pad: 8
      })
      setStyle({
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        maxHeight: pos.maxHeight,
        maxWidth: maxWidth ? Math.min(maxWidth, vw - 16) : vw - 16,
        minWidth: minWidth ? Math.min(minWidth, vw - 16) : undefined,
        transformOrigin: pos.origin,
        visibility: 'visible'
      })
    }
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    if (panelRef.current) observer?.observe(panelRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, anchorEl, align, placement, offset, minWidth, maxWidth])

  useEffect(() => {
    if (!open || !onClose) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node) {
        if (panelRef.current?.contains(target)) return
        if (anchorEl?.contains(target)) return
      }
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, anchorEl, onClose])

  if (!open || !anchorEl || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={panelRef}
      className={className}
      role={role}
      aria-label={ariaLabel}
      style={style}
      onClick={e => e.stopPropagation()}
    >
      {children}
    </div>,
    portalHost ?? document.body
  )
}
