import { clamp } from './config.ts'

type Point = { x: number; y: number }
type Size = { width: number; height: number }
export type DetailView = Point & { scale: number }
export const fitDetail: DetailView = Object.freeze({ scale: 1, x: 0, y: 0 })

// Translation is relative to the center of the fitted image. At either
// limit the image edge exactly meets the viewport instead of drifting off it.
export function panDetail(view: DetailView, frame: Size, dx: number, dy: number): DetailView {
  const limitX = frame.width * (view.scale - 1) / 2
  const limitY = frame.height * (view.scale - 1) / 2
  return {
    scale: view.scale,
    x: clamp(view.x + dx, -limitX, limitX),
    y: clamp(view.y + dy, -limitY, limitY),
  }
}

export function zoomDetail(view: DetailView, frame: Size, point: Point, requested: number): DetailView {
  const scale = clamp(requested, 1, 6)
  if (scale === 1) return fitDetail
  const delta = scale / view.scale - 1
  return panDetail({ ...view, scale }, frame, (view.x - point.x) * delta, (view.y - point.y) * delta)
}

// Interpolating all three coordinates together keeps the requested anchor
// stationary throughout a zoom, including rapid successive wheel ticks.
export function approachDetail(view: DetailView, target: DetailView, dtMs: number): DetailView {
  const progress = 1 - Math.exp(-Math.max(1, dtMs) / 42)
  const distance = Math.max(
    Math.abs(target.x - view.x), Math.abs(target.y - view.y), Math.abs(target.scale - view.scale) * 1000,
  )
  if (distance < 0.3) return target
  return {
    x: view.x + (target.x - view.x) * progress,
    y: view.y + (target.y - view.y) * progress,
    scale: view.scale + (target.scale - view.scale) * progress,
  }
}

// Keep only the last image intent. A second press freezes the deadline so a
// release just after 200 ms cannot open the lightbox under the pointer.
export function createImageTapGate(delay: (run: () => void, ms: number) => () => void) {
  let pending: { id: number; stop: () => void } | undefined
  function cancel() {
    pending?.stop()
    pending = undefined
  }
  function press(id?: number) {
    if (pending && pending.id === id) pending.stop()
    else cancel()
  }
  function activate(id: number, lightbox: () => void, viewer: () => void) {
    if (pending?.id === id) {
      cancel()
      viewer()
      return
    }
    cancel()
    const intent: { id: number; stop: () => void } = { id, stop: delay(() => {
      if (pending !== intent) return
      pending = undefined
      lightbox()
    }, 200) }
    pending = intent
  }
  return { press, activate, cancel }
}
