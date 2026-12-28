import { useEffect, useRef, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { invoke } from '../bridge'

const DRAG_THRESHOLD = 6
const CLICK_SUPPRESSION_MS = 500
const INTERACTIVE_CHILDREN = 'button, input, textarea, select, a'

type Gesture = {
  pointerId: number
  startX: number
  startY: number
  started: boolean
}

export function useExternalFileDrag(assetId: number, onError: (message: string) => void) {
  const gesture = useRef<Gesture | undefined>(undefined)
  const suppressClick = useRef(false)
  const suppressionTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    if (suppressionTimer.current !== undefined) window.clearTimeout(suppressionTimer.current)
  }, [])

  const releasePointer = (target: HTMLElement, pointerId: number) => {
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button !== 0 || event.defaultPrevented) return
    if ((event.target as Element).closest(INTERACTIVE_CHILDREN)) return
    gesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const current = gesture.current
    if (!current || current.pointerId !== event.pointerId || current.started) return
    if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_THRESHOLD) return

    current.started = true
    suppressClick.current = true
    releasePointer(event.currentTarget, event.pointerId)
    event.preventDefault()
    event.stopPropagation()

    void invoke('beginExternalFileDrag', { assetId })
      .catch(error => onError(error instanceof Error ? error.message : '无法开始外部文件拖拽'))
      .finally(() => {
        gesture.current = undefined
        if (suppressionTimer.current !== undefined) window.clearTimeout(suppressionTimer.current)
        suppressionTimer.current = window.setTimeout(() => { suppressClick.current = false }, CLICK_SUPPRESSION_MS)
      })
  }

  const finishPointer = (event: ReactPointerEvent<HTMLElement>) => {
    const current = gesture.current
    if (!current || current.pointerId !== event.pointerId) return
    releasePointer(event.currentTarget, event.pointerId)
    gesture.current = undefined
  }

  const suppressPostDragMouseEvent = (event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClick.current) return
    event.preventDefault()
    event.stopPropagation()
  }

  const preventHtmlDrag = (event: ReactDragEvent<HTMLElement>) => event.preventDefault()

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: finishPointer,
    onPointerCancel: finishPointer,
    onClickCapture: suppressPostDragMouseEvent,
    onDoubleClickCapture: suppressPostDragMouseEvent,
    onDragStart: preventHtmlDrag
  }
}
