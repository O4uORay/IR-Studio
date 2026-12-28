export const CARD_TILT_PERSPECTIVE = 860
export const CARD_TILT_MAX_DEG = 12
export const CARD_TILT_MAX_ROLL_DEG = 2.5

export interface CardTiltMetrics {
  sheenX: number
  sheenY: number
  targetRx: number
  targetRy: number
  targetRz: number
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** Computes the exact same 3D pointer-facing tilt & sheen coordinates used by the main gallery cards. */
export function computeCardTilt(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
): CardTiltMetrics {
  if (rect.width <= 0 || rect.height <= 0) {
    return { sheenX: 50, sheenY: 50, targetRx: 0, targetRy: 0, targetRz: 0 }
  }
  const sheenX = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100)
  const sheenY = clamp(((clientY - rect.top) / rect.height) * 100, 0, 100)
  const nx = sheenX / 50 - 1
  const ny = sheenY / 50 - 1
  return {
    sheenX,
    sheenY,
    targetRy: nx * CARD_TILT_MAX_DEG,
    targetRx: -ny * CARD_TILT_MAX_DEG,
    targetRz: nx * ny * CARD_TILT_MAX_ROLL_DEG
  }
}

export function formatCardTiltTransform(rx: number, ry: number, rz: number): string {
  return `perspective(${CARD_TILT_PERSPECTIVE}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg) scale(1)`
}

export interface CardTiltController {
  move: (host: HTMLElement, surface: HTMLElement, clientX: number, clientY: number) => void
  leave: (surface: HTMLElement | null) => void
  reset: (immediate?: boolean) => void
  dispose: () => void
}

function isTiltMotionDisabled(): boolean {
  if (typeof window === 'undefined') return true
  if (document.documentElement?.dataset.motionOff === 'true') return true
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** Only the active surface is written, and an idle pointer leaves no running frame. */
export function createCardTiltController(): CardTiltController {
  let host: HTMLElement | null = null
  let current: HTMLElement | null = null
  let pointer: { x: number; y: number } | null = null
  let target = computeCardTilt(0, 0, { left: 0, top: 0, width: 0, height: 0 })
  let rx = 0, ry = 0, rz = 0, frame = 0
  let returning = false

  const clear = () => {
    current?.style.removeProperty('--card-tilt')
    host?.style.removeProperty('--sheen-x')
    host?.style.removeProperty('--sheen-y')
    current = host = null
    pointer = null
    returning = false
    rx = ry = rz = 0
  }
  const tick = () => {
    frame = 0
    if (!current?.isConnected || !host?.isConnected) { clear(); return }
    if (pointer) {
      target = computeCardTilt(pointer.x, pointer.y, host.getBoundingClientRect())
      host.style.setProperty('--sheen-x', `${target.sheenX.toFixed(1)}%`)
      host.style.setProperty('--sheen-y', `${target.sheenY.toFixed(1)}%`)
      pointer = null
    }
    const x = returning ? 0 : target.targetRx
    const y = returning ? 0 : target.targetRy
    const z = returning ? 0 : target.targetRz
    rx += (x - rx) * 0.26
    ry += (y - ry) * 0.26
    rz += (z - rz) * 0.26
    const settled = Math.max(Math.abs(x - rx), Math.abs(y - ry), Math.abs(z - rz)) < 0.03
    if (settled && returning) { clear(); return }
    current.style.setProperty('--card-tilt',
      formatCardTiltTransform(settled ? x : rx, settled ? y : ry, settled ? z : rz))
    if (!settled) schedule()
  }
  const schedule = () => { if (!frame) frame = window.requestAnimationFrame(tick) }
  const reset = (immediate = false) => {
    if (!current) return
    if (immediate) {
      if (frame) window.cancelAnimationFrame(frame)
      frame = 0
      clear()
    } else {
      returning = true
      pointer = null
      schedule()
    }
  }
  return {
    move(element, surface, x, y) {
      if (isTiltMotionDisabled()) { reset(true); return }
      if (current !== surface) { reset(true); current = surface; host = element }
      returning = false
      pointer = { x, y }
      schedule()
    },
    leave(surface) { if (surface === current) reset() },
    reset,
    dispose: () => reset(true)
  }
}
