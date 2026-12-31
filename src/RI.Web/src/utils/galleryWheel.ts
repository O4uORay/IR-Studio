import { isEditingControl } from './drawerInteraction.ts'

// A detent contributes distance over a fixed time, independent of refresh
// rate. Overlapping detents add their velocities without restarting a tween.
const travelMs = 168
const gestureGapMs = 180
type Impulse = { at: number; pixels: number }

export function createWheelTrack() {
  let origin = 0
  let target = 0
  const pulses: Impulse[] = []
  function stop() { pulses.length = 0 }
  function add(now: number, top: number, delta: number, limit: number) {
    if (!pulses.length || Math.sign(delta) !== Math.sign(pulses[0].pixels)) {
      stop()
      origin = target = top
    }
    const next = Math.max(0, Math.min(limit, target + delta))
    if (next !== target) pulses.push({ at: now, pixels: next - target })
    target = next
    return pulses.length > 0
  }
  function sample(now: number) {
    while (pulses.length && now - pulses[0].at >= travelMs) {
      origin += pulses.shift()!.pixels
    }
    let position = origin
    for (const pulse of pulses) {
      const t = Math.max(0, (now - pulse.at) / travelMs)
      position += pulse.pixels * t * t * (3 - 2 * t)
    }
    return { top: pulses.length ? position : target, active: pulses.length > 0 }
  }
  return { add, sample, stop }
}

const independentControls = [
  '.cs-card-lyric-scroll', '.cs-note-back-body', '.cs-context-menu', '.cs-toolbar-popup',
  '.cs-modal', '.cs-modal-shade', '.cs-anchored-modal', 'dialog', '[popover]',
  '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]', '[role="textbox"]',
].join(',')

type WheelRoute = 'gallery' | 'native' | 'boundary'

// The same ownership rules apply to the gallery's scroll and the window's
// Ctrl+wheel zoom. At a nested boundary, leaving the default action enabled
// can chain the scroll to the gallery even after its animation has stopped.
function wheelRoute(event: WheelEvent, scroller: HTMLElement): WheelRoute {
  const target = event.target
  if (!(target instanceof Element) || !scroller.contains(target)) return 'native'
  let inner = isEditingControl(target) || !!target.closest(independentControls)
  for (let node: Element | null = target; node && node !== scroller; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight) continue
    const overflow = getComputedStyle(node).overflowY
    if (overflow !== 'auto' && overflow !== 'scroll' && overflow !== 'overlay') continue
    if (event.deltaY < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight) return 'native'
    inner = true
  }
  return inner ? 'boundary' : 'gallery'
}

export function shouldYieldGalleryWheel(event: WheelEvent, scroller: HTMLElement): boolean {
  return event.defaultPrevented || wheelRoute(event, scroller) !== 'gallery'
}

// Classify only the start of a gesture. A trackpad's accelerating pixel
// stream stays native and a small final delta never cancels a wheel stroke.
export function bindGalleryWheel(scroller: HTMLElement) {
  const track = createWheelTrack()
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let lastInput = -Infinity
  let native = false
  let lastWrite = 0
  let lastFrame = 0
  let clock = 0
  function interrupt() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    track.stop()
    lastInput = -Infinity
  }
  function step(now: number) {
    frame = 0
    // Let scrollbar dragging, keyboard navigation and layout anchoring win.
    if (Math.abs(scroller.scrollTop - lastWrite) > 1 ||
        reduced.matches || document.documentElement.dataset.motionOff === 'true') {
      interrupt()
      return
    }
    // Resume smoothly after a missed raster frame instead of applying an
    // entire detent in one paint. Normal refresh intervals are unchanged.
    const elapsed = Math.max(0, now - lastFrame)
    clock += Math.min(32, elapsed)
    lastFrame = Math.max(now, lastFrame)
    const { top, active } = track.sample(clock)
    scroller.scrollTop = lastWrite = top
    if (active) frame = requestAnimationFrame(step)
  }
  // Portals can receive wheel input without it ever reaching the scroller.
  function outsideWheel(e: WheelEvent) {
    if (frame && (!(e.target instanceof Node) || !scroller.contains(e.target))) interrupt()
  }
  function wheel(e: WheelEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ||
        !e.cancelable || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      interrupt()
      return
    }
    const route = wheelRoute(e, scroller)
    if (route !== 'gallery' || e.deltaMode === 2 || reduced.matches ||
        document.documentElement.dataset.motionOff === 'true') {
      interrupt()
      if (route === 'boundary') e.preventDefault()
      return
    }
    const now = performance.now()
    if (!frame && now - lastInput >= gestureGapMs) {
      native = e.deltaMode === 0 && Math.abs(e.deltaY) < 40
    }
    lastInput = now
    if (native) return
    const top = scroller.scrollTop
    const limit = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    if (frame && Math.abs(top - lastWrite) > 1) interrupt()
    const delta = e.deltaY * (e.deltaMode === 1 ? 36 : 1) * 1.05
    if (!frame) clock = lastFrame = now
    const at = clock + Math.max(0, Math.min(32, now - lastFrame))
    if (!track.add(at, top, delta, limit)) return
    e.preventDefault()
    lastWrite = top
    if (!frame) frame = requestAnimationFrame(step)
  }
  window.addEventListener('wheel', outsideWheel, { capture: true, passive: true })
  scroller.addEventListener('wheel', wheel, { passive: false })
  scroller.addEventListener('pointerdown', interrupt, { passive: true })
  scroller.addEventListener('keydown', interrupt)
  reduced.addEventListener('change', interrupt)
  return () => {
    interrupt()
    window.removeEventListener('wheel', outsideWheel, true)
    scroller.removeEventListener('wheel', wheel)
    scroller.removeEventListener('pointerdown', interrupt)
    scroller.removeEventListener('keydown', interrupt)
    reduced.removeEventListener('change', interrupt)
  }
}
