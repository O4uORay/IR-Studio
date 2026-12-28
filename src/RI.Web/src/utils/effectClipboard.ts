import { cloneEffectNode, createDefaultParams, validEffectNode, type AnyEffectNode } from './imageEffects.ts'

export const chainLimit = 48 // ImageEditorStorage.ValidateEffectsArray
const key = 'ir.prism.effect.v1'

// Only the last effect is shared by the app's own WebViews. Never touch native text or image clipboard data.
export function storeEffect(node: AnyEffectNode, storage: Pick<Storage, 'getItem'|'setItem'>): boolean {
  try {
    const json = JSON.stringify(node)
    if (!decodeEffect(json)) return false
    storage.setItem(key, json)
    return storage.getItem(key) === json
  } catch { return false }
}

function compatible(value: unknown, ref: unknown): boolean {
  if (typeof ref === 'number') return Number.isFinite(value)
  if (Array.isArray(ref)) return Array.isArray(value) && (!ref.length || value.every(item => compatible(item, ref[0])))
  if (ref && typeof ref === 'object') {
    return !!value && typeof value === 'object' && Object.entries(ref).every(([k, v]) =>
      compatible((value as Record<string, unknown>)[k], v))
  }
  return typeof value === typeof ref
}

function decodeEffect(raw: string | null): AnyEffectNode | null {
  if (!raw || raw.length > 128 * 1024) return null
  try {
    const node: unknown = JSON.parse(raw)
    return validEffectNode(node) && compatible(node.params, createDefaultParams(node.type)) ? node : null
  } catch { return null }
}
export function readEffect(storage?: Pick<Storage, 'getItem'>): AnyEffectNode | null {
  try { return decodeEffect((storage ?? window.localStorage).getItem(key)) }
  catch { return null }
}

export function insertEffect(effects: AnyEffectNode[], node: AnyEffectNode, afterId?: string) {
  if (effects.length >= chainLimit) return null
  const selected = effects.findIndex(v => v.id === afterId)
  const next = effects.slice()
  const copy = cloneEffectNode(node)
  next.splice(selected < 0 ? next.length : selected + 1, 0, copy)
  return { next, copy }
}

export function effectKey(key: string, command: boolean, shift: boolean, alt: boolean) {
  if (shift || alt) return
  if (!command) return key === 'Delete' ? 'delete' : undefined
  switch (key.toLowerCase()) {
    case 'x': return 'cut'
    case 'c': return 'copy'
    case 'v': return 'paste'
    case 'd': return 'duplicate'
  }
}
