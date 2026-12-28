const VIDEO_CLICK_DELAY_MS = 500

export function mediaClickDelay(detail: number): number | null {
  return detail === 0 ? 0 : detail === 1 ? VIDEO_CLICK_DELAY_MS : null
}

export function isStationaryMediaPress(start: { x: number; y: number }, x: number, y: number): boolean {
  return Math.hypot(x - start.x, y - start.y) < 4
}
