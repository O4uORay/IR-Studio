export interface ViewerFrameSizeInput {
  viewportWidth: number
  viewportHeight: number
  mediaWidth: number
  mediaHeight: number
  isVideo: boolean
  isAudio: boolean
  sidePanelWidth: number
  maximized: boolean
}

export interface ViewerFrameSizeResult {
  width: number
  height: number
  mainWidth: number
  isPortrait: boolean
}

export interface DragOffset {
  x: number
  y: number
}

export interface ViewerFramePlacement {
  left: number
  top: number
  width: number
  height: number
  mainWidth: number
  isPortrait: boolean
}

const TOPBAR_HEIGHT = 40
const VIDEO_BOTTOM_DOCK_HEIGHT = 68
const VIEWPORT_MARGIN = 36
const EDGE_SAFE_PAD = 16

/**
 * Computes the base (panel-free) main media width & frame height, then expands outward
 * to the right when a side panel (episode list / AI params) opens.
 * - Portrait video/image tightly hugs its natural vertical aspect ratio from frame 0.
 * - Landscape media leaves comfortable breathing room so opening a right-side panel
 *   can expand outward with minimal or zero horizontal shift.
 */
export function computeViewerFrameSize(input: ViewerFrameSizeInput): ViewerFrameSizeResult {
  const vw = Math.max(360, Math.round(input.viewportWidth || 1280))
  const vh = Math.max(320, Math.round(input.viewportHeight || 800))
  const sideW = Math.max(0, Math.round(input.sidePanelWidth || 0))

  if (input.maximized) {
    return {
      width: vw,
      height: vh,
      mainWidth: Math.max(240, vw - sideW),
      isPortrait: false
    }
  }

  const maxTotalW = Math.max(320, Math.min(Math.round(vw * 0.94), vw - VIEWPORT_MARGIN))
  const maxTotalH = Math.max(300, Math.min(Math.round(vh * 0.88), vh - VIEWPORT_MARGIN))

  if (input.isAudio) {
    const mainW = Math.min(540, maxTotalW)
    const height = Math.min(540, maxTotalH)
    return { width: mainW, height, mainWidth: mainW, isPortrait: false }
  }

  const mw = Number.isFinite(input.mediaWidth) && input.mediaWidth > 0 ? input.mediaWidth : 0
  const mh = Number.isFinite(input.mediaHeight) && input.mediaHeight > 0 ? input.mediaHeight : 0
  const isPortrait = mw > 0 && mh > 0 && mh > mw * 1.04

  const chromeH = TOPBAR_HEIGHT + (input.isVideo ? VIDEO_BOTTOM_DOCK_HEIGHT : 0)

  if (isPortrait) {
    const targetH = Math.max(360, maxTotalH)
    const stageH = Math.max(240, targetH - chromeH)
    const naturalStageW = Math.round(stageH * (mw / mh))
    // Keep video control dock crisp on a single row while tightly hugging portrait proportions
    const minMainW = input.isVideo ? Math.min(540, maxTotalW) : Math.min(380, maxTotalW)
    const maxPortraitMainW = Math.max(minMainW, Math.min(Math.round(vw * 0.54), maxTotalW))
    const baseMainW = Math.max(
      minMainW,
      Math.min(naturalStageW + 16, maxPortraitMainW)
    )
    const width = Math.min(maxTotalW, baseMainW + sideW)
    return {
      width,
      height: targetH,
      mainWidth: Math.max(240, width - sideW),
      isPortrait: true
    }
  }

  // Landscape or unknown-aspect media: stable main viewport width that does NOT shrink when toggling side panel
  // (unless mainWidth + sideW would exceed the entire viewport maxTotalW).
  const baseMainW = Math.min(Math.round(vw * 0.72), maxTotalW)
  const width = Math.min(maxTotalW, baseMainW + sideW)
  const height = maxTotalH
  return {
    width,
    height,
    mainWidth: Math.max(300, width - sideW),
    isPortrait: false
  }
}

/**
 * Computes exact viewport (left, top) + (width, height) anchored to the MAIN media viewport.
 * Opening/closing the right-side episode drawer or params panel keeps the main video/image
 * left edge and width completely stationary, growing strictly outward to the right.
 * Only if the expanded right edge would exceed viewport right bound does it shift left
 * by the minimum amount required to avoid clipping.
 */
export function computeViewerFramePlacement(
  input: ViewerFrameSizeInput,
  dragOffset: DragOffset
): ViewerFramePlacement {
  const vw = Math.max(360, Math.round(input.viewportWidth || 1280))
  const vh = Math.max(320, Math.round(input.viewportHeight || 800))
  const size = computeViewerFrameSize(input)

  if (input.maximized) {
    return {
      left: 0,
      top: 0,
      width: vw,
      height: vh,
      mainWidth: size.mainWidth,
      isPortrait: false
    }
  }

  // Center strictly by the panel-free mainWidth so toggling the right drawer never yanks the video left!
  const baseLeft = Math.round((vw - size.mainWidth) * 0.5)
  const baseTop = Math.round((vh - size.height) * 0.5)

  const clampedDrag = clampViewerDragOffset(dragOffset, size.mainWidth, size.height, vw, vh)
  let left = baseLeft + clampedDrag.x
  const top = baseTop + clampedDrag.y

  // Only shift left by the minimum overflow if the right-side docked panel would clip past the right edge
  const sideW = Math.max(0, Math.round(input.sidePanelWidth || 0))
  if (sideW > 0) {
    const rightEdge = left + size.width
    const maxRight = vw - EDGE_SAFE_PAD
    if (rightEdge > maxRight) {
      left = Math.max(EDGE_SAFE_PAD, maxRight - size.width)
    }
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: size.width,
    height: size.height,
    mainWidth: size.mainWidth,
    isPortrait: size.isPortrait
  }
}

/**
 * Clamps topbar drag translation (relative to the main-centered origin) so the viewer
 * titlebar can NEVER be lost off-screen.
 */
export function clampViewerDragOffset(
  offset: DragOffset,
  anchorWidth: number,
  frameHeight: number,
  viewportWidth: number,
  viewportHeight: number
): DragOffset {
  const vw = Math.max(360, viewportWidth)
  const vh = Math.max(320, viewportHeight)
  const baseLeft = Math.round((vw - anchorWidth) * 0.5)
  const baseTop = Math.round((vh - frameHeight) * 0.5)

  const minKeepX = Math.min(180, anchorWidth * 0.5)
  const minLeft = minKeepX - anchorWidth
  const maxLeft = vw - minKeepX
  const minTop = 8
  const maxTop = Math.max(minTop, vh - 48)

  const clampedLeft = Math.min(maxLeft, Math.max(minLeft, baseLeft + offset.x))
  const clampedTop = Math.min(maxTop, Math.max(minTop, baseTop + offset.y))

  return {
    x: Math.round(clampedLeft - baseLeft),
    y: Math.round(clampedTop - baseTop)
  }
}
