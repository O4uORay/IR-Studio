import { useInterfaceLanguage } from '../../utils/uiLanguage'
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { Asset } from '../../types'
import {
  DATE_BUBBLE_HIDE_DELAY_MS,
  INSET_RAIL_RIGHT_DOCKED_PX,
  INSET_RAIL_RIGHT_UNDOCKED_PX,
  RAIL_IDLE_HIDE_DELAY_MS,
  clampDateBubbleY,
  computeInsetScrollRailMetrics,
  formatScrollDateBubble,
  scrollTopFromRailPointer,
  shouldShowDateBubble
} from '../../utils/galleryScrollRail'

export interface GalleryScrollOverlayProps {
  scrollContainerRef: RefObject<HTMLDivElement | null>
  viewportAssetReader: RefObject<((top: number) => Asset | null) | null>
  toolbarCollapsed: boolean
  zenMode: boolean
  rightDrawerDocked: boolean
  showDateBubble?: boolean
  enabled?: boolean
  contentKey?: string
}

export function GalleryScrollOverlay({
  scrollContainerRef,
  viewportAssetReader,
  toolbarCollapsed,
  zenMode,
  rightDrawerDocked,
  showDateBubble = true,
  enabled = true,
  contentKey = ''
}: GalleryScrollOverlayProps) {
  const language = useInterfaceLanguage()
  const railRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)

  const [scrollable, setScrollable] = useState(false)
  const [railAwake, setRailAwake] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [bubbleVisible, setBubbleVisible] = useState(false)

  // A docking change needs fresh metrics, not a new observer and listener set.
  const dockedRef = useRef(rightDrawerDocked)
  dockedRef.current = rightDrawerDocked
  const metricsRef = useRef(computeInsetScrollRailMetrics({
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    trackHeight: 0,
    rightDrawerDocked
  }))
  const dragRef = useRef<{
    pointerId: number
    grabOffsetY: number
    targetScrollTop: number
    rafId: number
  } | null>(null)
  const railHideTimerRef = useRef<number | null>(null)
  const bubbleHideTimerRef = useRef<number | null>(null)
  const draggingRef = useRef(false)
  draggingRef.current = dragging
  const railAwakeRef = useRef(false)
  const bubbleVisibleRef = useRef(false)
  const bubbleHeightRef = useRef(42)
  const lastThumbHeightRef = useRef(-1)
  const lastThumbTopRef = useRef(-1)
  const lastBubbleYRef = useRef(-1)

  const [dateBubble, setDateBubble] = useState<ReturnType<typeof formatScrollDateBubble>>(null)
  const lastAsset = useRef<Asset | null>(null)
  const hasDateBubbleRef = useRef(false)

  const clearTimers = useCallback(() => {
    if (railHideTimerRef.current !== null) {
      window.clearTimeout(railHideTimerRef.current)
      railHideTimerRef.current = null
    }
    if (bubbleHideTimerRef.current !== null) {
      window.clearTimeout(bubbleHideTimerRef.current)
      bubbleHideTimerRef.current = null
    }
  }, [])

  const paintGeometry = useCallback(() => {
    const scroller = scrollContainerRef.current
    const rail = railRef.current
    if (!scroller || !rail || !enabled) {
      setScrollable(prev => (prev ? false : prev))
      return
    }
    // Strict Read Phase first (zero write-then-read forced reflow on 60fps scroll path)
    const scrollTop = scroller.scrollTop
    const scrollHeight = scroller.scrollHeight
    const clientHeight = scroller.clientHeight
    const trackHeight = rail.clientHeight
    const bubbleHeight = bubbleHeightRef.current || 42

    const topAsset = showDateBubble ? viewportAssetReader.current?.(scrollTop) ?? null : null
    if (topAsset !== lastAsset.current) {
      lastAsset.current = topAsset
      const next = formatScrollDateBubble(topAsset)
      hasDateBubbleRef.current = Boolean(next)
      setDateBubble(previous => previous?.key === next?.key ? previous : next)
    }

    const next = computeInsetScrollRailMetrics({
      scrollTop,
      scrollHeight,
      clientHeight,
      trackHeight,
      rightDrawerDocked: dockedRef.current
    })
    metricsRef.current = next
    setScrollable(prev => (prev === next.scrollable ? prev : next.scrollable))

    // Strict Write Phase after all layout reads
    const thumb = thumbRef.current
    if (thumb && next.scrollable) {
      const h = Math.round(next.thumbHeight * 10) / 10
      const top = Math.round(next.thumbTop * 10) / 10
      if (lastThumbHeightRef.current !== h) {
        lastThumbHeightRef.current = h
        thumb.style.height = `${h.toFixed(1)}px`
      }
      if (lastThumbTopRef.current !== top) {
        lastThumbTopRef.current = top
        thumb.style.transform = `translate3d(0, ${top.toFixed(1)}px, 0)`
      }
    }
    const bubble = bubbleRef.current
    if (bubble && next.scrollable) {
      const bubbleY = Math.round(clampDateBubbleY(next.thumbCenterY, trackHeight, bubbleHeight) * 10) / 10
      if (lastBubbleYRef.current !== bubbleY) {
        lastBubbleYRef.current = bubbleY
        bubble.style.setProperty('--cs-bubble-y', `${bubbleY.toFixed(1)}px`)
      }
    }
  }, [enabled, scrollContainerRef, showDateBubble, viewportAssetReader])

  const wakeIndicators = useCallback((showBubbleNow: boolean) => {
    if (!railAwakeRef.current) {
      railAwakeRef.current = true
      setRailAwake(true)
    }
    if (railHideTimerRef.current !== null) window.clearTimeout(railHideTimerRef.current)
    railHideTimerRef.current = window.setTimeout(() => {
      railHideTimerRef.current = null
      if (!draggingRef.current) {
        railAwakeRef.current = false
        setRailAwake(false)
      }
    }, RAIL_IDLE_HIDE_DELAY_MS)

    if (showBubbleNow && hasDateBubbleRef.current) {
      if (!bubbleVisibleRef.current) {
        bubbleVisibleRef.current = true
        setBubbleVisible(true)
      }
      if (bubbleHideTimerRef.current !== null) window.clearTimeout(bubbleHideTimerRef.current)
      bubbleHideTimerRef.current = window.setTimeout(() => {
        bubbleHideTimerRef.current = null
        if (!draggingRef.current) {
          bubbleVisibleRef.current = false
          setBubbleVisible(false)
        }
      }, DATE_BUBBLE_HIDE_DELAY_MS)
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      clearTimers()
      railAwakeRef.current = false
      bubbleVisibleRef.current = false
      setScrollable(false)
      setRailAwake(false)
      setBubbleVisible(false)
      return
    }
    const scroller = scrollContainerRef.current
    const rail = railRef.current
    if (!scroller || !rail) return

    let rafId = 0
    let scrolled = false
    const schedulePaint = () => {
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        paintGeometry()
        if (scrolled) { scrolled = false; wakeIndicators(true) }
      })
    }

    const onScroll = () => {
      scrolled = true
      schedulePaint()
    }

    const bubbleEl = bubbleRef.current
    if (bubbleEl && bubbleEl.offsetHeight > 0) {
      bubbleHeightRef.current = bubbleEl.offsetHeight
    }
    paintGeometry()

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === bubbleRef.current && entry.borderBoxSize?.[0]?.blockSize) {
          bubbleHeightRef.current = entry.borderBoxSize[0].blockSize
        }
      }
      schedulePaint()
    })
    ro.observe(scroller)
    ro.observe(rail)
    if (bubbleEl) ro.observe(bubbleEl)

    // Observe the primary inner stage so scrollHeight changes (masonry reflow / load more) update thumb immediately
    const observedChildren = new Set<Element>()
    const observeChildren = () => {
      const current = new Set(scroller.children)
      for (const child of observedChildren) {
        if (current.has(child)) continue
        ro.unobserve(child)
        observedChildren.delete(child)
      }
      for (const child of current) {
        if (!observedChildren.has(child)) {
          observedChildren.add(child)
          ro.observe(child)
        }
      }
    }
    observeChildren()
    const mo = new MutationObserver(() => {
      observeChildren()
      schedulePaint()
    })
    mo.observe(scroller, { childList: true })

    scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', schedulePaint, { passive: true })
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      clearTimers()
      ro.disconnect()
      mo.disconnect()
      scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', schedulePaint)
    }
  }, [enabled, contentKey, scrollContainerRef, paintGeometry, wakeIndicators, clearTimers])

  // Re-sync geometry whenever layout insets or top date changes
  useEffect(() => {
    paintGeometry()
  }, [paintGeometry, toolbarCollapsed, zenMode, rightDrawerDocked, dateBubble?.key])

  const stopDragLoop = useCallback(() => {
    const active = dragRef.current
    if (active?.rafId) {
      window.cancelAnimationFrame(active.rafId)
      active.rafId = 0
    }
  }, [])

  useEffect(() => () => stopDragLoop(), [stopDragLoop])

  const applyPointerScroll = useCallback((clientY: number, grabOffsetY: number, immediate = false) => {
    const scroller = scrollContainerRef.current
    const rail = railRef.current
    if (!scroller || !rail) return
    const rect = rail.getBoundingClientRect()
    const m = metricsRef.current
    const targetTop = scrollTopFromRailPointer({
      pointerY: clientY,
      trackTop: rect.top,
      trackHeight: rect.height,
      thumbHeight: m.thumbHeight,
      grabOffsetY,
      maxScroll: Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    })

    if (immediate || !dragRef.current) {
      scroller.scrollTop = targetTop
      paintGeometry()
      return
    }

    const drag = dragRef.current
    drag.targetScrollTop = targetTop
    if (drag.rafId) return

    const step = () => {
      const currentDrag = dragRef.current
      const el = scrollContainerRef.current
      if (!currentDrag || !el) return
      const diff = currentDrag.targetScrollTop - el.scrollTop
      if (Math.abs(diff) < 1.2) {
        el.scrollTop = currentDrag.targetScrollTop
        currentDrag.rafId = 0
        paintGeometry()
        return
      }
      // Subtle damped grip follow (0.48 lerp keeps responsiveness crisp while smoothing micro jitter)
      el.scrollTop += diff * 0.48
      currentDrag.rafId = window.requestAnimationFrame(step)
    }
    drag.rafId = window.requestAnimationFrame(step)
  }, [paintGeometry, scrollContainerRef])

  const handleRailPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !scrollable) return
    const rail = railRef.current
    const scroller = scrollContainerRef.current
    if (!rail || !scroller) return

    event.preventDefault()
    event.stopPropagation()

    const rect = rail.getBoundingClientRect()
    const m = metricsRef.current
    const localY = event.clientY - rect.top
    const hitThumb = localY >= m.thumbTop - 6 && localY <= m.thumbTop + m.thumbHeight + 6
    const grabOffsetY = hitThumb ? (localY - m.thumbTop) : m.thumbHeight / 2

    rail.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      grabOffsetY,
      targetScrollTop: scroller.scrollTop,
      rafId: 0
    }
    setDragging(true)
    railAwakeRef.current = true
    setRailAwake(true)
    if (hasDateBubbleRef.current) {
      bubbleVisibleRef.current = true
      setBubbleVisible(true)
      if (bubbleHideTimerRef.current !== null) {
        window.clearTimeout(bubbleHideTimerRef.current)
        bubbleHideTimerRef.current = null
      }
    }

    if (!hitThumb) {
      applyPointerScroll(event.clientY, grabOffsetY, true)
    }
  }

  const handleRailPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    applyPointerScroll(event.clientY, drag.grabOffsetY, false)
  }

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    stopDragLoop()
    const scroller = scrollContainerRef.current
    if (scroller) {
      scroller.scrollTop = drag.targetScrollTop
      paintGeometry()
    }
    dragRef.current = null
    setDragging(false)
    try {
      if (railRef.current?.hasPointerCapture(event.pointerId)) {
        railRef.current.releasePointerCapture(event.pointerId)
      }
    } catch {
      /* ignore capture release race */
    }
    wakeIndicators(true)
  }

  if (!enabled) return null

  const rightInsetPx = rightDrawerDocked ? INSET_RAIL_RIGHT_DOCKED_PX : INSET_RAIL_RIGHT_UNDOCKED_PX
  const showBubble = shouldShowDateBubble({
    scrolling: bubbleVisible,
    dragging,
    bubble: dateBubble,
    enabled: showDateBubble && scrollable
  })

  return (
    <div
      className={`cs-inset-scroll-layer ${toolbarCollapsed ? 'toolbar-collapsed' : ''} ${zenMode ? 'zen-mode' : ''} ${rightDrawerDocked ? 'docked' : 'undocked'}`}
      style={{ right: `${rightInsetPx}px` }}
      aria-hidden={!scrollable}
    >
      {showDateBubble && (
        <div
          ref={bubbleRef}
          className={`cs-scroll-date-bubble ${showBubble ? 'visible' : ''} ${dragging ? 'dragging' : ''}`}
          role="status"
          aria-live="off"
        >
          <span className="cs-scroll-date-primary cs-num">{dateBubble && (language === 'en' ? dateBubble.year + '-' + dateBubble.month : dateBubble.monthLabel)}</span>
          {dateBubble?.dayLabel && (
            <span className="cs-scroll-date-secondary cs-num">{dateBubble.dayLabel}</span>
          )}
        </div>
      )}

      <div
        ref={railRef}
        className={`cs-inset-scroll-rail ${scrollable ? 'scrollable' : ''} ${railAwake || hovering || dragging ? 'awake' : ''} ${hovering ? 'hovering' : ''} ${dragging ? 'dragging' : ''}`}
        onPointerEnter={() => {
          setHovering(true)
          if (scrollable) {
            railAwakeRef.current = true
            setRailAwake(true)
          }
        }}
        onPointerLeave={() => {
          setHovering(false)
          if (!draggingRef.current) wakeIndicators(false)
        }}
        onPointerDown={handleRailPointerDown}
        onPointerMove={handleRailPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <div ref={thumbRef} className="cs-inset-scroll-thumb" />
      </div>
    </div>
  )
}
