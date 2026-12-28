export type ViewerTarget = 'standalone' | 'embedded'
export function viewerTarget(value: unknown): ViewerTarget {
  return value === 'embedded' ? value : 'standalone'
}

/**
 * Pure presentation state machine for media viewers:
 * - 'normal': regular window (normal or OS-maximized to rcWork) with docked top/bottom UI
 * - 'pure': window-fullscreen pure canvas mode (NO window resize, hides all UI, media fills 100% of current window)
 * - 'full': native monitor fullscreen (covers rcMonitor including taskbar, hides UI)
 * - 'fullFromPure': entered native fullscreen from 'pure', so Escape steps back to 'pure' first
 */
export type ViewerMode = 'normal' | 'pure' | 'full' | 'fullFromPure'

export function nextViewerMode(mode: ViewerMode, action: 'pure' | 'full' | 'escape'): ViewerMode | 'close' {
  if (action === 'pure') return mode === 'pure' ? 'normal' : 'pure'
  if (mode === 'fullFromPure') return 'pure'
  if (mode === 'full') return 'normal'
  if (action === 'escape') return mode === 'pure' ? 'normal' : 'close'
  return mode === 'pure' ? 'fullFromPure' : 'full'
}
