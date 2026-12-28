export const PHONE_ALBUM_ORDER_STORAGE_KEY = 'ir-phone-album-order-v1'

export function readPhoneAlbumOrder(saved: unknown): string[] {
  if (!saved || typeof saved !== 'object' || !('ids' in saved) || !Array.isArray(saved.ids)) return []
  return Array.from(new Set(saved.ids.filter((id): id is string =>
    typeof id === 'string' && id.length > 0 && id.length <= 128
  )))
}

export function orderPhoneAlbums<T extends { id: string }>(albums: readonly T[], order: readonly string[]): T[] {
  const remaining = new Map(albums.map(album => [album.id, album]))
  const sorted: T[] = []
  for (const id of order) {
    const album = remaining.get(id)
    if (!album) continue
    sorted.push(album)
    remaining.delete(id)
  }
  sorted.push(...remaining.values())
  return sorted
}

export function movePhoneAlbum(ids: readonly string[], source: string, target: string, side: 'before' | 'after'): string[] {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return [...ids]
  const next = ids.filter(id => id !== source)
  next.splice(next.indexOf(target) + (side === 'after' ? 1 : 0), 0, source)
  return next
}

export type PhoneCardRect = {
  id: string
  left: number
  top: number
  width: number
  height: number
}

export type PhoneDragHysteresisState = {
  lastSwapAt: number
  lastTargetId: string | null
  lastSwapX: number
  lastSwapY: number
}

export const PHONE_DRAG_CORE_INSET_RATIO = 0.15
export const PHONE_DRAG_SWAP_COOLDOWN_MS = 90
export const PHONE_DRAG_REENTER_MOVE_PX = 16

/**
 * Resolve a stable drop target with core-zone hysteresis (15%~85%) and swap cooldown
 * to eliminate boundary oscillation and sibling card jitter while dragging.
 */
export function pickPhoneAlbumDropTarget(
  pointerX: number,
  pointerY: number,
  order: readonly string[],
  rects: ReadonlyMap<string, PhoneCardRect>,
  draggedId: string,
  options?: {
    listView?: boolean
    now?: number
    hysteresis?: PhoneDragHysteresisState | null
    insetRatio?: number
    cooldownMs?: number
    reenterMovePx?: number
  }
): { targetId: string; side: 'before' | 'after' } | null {
  const draggedIndex = order.indexOf(draggedId)
  if (draggedIndex < 0) return null

  const now = options?.now ?? Date.now()
  const cooldownMs = options?.cooldownMs ?? PHONE_DRAG_SWAP_COOLDOWN_MS
  const reenterMovePx = options?.reenterMovePx ?? PHONE_DRAG_REENTER_MOVE_PX
  const insetRatio = Math.min(0.4, Math.max(0, options?.insetRatio ?? PHONE_DRAG_CORE_INSET_RATIO))
  const hyst = options?.hysteresis

  if (hyst && hyst.lastSwapAt > 0 && now - hyst.lastSwapAt < cooldownMs) {
    return null
  }

  for (let i = 0; i < order.length; i++) {
    const id = order[i]
    if (id === draggedId) continue
    const rect = rects.get(id)
    if (!rect || rect.width <= 0 || rect.height <= 0) continue

    const padX = options?.listView ? Math.min(12, rect.width * 0.06) : rect.width * insetRatio
    const padY = rect.height * insetRatio
    const inCore =
      pointerX >= rect.left + padX &&
      pointerX <= rect.left + rect.width - padX &&
      pointerY >= rect.top + padY &&
      pointerY <= rect.top + rect.height - padY
    if (!inCore) continue

    if (
      hyst &&
      hyst.lastTargetId === id &&
      Math.hypot(pointerX - hyst.lastSwapX, pointerY - hyst.lastSwapY) < reenterMovePx
    ) {
      return null
    }

    // Move directly past the target relative to dragged card index so the swapped card
    // clears out from under the pointer instead of ping-ponging across its midline.
    const side: 'before' | 'after' = i > draggedIndex ? 'after' : 'before'
    return { targetId: id, side }
  }

  return null
}
