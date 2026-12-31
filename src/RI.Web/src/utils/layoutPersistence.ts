import type { SavedViewContext } from './startupState.ts'

// The host merges fields within layout. Keep the complete legacy layout locally,
// but save the frequently changing view separately between layout changes.
export const layoutKey = 'ir-studio-layout-v1'
export const viewKey = 'ir-studio-layout-view-v1'

type Layout = {
  lastView?: SavedViewContext
  slotMapsByScope?: unknown
  columnMap?: unknown
}

export function restoreView<T extends Layout>(layout: T, saved: Pick<Layout, 'lastView'>): T {
  return saved.lastView ? { ...layout, lastView: saved.lastView } : layout
}

export function createLayoutWriter<T extends Layout>(
  local: (key: string, value: object) => void,
  host: (patch: Record<string, unknown>) => void
) {
  let lastLayout: object | undefined
  let lastView: object | undefined
  let lastTop: number | undefined
  return (layout: T, layoutIdentity: object, viewIdentity: object) => {
    const top = layout.lastView?.scrollTop
    const layoutChanged = lastLayout !== layoutIdentity
    const viewChanged = lastView !== viewIdentity || lastTop !== top
    if (!layoutChanged && !viewChanged) return
    const view = { lastView: layout.lastView }
    if (layoutChanged) {
      local(layoutKey, layout)
      const { slotMapsByScope, columnMap, ...prefs } = layout
      host(prefs)
    } else {
      host(view)
    }
    if (viewChanged || layoutChanged) local(viewKey, view)
    lastLayout = layoutIdentity
    lastView = viewIdentity
    lastTop = top
  }
}
