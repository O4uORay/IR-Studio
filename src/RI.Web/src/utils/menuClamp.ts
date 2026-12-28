export type ViewportBounds = {
  width: number
  height: number
}

export type RectLike = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type ClampedMenuPosition = {
  left: number
  top: number
  maxHeight: number
  origin: string
  flipX: boolean
  flipY: boolean
}

const DEFAULT_PAD = 8

/**
 * Clamp a cursor-anchored floating menu (e.g. context menu) strictly inside all four viewport edges.
 */
export function clampPointMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewport: ViewportBounds,
  pad = DEFAULT_PAD
): ClampedMenuPosition {
  const vw = Math.max(pad * 2 + 1, viewport.width)
  const vh = Math.max(pad * 2 + 1, viewport.height)
  const safeW = Math.min(Math.max(1, menuWidth), Math.max(1, vw - pad * 2))
  const safeH = Math.min(Math.max(1, menuHeight), Math.max(1, vh - pad * 2))

  const flipX = x + safeW + pad > vw
  const flipY = y + safeH + pad > vh

  const preferredLeft = flipX ? x - safeW : x
  const preferredTop = flipY ? y - safeH : y

  const left = Math.round(Math.max(pad, Math.min(preferredLeft, vw - safeW - pad)))
  const top = Math.round(Math.max(pad, Math.min(preferredTop, vh - safeH - pad)))
  const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`

  return {
    left,
    top,
    maxHeight: Math.max(64, vh - pad * 2),
    origin,
    flipX,
    flipY
  }
}

/**
 * Clamp an element-anchored popover/dropdown strictly inside all four viewport edges.
 */
export function clampAnchoredPopoverPosition(
  anchor: RectLike,
  menuWidth: number,
  menuHeight: number,
  viewport: ViewportBounds,
  options?: {
    align?: 'start' | 'end'
    placement?: 'bottom' | 'right'
    offset?: number
    pad?: number
  }
): ClampedMenuPosition {
  const pad = options?.pad ?? DEFAULT_PAD
  const offset = options?.offset ?? 6
  const placement = options?.placement ?? 'bottom'
  const align = options?.align ?? 'start'
  const vw = Math.max(pad * 2 + 1, viewport.width)
  const vh = Math.max(pad * 2 + 1, viewport.height)
  const safeW = Math.min(Math.max(1, menuWidth), Math.max(1, vw - pad * 2))
  const safeH = Math.min(Math.max(1, menuHeight), Math.max(1, vh - pad * 2))

  if (placement === 'right') {
    const rightSpace = vw - anchor.right - offset - pad
    const leftSpace = anchor.left - offset - pad
    const flipX = rightSpace < safeW && leftSpace > rightSpace
    const preferredLeft = flipX ? anchor.left - safeW - offset : anchor.right + offset
    const left = Math.round(Math.max(pad, Math.min(preferredLeft, vw - safeW - pad)))

    const belowSpace = vh - anchor.top - pad
    const flipY = belowSpace < safeH && anchor.bottom - pad > belowSpace
    const preferredTop = flipY ? anchor.bottom - safeH : anchor.top
    const top = Math.round(Math.max(pad, Math.min(preferredTop, vh - safeH - pad)))
    const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`

    return {
      left,
      top,
      maxHeight: Math.max(64, vh - pad * 2),
      origin,
      flipX,
      flipY
    }
  }

  const belowSpace = vh - anchor.bottom - offset - pad
  const aboveSpace = anchor.top - offset - pad
  const flipY = belowSpace < safeH && aboveSpace > belowSpace
  const preferredTop = flipY ? anchor.top - safeH - offset : anchor.bottom + offset
  const top = Math.round(Math.max(pad, Math.min(preferredTop, vh - safeH - pad)))

  const rawLeft = align === 'end' ? anchor.right - safeW : anchor.left
  const flipX = align === 'end' ? rawLeft >= pad : rawLeft + safeW + pad > vw
  const left = Math.round(Math.max(pad, Math.min(rawLeft, vw - safeW - pad)))
  const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`

  return {
    left,
    top,
    maxHeight: Math.max(64, vh - pad * 2),
    origin,
    flipX,
    flipY
  }
}
