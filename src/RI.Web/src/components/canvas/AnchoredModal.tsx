import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

export type AnchorPoint = { x: number; y: number }

export function AnchoredModal({
  open,
  anchor,
  sizeClass = '',
  modalClassName = '',
  draggable = false,
  softBackdrop = false,
  onClose,
  children
}: {
  open: boolean
  anchor?: AnchorPoint | null
  sizeClass?: '' | 'compact' | 'medium' | 'wide'
  modalClassName?: string
  draggable?: boolean
  softBackdrop?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const backdrop = useBackdropDismissal(onClose)
  const [mounted, setMounted] = useState(open)
  const [phase, setPhase] = useState<'enter' | 'open' | 'exit'>(open ? 'open' : 'enter')
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const dragRef = useRef({ active: false, pointerId: -1, startX: 0, startY: 0, initX: 0, initY: 0 })
  const vectorRef = useRef<{ dx: number; dy: number; hasAnchor: boolean }>({
    dx: 0,
    dy: 0,
    hasAnchor: false
  })
  const unmountTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (unmountTimerRef.current !== undefined) {
      window.clearTimeout(unmountTimerRef.current)
      unmountTimerRef.current = undefined
    }

    if (open) {
      setDragOffset({ x: 0, y: 0 })
      const centerX = window.innerWidth / 2
      const centerY = 38 + (window.innerHeight - 38) / 2
      if (anchor) {
        vectorRef.current = {
          dx: anchor.x - centerX,
          dy: anchor.y - centerY,
          hasAnchor: true
        }
      } else {
        vectorRef.current = { dx: 0, dy: 0, hasAnchor: false }
      }

      setMounted(true)
      setPhase('enter')

      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setPhase('open')
        })
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        if (raf2) window.cancelAnimationFrame(raf2)
      }
    }

    if (mounted) {
      setPhase('exit')
      unmountTimerRef.current = window.setTimeout(() => {
        setMounted(false)
      }, 245)
    }

    return () => {
      if (unmountTimerRef.current !== undefined) {
        window.clearTimeout(unmountTimerRef.current)
      }
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!draggable) return
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d.active || e.pointerId !== d.pointerId) return
      if ((e.buttons & 1) === 0) {
        d.active = false
        setIsDragging(false)
        return
      }
      const maxX = Math.max(80, window.innerWidth * 0.42)
      const maxY = Math.max(60, window.innerHeight * 0.36)
      const nx = Math.min(maxX, Math.max(-maxX, d.initX + (e.clientX - d.startX)))
      const ny = Math.min(maxY, Math.max(-maxY, d.initY + (e.clientY - d.startY)))
      setDragOffset({ x: nx, y: ny })
    }
    const onUp = () => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      setIsDragging(false)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [draggable])

  const handleModalPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggable || e.button !== 0) return
    const target = e.target as HTMLElement
    if (!target.closest('.cs-modal-head') || target.closest('button, input, select')) return
    e.preventDefault()
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initX: dragOffset.x,
      initY: dragOffset.y
    }
    setIsDragging(true)
  }

  if (!mounted) return null

  const { dx, dy, hasAnchor } = vectorRef.current
  const collapsedTransform = hasAnchor
    ? `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.08)`
    : 'translate3d(0, 8px, 0) scale(0.94)'

  const modalTransform =
    phase === 'open'
      ? `translate3d(${dragOffset.x.toFixed(1)}px, ${dragOffset.y.toFixed(1)}px, 0) scale(1)`
      : collapsedTransform
  const modalOpacity = phase === 'open' ? 1 : 0
  const modalTransition =
    phase === 'enter' || isDragging
      ? 'none'
      : phase === 'open'
        ? 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)'
        : 'transform 220ms cubic-bezier(0.4, 0, 0.75, 0.4), opacity 180ms ease-in'

  return (
    <div
      className={`cs-anchored-shade ${softBackdrop ? 'soft' : ''} ${phase === 'open' ? 'open' : ''}`}
      role="dialog"
      aria-modal="true"
      {...backdrop}
    >
      <div
        className={`cs-anchored-modal ${sizeClass} ${modalClassName} ${draggable ? 'draggable' : ''} ${isDragging ? 'dragging' : ''}`.trim()}
        style={{
          transform: modalTransform,
          opacity: modalOpacity,
          transition: modalTransition
        }}
        onPointerDown={handleModalPointerDown}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
