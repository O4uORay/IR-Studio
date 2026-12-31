import type { RadialMode } from './hotkeyRegistry.ts'

export type Point = { x: number; y: number }
export const ASSET_ACTIONS = ['favorite', 'album', 'prism', 'similar', 'locate', 'viewer'] as const
export const BLANK_ACTIONS = ['add', 'wall', 'dedupe', 'note', 'snap', 'settings'] as const
export type AssetAction = typeof ASSET_ACTIONS[number]
export type BlankAction = typeof BLANK_ACTIONS[number]
export type WheelAction = AssetAction | BlankAction

export const RADIUS = 160
export const HUB = 45

export function radialPosition(origin: Point, width: number, height: number) {
  const radius = Math.min(RADIUS, Math.max(1, Math.min(width, height) / 2 - 10))
  const clamp = (v: number, size: number) => Math.max(radius + 10, Math.min(v, size - radius - 10))
  return { x: clamp(origin.x, width), y: clamp(origin.y, height), scale: radius / RADIUS }
}

// Sector zero points straight up. Keep the actual activation point separate
// from the clamped center, so a stationary release at an edge cannot execute.
export function radialSector(origin: Point, cursor: Point, deadZone = HUB): number {
  const dx = cursor.x - origin.x, dy = cursor.y - origin.y
  if (Math.hypot(dx, dy) <= deadZone) return -1
  return (Math.round(Math.atan2(dx, -dy) * 3 / Math.PI) + 6) % 6
}

export function aimFlick(origin: Point, center: Point & {scale: number}, cursor: Point) {
  const dead = HUB * center.scale
  if (radialSector(center, cursor, dead) < 0) return -1
  return radialSector(origin, cursor, dead)
}

export function finishGesture(mode: RadialMode, sector: number, traveled: number, elapsed: number) {
  if (mode === 'click') return 'pick'
  if (sector >= 0) return 'run'
  if (mode === 'both' && traveled <= 9 && elapsed < 350) return 'pick'
  return 'cancel'
}
