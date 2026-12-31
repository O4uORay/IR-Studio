export type AssetKind = 'image' | 'video' | 'audio' | 'workflow' | 'lora' | 'model'

export interface Asset {
  id: number
  path: string
  name: string
  extension: string
  sizeBytes: number
  width?: number
  height?: number
  folderId: number
  favorite: boolean
  hidden: boolean
  note?: string
  kind: AssetKind
  thumbUrl?: string
  artist?: string | null
  album?: string | null
  audioTitle?: string | null
  durationSec?: number | null
  phoneAlbumKey?: string
  modifiedAt: number
  timeCalibrated?: boolean
  captureSortAt?: number | null
  createdAt?: number
  exifTakenAt?: number
  takenAt?: number
  indexedAt?: number
  hasAi: boolean
}

export interface AssetDetail extends Asset {
  color?: string | null
  previewUrl?: string
  tags: string[]
  prompt?: string
  negativePrompt?: string
  workflowJson?: string
  model?: string
  loras?: string
  vae?: string
  sampler?: string
  scheduler?: string
  denoise?: string
  seed?: string
  steps?: string
  cfg?: string
  aiWidth?: string
  aiHeight?: string
  parseStatus?: string
  comfyAnalysis?: ComfyWorkflowAnalysis | null
}

export type ComfyModelKind = 'checkpoint' | 'unet' | 'clip' | 'vae'
export type ComfyModelOutputKind = 'model' | 'clip' | 'vae'
export type ComfyPromptRole = 'positive' | 'negative' | 'unknown'
export type ComfyResolutionScope = 'generation' | 'candidate'

export interface ComfyWorkflowAnalysis {
  isValidApiPrompt: boolean
  models: ComfyModelInfo[]
  loras: ComfyLoraInfo[]
  samplers: ComfySamplerInfo[]
  prompts: ComfyPromptInfo[]
  resolutions: ComfyResolutionInfo[]
  unknownNodes: ComfyUnknownNodeInfo[]
  warnings: ComfyAnalysisWarning[]
}

export interface ComfyModelInfo {
  kind: ComfyModelKind
  name: string
  sourceNodeId: string
  classType: string
  outputs: ComfyModelOutputKind[]
}

export interface ComfyLoraInfo {
  name: string
  modelStrength: number | null
  clipStrength: number | null
  sourceNodeId: string
  classType: string
  modelInputNodeId: string | null
  clipInputNodeId: string | null
}

export interface ComfySamplerInfo {
  sourceNodeId: string
  classType: string
  seed: string | null
  steps: number | null
  cfg: number | null
  samplerName: string | null
  scheduler: string | null
  denoise: number | null
  modelInputNodeId: string | null
  positiveInputNodeId: string | null
  negativeInputNodeId: string | null
  latentOrImageInputNodeId: string | null
}

export interface ComfyPromptInfo {
  role: ComfyPromptRole
  text: string
  sourceNodeId: string
  classType: string
  samplerNodeIds: string[]
}

export interface ComfyResolutionInfo {
  width: number
  height: number
  scope: ComfyResolutionScope
  sourceNodeId: string
  classType: string
  samplerNodeIds: string[]
}

export interface ComfyUnknownNodeInfo {
  nodeId: string
  classType: string
}

export interface ComfyAnalysisWarning {
  code: string
  nodeId: string | null
  message: string
}

export interface FolderNode {
  id: number
  name: string
  parentId?: number
  icon: string
  color: string
  linkedFolderId?: number
  count: number
  rootPath?: string | null
}

export interface SubfolderNode {
  id: string
  workspaceNodeId: number
  folderId: number
  name: string
  path: string
  parentPath?: string | null
  directCount: number
  remotePath?: string
  totalCount: number
}

export type MotionStyle = 'smooth' | 'spring' | 'snappy'

export interface MotionConfig {
  speed: number
  style: MotionStyle
}

export interface FocalPoint {
  x: number
  y: number
}

export interface CardSizeOverride {
  heightRatio?: number
  featured?: boolean
  colSpan?: number | 'full'
  customWidth?: number
  customHeight?: number
}

export interface CustomSidebarFilter {
  id: string
  group: 'library' | 'ai'
  name: string
  mediaKinds?: ('image' | 'video' | 'audio')[]
  tagQuery?: string
  folderId?: number
  aiOnly?: boolean
}

export interface PromptRecord {
  id: number
  title: string
  prompt: string
  negativePrompt: string
  note: string
  groupId?: number
  groupName?: string
  imagePath?: string
  imageUrl?: string
  visibility: 'private' | 'public' | 'unlisted'
}

export interface PromptGroup { id: number; name: string; parentId?: number; position: number }
export interface ModelAsset { id: number; path: string; name: string; kind: string; sizeBytes: number; baseModel?: string; triggerWords?: string; category?: string }
export interface WorkflowInfo { name: string; json: string }

export interface Snapshot {
  phoneFolderIds?: number[]
  assets: Asset[]
  folders: FolderNode[]
  subfolders?: SubfolderNode[]
  promptGroups: PromptGroup[]
  prompts: PromptRecord[]
  models: ModelAsset[]
  workflows: WorkflowInfo[]
  comfyAssetPaths: string[]
  recentAssetPaths: string[]
  recentViews?: import('./utils/recentViews').RecentView[]
  counts: { all: number; image: number; video: number; audio: number; favorite: number; trash: number; untagged: number }
  theme: 'dark' | 'light'
  uiPreferences: { leftSidebarWidth: number; rightInspectorWidth: number; thumbnailSize: number }
}

export interface RescanResult {
  added: number
  updated: number
  removed: number
  skipped: number
  failed: number
  foldersScanned: number
  foldersFailed: number
  snapshot: Snapshot
}

export interface ImportProgress {
  id: string
  kind: 'folder'
  phase: 'waiting' | 'scanning' | 'indexing' | 'completed' | 'cancelled' | 'failed'
  name: string
  folderId?: number
  started: number
  finished?: number
  canCancel: boolean
  found: number
  processed: number
  added: number
  existing: number
  updated: number
  skipped: number
  failed: number
  directoryErrors: number
  warnings: number
  error?: string
}
