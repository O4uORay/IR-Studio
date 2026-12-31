import type { Asset } from '../types.ts'
import { canSendToCut } from './cutLibrary.ts'
import { supportsImageEditing } from './imageEditing.ts'

// Shared by the sidebar and card menu. Cut accepts public media only.
// Prism and local cutout keep their existing access within the private view.
export const galleryEditors = {
  openPrism: (a: Asset) => a.kind === 'image' && !a.hidden && supportsImageEditing(a.extension),
  openCut: canSendToCut,
}
type Editor = keyof typeof galleryEditors

export function editorCandidate(command: Editor, selected: readonly Asset[], visible: readonly Asset[],
  privateIds: ReadonlySet<number>): Asset | undefined {
  const accepts = (a: Asset) => galleryEditors[command](a, privateIds)
  // Cut can start empty; Prism historically falls back to the first editable image.
  return selected.find(accepts) ?? (command === 'openPrism' ? visible.find(accepts) : undefined)
}

export function galleryEditorMenu(target: Asset, snapshot: ReadonlyMap<string, Asset>,
  privateIds: ReadonlySet<number>, close: () => void,
  handlers: { openPrism: (a: Asset) => void; openCut: (a: Asset) => void; cutout: (a: Asset) => void }) {
  function resolve(command: Editor) {
    const current = snapshot.get(target.path)
    return current?.id === target.id && galleryEditors[command](current, privateIds) ? current : undefined
  }
  function bind(command: Editor, run: (a: Asset) => void) {
    if (!resolve(command)) return undefined
    return () => {
      const asset = resolve(command)
      close()
      if (asset) run(asset)
    }
  }
  return {
    onEditImage: bind('openPrism', handlers.openPrism),
    onEditVideo: bind('openCut', handlers.openCut),
    onCutout: bind('openPrism', handlers.cutout),
  }
}