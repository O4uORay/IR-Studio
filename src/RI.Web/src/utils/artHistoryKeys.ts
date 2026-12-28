// Sliders, swatches and dropdowns can keep focus after a click, but have
// no text-edit history. Leave editing fields (including number) to WebView.
export function artHistoryKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (e.defaultPrevented || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return null
  const key = e.key.toLowerCase()
  if (key !== 'z' && key !== 'y') return null
  const target = e.target as HTMLElement | null
  if (target?.isContentEditable || target?.tagName === 'TEXTAREA') return null
  if (target?.tagName === 'INPUT' &&
      !['range','color','checkbox','radio','button'].includes((target as HTMLInputElement).type)) return null
  return key === 'y' || e.shiftKey ? 'redo' : 'undo'
}
