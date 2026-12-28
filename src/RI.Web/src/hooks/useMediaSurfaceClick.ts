import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'
import { isStationaryMediaPress, mediaClickDelay } from '../utils/mediaClick'

export function useMediaClickDelay(key?: string) {
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => cancel, [key])
  return {
    cancel,
    schedule(detail: number, action: () => void) {
      cancel()
      const delay = mediaClickDelay(detail)
      if (delay === 0) action()
      else if (delay !== null) timer.current = window.setTimeout(action, delay)
    }
  }
}

export function useMediaSurfaceClick<T extends HTMLElement>(key: string | undefined, toggle: () => void) {
  const press = useRef<{ x: number; y: number; id: number } | null>(null)
  const { cancel, schedule } = useMediaClickDelay(key)
  return {
    onPointerDown(event: PointerEvent<T>) {
      if (event.button !== 0 || !event.isPrimary) return
      cancel()
      press.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
    },
    onPointerMove(event: PointerEvent<T>) {
      const start = press.current
      if (start?.id === event.pointerId && !isStationaryMediaPress(start, event.clientX, event.clientY))
        press.current = null
    },
    onPointerCancel() { press.current = null; cancel() },
    onClick(event: MouseEvent<T>) {
      const start = press.current
      press.current = null
      if (event.detail === 0 || (start && isStationaryMediaPress(start, event.clientX, event.clientY)))
        schedule(event.detail, toggle)
    },
    cancel
  }
}
