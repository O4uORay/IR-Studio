import type { AssetDetail, ComfyWorkflowAnalysis } from '../types'

// A library badge is a hint, not proof that details are available. A
// workflow alone is useful even if there is no API prompt to analyze.
export function hasComfyInfo(detail: AssetDetail, analysis?: ComfyWorkflowAnalysis | null): boolean {
  if (!detail.hasAi) return false
  const graph = detail.comfyAnalysis === undefined ? analysis : detail.comfyAnalysis
  return !!(detail.workflowJson || graph?.isValidApiPrompt ||
    detail.prompt || detail.negativePrompt || detail.model || detail.loras || detail.vae ||
    detail.sampler || detail.scheduler || detail.seed || detail.steps || detail.cfg || detail.denoise)
}
