import type { AssetDetail, ComfyWorkflowAnalysis } from '../types.ts'

type FetchAnalysis = (path: string) => Promise<ComfyWorkflowAnalysis>

// null is the new host's explicit "nothing to analyze". Only older hosts
// omit this field. A gallery row is a hint and never overrides fresh detail.
export async function resolveComfyAnalysis(
  asset: AssetDetail,
  fetch: FetchAnalysis
): Promise<ComfyWorkflowAnalysis | undefined> {
  if (!asset.hasAi) return undefined
  if (asset.comfyAnalysis !== undefined) return asset.comfyAnalysis ?? undefined
  return fetch(asset.path)
}

// Store only in-flight reads. Selection and the viewer can ask for the same
// details in a single click. A completed read must never mask later tag edits.
export function shareDetailRead(fetch: (path: string) => Promise<AssetDetail>) {
  const requests = new Map<string, Promise<AssetDetail>>()
  return (path: string) => {
    const existing = requests.get(path)
    if (existing) return existing
    const pending = fetch(path).finally(() => requests.delete(path))
    requests.set(path, pending)
    return pending
  }
}
