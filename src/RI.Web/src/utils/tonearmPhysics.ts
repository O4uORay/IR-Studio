/**
 * Pure physical geometry & interaction mapping for the 3D Vinyl Music Stage tonearm.
 *
 * Coordinate system: 100 x 100 normalized turntable deck surface (.cs-vms-deck-surface).
 * - Vinyl center: (50, 50), effective vinyl radius ≈ 44.5, 64% album cover radius ≈ 28.5.
 * - Tonearm pivot: (91, 16), unrotated (0deg) stylus tip: (89, 62), arm vector (-2, +46).
 * - Clockwise CSS rotation (+deg) swings the stylus inward toward the record center.
 * - The limiting contour is the stroked, rounded headshell, not the stylus.
 *   At 376px the arm spans 374px and the label radius is 106.8032px.
 *   +10.55deg leaves 3.49px at that worst size (see tonearmPhysics.test).
 * - At -11deg (parked): stylus distance ≈ 49.2 (1.105 * R_vinyl, cleanly parked on right rest).
 */

export const TONEARM_PIVOT_X = 91
export const TONEARM_PIVOT_Y = 16
export const TONEARM_STYLUS_REST_X = 89
export const TONEARM_STYLUS_REST_Y = 62

export const TONEARM_PARKED_ANGLE = -11
export const TONEARM_DROP_OFF_THRESHOLD = 0.5
export const TONEARM_GROOVE_START_ANGLE = 1.5
export const TONEARM_GROOVE_END_ANGLE = 10.55
export const TONEARM_DRAG_MIN_ANGLE = -14
export const TONEARM_DRAG_MAX_ANGLE = TONEARM_GROOVE_END_ANGLE
export const TONEARM_CLICK_DRAG_THRESHOLD_PX = 4

const BASE_VECTOR_X = TONEARM_STYLUS_REST_X - TONEARM_PIVOT_X // -2
const BASE_VECTOR_Y = TONEARM_STYLUS_REST_Y - TONEARM_PIVOT_Y // +46
const BASE_BEARING_DEG = (Math.atan2(BASE_VECTOR_Y, BASE_VECTOR_X) * 180) / Math.PI
const MIN_POINTER_RADIUS_PX = 8

export type TonearmDropAction =
  | {
      kind: 'pause'
      shouldPause: boolean
      targetAngle: number
    }
  | {
      kind: 'seek'
      progress: number
      shouldPlay: boolean
      targetAngle: number
    }

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function normalizeSignedDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180
  if (d === -180) d = 180
  return d
}

/**
 * Maps normalized playback progress [0, 1] to tonearm angle inside the valid black vinyl groove.
 */
export function progressToTonearmAngle(progress: number): number {
  const p = clamp(progress, 0, 1)
  return TONEARM_GROOVE_START_ANGLE + p * (TONEARM_GROOVE_END_ANGLE - TONEARM_GROOVE_START_ANGLE)
}

/**
 * Inverse-maps a tonearm angle back to normalized playback progress [0, 1].
 */
export function angleToTonearmProgress(angle: number): number {
  if (!Number.isFinite(angle)) return 0
  const span = TONEARM_GROOVE_END_ANGLE - TONEARM_GROOVE_START_ANGLE
  if (span <= 0) return 0
  return clamp((angle - TONEARM_GROOVE_START_ANGLE) / span, 0, 1)
}

/**
 * Converts a screen-space pointer coordinate relative to the tonearm pivot into a clamped
 * clockwise rotation angle (in CSS rotate degrees).
 */
export function pointerToTonearmAngle(
  pivotX: number,
  pivotY: number,
  clientX: number,
  clientY: number,
  fallbackAngle = TONEARM_PARKED_ANGLE
): number {
  const dx = clientX - pivotX
  const dy = clientY - pivotY
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return clamp(fallbackAngle, TONEARM_DRAG_MIN_ANGLE, TONEARM_DRAG_MAX_ANGLE)
  }
  if (Math.hypot(dx, dy) < MIN_POINTER_RADIUS_PX) {
    return clamp(fallbackAngle, TONEARM_DRAG_MIN_ANGLE, TONEARM_DRAG_MAX_ANGLE)
  }
  const bearingDeg = (Math.atan2(dy, dx) * 180) / Math.PI
  const deltaDeg = normalizeSignedDeg(bearingDeg - BASE_BEARING_DEG)
  return clamp(deltaDeg, TONEARM_DRAG_MIN_ANGLE, TONEARM_DRAG_MAX_ANGLE)
}

/**
 * Resolves the physical drop outcome when the user releases a dragged tonearm.
 * - angle < 0.5deg (dragged off outer vinyl rim): lift & park back to -11deg, pause if playing.
 * - angle >= 0.5deg (dropped onto vinyl groove): seek to corresponding progress and start playing if paused.
 */
export function resolveTonearmDropAction(angle: number, wasPlaying: boolean): TonearmDropAction {
  const safeAngle = Number.isFinite(angle) ? angle : TONEARM_PARKED_ANGLE
  if (safeAngle < TONEARM_DROP_OFF_THRESHOLD) {
    return {
      kind: 'pause',
      shouldPause: wasPlaying,
      targetAngle: TONEARM_PARKED_ANGLE
    }
  }
  const progress = angleToTonearmProgress(safeAngle)
  return {
    kind: 'seek',
    progress,
    shouldPlay: !wasPlaying,
    targetAngle: progressToTonearmAngle(progress)
  }
}

/**
 * Computes the stylus tip position in normalized deck percentage coordinates (0..100)
 * for any given clockwise rotation angle.
 */
export function computeStylusDeckPercent(angle: number): { x: number; y: number } {
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const rx = BASE_VECTOR_X * cos - BASE_VECTOR_Y * sin
  const ry = BASE_VECTOR_X * sin + BASE_VECTOR_Y * cos
  return {
    x: TONEARM_PIVOT_X + rx,
    y: TONEARM_PIVOT_Y + ry
  }
}
