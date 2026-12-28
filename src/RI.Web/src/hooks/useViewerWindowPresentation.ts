import { nextViewerMode, type ViewerMode } from '../utils/viewerMode'
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { invoke, onWindowPresentationChanged, setWindowFullscreen, setViewerWorkArea, startWindowDrag, type WindowPresentation } from '../bridge'

const initialState: WindowPresentation = { fullscreen: false, isMaximized: false, canResize: true }

function validState(value: WindowPresentation | undefined): value is WindowPresentation {
  return typeof value?.fullscreen === 'boolean' && typeof value.isMaximized === 'boolean' && typeof value.canResize === 'boolean'
}

export function useViewerWindowPresentation(active: boolean, restoreOnClose: boolean) {
  const [presentation, setPresentation] = useState(initialState)
  const [embeddedMaximized, setEmbeddedMaximized] = useState(false)
  const [pureScreen, setPureScreen] = useState(false)
  const [domFullscreen, setDomFullscreen] = useState(false)
  const requested = useRef(false)
  const generation = useRef(0)
  const latest = useRef(initialState)

  useEffect(() => {
    if (!active) return
    const receive = (next: WindowPresentation) => {
      if (!validState(next)) return
      latest.current = next
      requested.current = next.fullscreen
      setPresentation(previous => previous.fullscreen === next.fullscreen && previous.isMaximized === next.isMaximized
        && previous.canResize === next.canResize ? previous : next)
    }
    const unsubscribe = onWindowPresentationChanged(next => {
      generation.current++
      receive(next)
    })
    const onDomFullscreen = () => setDomFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onDomFullscreen)
    onDomFullscreen()
    const ticket = ++generation.current
    void invoke<WindowPresentation>('windowGetState').then(next => {
      if (ticket === generation.current) receive(next)
    }).catch(() => {})
    return () => {
      generation.current++
      unsubscribe()
      document.removeEventListener('fullscreenchange', onDomFullscreen)
      if (restoreOnClose && (requested.current || latest.current.fullscreen)) {
        void setWindowFullscreen(false).catch(() => {})
      }
      latest.current = initialState
      requested.current = false
      setPresentation(initialState)
      setEmbeddedMaximized(false)
      setPureScreen(false)
      setDomFullscreen(false)
    }
  }, [active, restoreOnClose])

  const changeFullscreen = useCallback((next: boolean) => {
    if (!next && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    requested.current = next
    const ticket = ++generation.current
    void setWindowFullscreen(next).then(state => {
      if (ticket === generation.current && validState(state)) {
        latest.current = state
        requested.current = state.fullscreen
        setPresentation(state)
      }
    }).catch(() => {
      if (ticket === generation.current) requested.current = latest.current.fullscreen
    })
  }, [])

  const fullscreen = presentation.fullscreen || domFullscreen
  const isMaximized = restoreOnClose ? embeddedMaximized : (presentation.isMaximized && !fullscreen)
  const mode: ViewerMode = fullscreen ? (pureScreen ? 'fullFromPure' : 'full') : pureScreen ? 'pure' : 'normal'
  const canResize = !fullscreen && !presentation.isMaximized && presentation.canResize

  const toggle = useCallback(() => changeFullscreen(!(requested.current || document.fullscreenElement)), [changeFullscreen])
  const leaveFullscreen = useCallback(() => changeFullscreen(false), [changeFullscreen])

  // Pure canvas window-fullscreen mode: NEVER resizes or maximizes the standalone OS window.
  const togglePure = useCallback(() => {
    const nextPure = nextViewerMode(mode, 'pure') === 'pure'
    setPureScreen(nextPure)
    if (fullscreen) changeFullscreen(false)
  }, [mode, fullscreen, changeFullscreen])

  // Regular maximize / restore (standalone: rcWork area; embedded: fill main window) with full UI.
  const toggleMaximize = useCallback(() => {
    if (restoreOnClose) {
      setEmbeddedMaximized(prev => !prev)
      if (fullscreen) changeFullscreen(false)
      return
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    const nextMax = !isMaximized
    const ticket = ++generation.current
    void setViewerWorkArea(nextMax).then(state => {
      if (ticket !== generation.current || !validState(state)) return
      requested.current = state.fullscreen
      latest.current = state
      setPresentation(state)
    }).catch(() => {})
  }, [restoreOnClose, fullscreen, isMaximized, changeFullscreen])

  const handleModeKey = useCallback((event: KeyboardEvent) => {
    const escape = event.key === 'Escape'
    if (escape && !event.repeat && nextViewerMode(mode, 'escape') === 'close') {
      if (!requested.current) return false
      // A pending native entry must not turn an immediate Escape into a close.
      event.preventDefault()
      event.stopImmediatePropagation()
      leaveFullscreen()
      return true
    }
    if (!escape && event.key !== 'F11' && !(event.altKey && event.key === 'Enter')) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) {
      if (!escape) toggle()
      else if (fullscreen) leaveFullscreen()
      else setPureScreen(false)
    }
    return true
  }, [mode, fullscreen, leaveFullscreen, toggle])

  return {
    fullscreen,
    pureScreen: pureScreen && !fullscreen,
    isMaximized,
    nativeMaximized: presentation.isMaximized,
    canResize,
    mode,
    toggle,
    togglePure,
    toggleMaximize,
    handleModeKey
  }
}

export function isViewerDragControl(target: EventTarget | null): boolean {
  return Boolean((target as HTMLElement | null)?.closest?.(
    'button, input, select, textarea, a, [contenteditable], .cs-prompt-box, [data-selectable], [data-resize-direction], .cs-pot-seek-wrap, .cs-audio-transport-row, .cs-audio-vol-row'
  ))
}

/** A held drag starts after motion so a double-click remains available on the same header. */
export function useNativeViewerDrag() {
  const pointer = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const clear = useCallback((event: PointerEvent<HTMLElement>) => {
    if (pointer.current?.id !== event.pointerId) return
    pointer.current = undefined
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }, [])
  const down = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || isViewerDragControl(event.target)) return
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Synthetic pointer events in tests may omit capture
    }
  }, [])
  const move = useCallback((event: PointerEvent<HTMLElement>) => {
    const start = pointer.current
    if (!start || start.id !== event.pointerId) return
    if (!(event.buttons & 1)) { clear(event); return }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4) return
    clear(event)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    void startWindowDrag().catch(() => {})
  }, [clear])
  return { down, move, clear }
}
