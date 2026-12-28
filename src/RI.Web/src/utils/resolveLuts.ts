import type { AnyEffectNode } from './imageEffects'
import { parseCubeLut, type ParsedCubeLut } from './cubeLut.ts'

type LoadCube = (id: string) => Promise<{ lutId: string; text: string } | null>

// The caller owns the registry. Never cache images or LUTs across workspaces.
export async function resolveLuts(nodes: readonly AnyEffectNode[], load: LoadCube, available = new Map<string, ParsedCubeLut>()) {
  const registry = new Map(available)
  const missing = new Set<string>()
  const seen = new Set<string>()
  for (const node of nodes) {
    if (node.type !== 'lut') continue
    const { lutId, lutName } = node.params
    if (!lutId || registry.has(lutId) || seen.has(lutId)) continue
    seen.add(lutId)
    try {
      const saved = await load(lutId)
      if (!saved?.text || saved.lutId !== lutId) throw new Error('LUT unavailable')
      registry.set(lutId, parseCubeLut(saved.text, lutName))
    } catch {
      missing.add(lutName || lutId)
    }
  }
  return { registry, missing: [...missing] }
}
export function activeLuts(nodes: readonly AnyEffectNode[] = []) {
  return nodes.filter(n => n.type === 'lut' && n.enabled && n.strength > 0 && n.params.lutId)
}
