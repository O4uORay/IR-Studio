import type { BackgroundConfig } from '../components/canvas/CanvasModals'

export type Framing = Pick<BackgroundConfig, 'posX' | 'posY' | 'zoom' | 'blur' | 'overlay'>

function framing({ posX, posY, zoom, blur, overlay }: Framing): Framing {
  return { posX, posY, zoom, blur, overlay }
}

// Switching modes never discards local media. Local and preset frames are
// independent; the old shared settings seed each on first use.
export function changeBackground(prev: BackgroundConfig, patch: Partial<BackgroundConfig>): BackgroundConfig {
  const next = { ...prev }
  if (patch.mode && patch.mode !== prev.mode) {
    if (prev.mode === 'custom') next.localFrame = framing(prev)
    if (prev.mode === 'preset') next.presetFrame = framing(prev)
    const restore = patch.mode === 'custom' ? next.localFrame : patch.mode === 'preset' ? next.presetFrame : undefined
    if (restore) Object.assign(next, framing(restore))
  }
  Object.assign(next, patch)
  if (Object.hasOwn(patch, 'customUrl')) {
    next.cachedAccent = undefined
    if (!patch.customUrl) {
      next.customName = next.customPath = next.customMediaType = undefined
      next.localFrame = undefined
    } else if (patch.customUrl !== prev.customUrl) {
      next.posX = next.posY = 50
      next.zoom = 100
    }
  }
  return next
}

export function savedBackground(bg: BackgroundConfig): Record<string, unknown> {
  // DesktopBridge merges fields. Explicit nulls remove old references on
  // clear, whereas JSON drops undefined and would restore a deleted image.
  const ephemeral = bg.customUrl?.startsWith('blob:')
  const keep = !!bg.customUrl && !ephemeral
  return {
    ...bg,
    mode: ephemeral && bg.mode === 'custom' ? 'default' : bg.mode,
    customUrl: keep ? bg.customUrl : null,
    customPath: keep ? bg.customPath ?? null : null,
    customName: keep ? bg.customName ?? null : null,
    customMediaType: keep ? bg.customMediaType ?? null : null,
    localFrame: keep ? bg.localFrame ?? null : null,
    cachedAccent: keep ? bg.cachedAccent ?? null : null
  }
}
