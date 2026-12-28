export const DRAWER_TRAVEL_MS = 240
export const DRAWER_TRAVEL_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

type Bounds = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

export function intersectsDrawerViewport(card: Bounds, view: Bounds): boolean {
  return card.right > view.left && card.left < view.right && card.bottom > view.top && card.top < view.bottom
}

export function drawerCardOffset(first: Bounds, last: Bounds): { x: number; y: number } {
  return { x: first.left - last.left, y: first.top - last.top }
}


export function drawerTargetWidth({
  workspaceWidth, leftWidth, rightWidth, leftOpen, rightDocked, horizontalInset
}: {
  workspaceWidth: number
  leftWidth: number
  rightWidth: number
  leftOpen: boolean
  rightDocked: boolean
  horizontalInset: number
}) {
  return Math.max(1, workspaceWidth - (leftOpen ? leftWidth : 0) -
    (rightDocked ? rightWidth : 0) - horizontalInset)
}

export function isEditingControl(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  const element = target as HTMLElement
  if (element.isContentEditable || element.closest('input, textarea, select')) return true
  const editable = element.closest('[contenteditable]')?.getAttribute('contenteditable')?.toLowerCase()
  return editable === '' || editable === 'true' || editable === 'plaintext-only'
}

export function drawerShortcut(event: Pick<KeyboardEvent,
  'key' | 'target' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing' | 'repeat'>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
      event.repeat || isEditingControl(event.target)) return null
  return event.key === '[' ? 'left' : event.key === ']' ? 'right' : null
}
