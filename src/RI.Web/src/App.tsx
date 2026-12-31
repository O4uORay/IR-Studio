import { shouldYieldGalleryWheel } from './utils/galleryWheel'
import { isAddMode, normalizePickerView, type AddMode, type PickerView } from './utils/importSelection'
import { drawerGate } from './utils/drawerGate'
import { changeBackground, savedBackground } from './utils/backgroundSettings.ts'
import {useGalleryTools} from './assistant/galleryTools'
import {studioOptions, useStudioFeature} from './hooks/useStudioFeature.ts'
import { useGallerySearch } from './hooks/useGallerySearch'
import {changeCharacters,readCharacters,type ImageCharacters} from './utils/imageCharacters'
import {readBarPosition,type BarPoint} from './utils/toolbarPosition'
import { useSurfaceAwake } from './hooks/useSurfaceAwake'
import { tr as ui, useInterfaceLanguage as useUiLocale } from './utils/uiLanguage.ts'
import { CloseButton } from './components/CloseButton'
import { ReleaseUpdates } from './components/canvas/ReleaseUpdates'
import { DiagnosticsNotice } from './components/canvas/LocalDiagnostics'
import { displayMode, resolveTone, type DisplayMode } from './themes/appearance'
import { FolderImport, type ImportHandle } from './FolderImport'
import {flushPendingSketchPages} from './utils/sketchbookStore'
import {Forge} from './Forge'
import { Dedupe } from './dedupe/Dedupe'
import CutoutDialog from './components/canvas/CutoutDialog'
import { editorCandidate, galleryEditorMenu, galleryEditors } from './utils/galleryEditors'
import { createVisibleSelection, indexFolders } from './utils/galleryIndex'
import { canSendToCut, resolveCutPaths } from './utils/cutLibrary'
import { LocateFixed as ReturnToSearch, X as DismissSearch } from 'lucide-react'
import { viewerTarget } from './utils/viewerMode'
import { startupIdle } from './utils/startupIdle.ts'
import { revealWorkbench } from './components/canvas/StartupHandoff'
import { DrawerShell } from './components/canvas/DrawerShell'
import {
  setArtImmersed,
  setArtLeftOpen,
  setArtRightOpen,
  toggleArtImmersed,
  toggleArtLeftOpen,
  toggleArtRightOpen,
  toggleArtRightPinned,
  useArtWorkspaceLayout
} from './utils/artWorkspaceStore'
import { createVideoPlaybackState } from './utils/videoPlayback'
import { buildVideoEpisodeQueue } from './utils/videoEpisodeQueue'
import { pinGalleryTimes, sameAssetRevision, type GalleryTimePatch } from './utils/galleryBrowseState'
import { createPortal } from 'react-dom'
import { resolveBundledFamily } from './utils/fontRender'
import type { PrismHandoffDraft } from './utils/prismHandoff'
import { supportsImageEditing } from './utils/imageEditing'
import { normalizePath } from './utils/normalizePath'
import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import {
  AudioLines, Box, Calendar, ChevronDown, ChevronRight, Clock, Disc3, Eye, EyeOff,
  FileCode2, FileImage, Film, FolderHeart, FolderOpen, Heart, Layers, LockKeyhole,
  Sliders, Smartphone, Tag, Trash2, X
} from 'lucide-react'
import {
  beginWindowResize,
  closeMediaViewer,
  copyAssetImage,
  deleteAssetFile,
  getAudioMetadataBatch,
  invoke,
  isDesktopHost,
  onTaskbarMediaCommand,
  onViewerClosed,
  onLibraryIndexChanged,
  onNotebookAlarmTriggered,
  onPrismEvent,
  onViewerEvent,
  onWindowActivityChanged,
  onWindowStateChanged,
  openMediaViewer,
  openPrismWindow,
  pickCoverImage,
  setAssetColor,
  setTaskbarPlayback,
  updateAudioMetadata
} from './bridge'
import type {
  Asset,
  AssetDetail,
  CardSizeOverride,
  ComfyWorkflowAnalysis,
  CustomSidebarFilter,
  FocalPoint,
  FolderNode,
  MotionConfig,
  PromptRecord,
  RescanResult,
  Snapshot
} from './types'
import {
  applyAccentThemeToRoot,
  readCachedAccentTheme,
  sanitizeAccentTheme,
  writeCachedAccentTheme,
  type AccentThemeConfig
} from './utils/accentTheme'
import {
  applyGeminiSkinToRoot,
  applyMellowMasterOpacity,
  applyMellowSurfaceToRoot,
  DEFAULT_MELLOW_DARK_SURFACE,
  DEFAULT_MELLOW_LIGHT_SURFACE,
  getGeminiSkinMeta,
  readCachedGeminiSkin,
  readCachedMellowConfig,
  sanitizeGeminiSkin,
  sanitizeMellowConfig,
  writeCachedGeminiSkin,
  writeCachedMellowConfig,
  type GeminiSkinId,
  type MellowGradientConfig
} from './themes/geminiSkins'
import { ThemeAtmosphereLayer } from './themes/ThemeAtmosphereLayer'
import { applyThemeDecorToRoot, readCachedThemeDecor, sanitizeThemeDecor, writeCachedThemeDecor, type ThemeDecorIntensity } from './themes/geminiSkins'
import { MellowGradientBackdrop } from './themes/MellowGradientBackdrop'
import { formatBytes } from './utils/formatBytes'
import {
  sortGalleryByTime,
  extractAdaptiveAccent,
  resolveAssetTimeInfo,
  toRawMediaUrl,
  toVideoPlaybackUrl,
  type AdaptiveAccentTokens
} from './utils/colorAndMedia'
import {
  loadHostUiSettings,hostSettingsAvailable,
  safeGetJson,
  safeSetJson,
  saveHostUiSettings,
  flushHostUiSettings
} from './utils/safeStorage'
import {
  MASONRY_CAPTION_HEIGHT,
  MASONRY_GAP,
  arrangeByResolution,
  gridGeometry,
  applyBentoCommit,
  clearBentoPositions,

  readBentoLayouts,
  sizeFromEdit,
  type BentoCommit,
  type BentoLayouts,
  type BentoScope,
  type BentoSize,
  type SlotMap
} from './utils/masonryEngine'
import { AnchoredModal, type AnchorPoint } from './components/canvas/AnchoredModal'
import { CanvasTitleBar, type BreadcrumbSegment } from './components/canvas/CanvasTitleBar'
import {
  bypassHotkey, globalHotkeyBindings, HOTKEY_SETTINGS_KEY, matchesHotkey, readHotkeySettings,
  type GlobalHotkeyStatus, type HotkeySettings
} from './utils/hotkeyRegistry'
import { ASSET_NOTES_STORAGE_KEY, readAssetNote, sanitizeAssetNotes, updateAssetNote } from './utils/assetNotes'
import {
  CATEGORY_ALBUMS_STORAGE_KEY,
  createCategoryAlbum,
  deleteCategoryAlbum,
  addAssetsToCategoryAlbum,
  addAssetsToMusicGroup,
  changeMusicMembership,
  createMusicGroup,
  MUSIC_GROUP_LABELS,
  MUSIC_ROOT_ID,
  type MusicGroupType,
  ensureNamedCategoryAlbumAndAdd,
  MEDIA_CATEGORY_TREE_STORAGE_KEY,
  readCollapsedCategoryIds,
  type CategoryMediaType,
  pruneCategoryAlbumAssets,
  removeAssetsFromCategoryAlbum,
  renameCategoryAlbum,
  sanitizeCategoryAlbums,
  serializeCategoryAlbums,
  VIDEO_GIF_ALBUM_NAME,
  VIDEO_SCREENSHOT_ALBUM_NAME,
  type CategoryAlbum
} from './utils/categoryAlbums'
import {
  CARD_DISPLAY_STORAGE_KEY,
  DEFAULT_CARD_DISPLAY_SETTINGS,
  normalizeCardDisplaySettings,
  type PersistedCardDisplaySettings
} from './utils/cardDisplaySettings'
import {
  DEFAULT_MEDIA_PLAYER_SETTINGS,
  MEDIA_PLAYER_STORAGE_KEY,
  clampMediaVolume,
  cycleAudioPlayMode,
  normalizeMediaPlayerSettings,
  pickNextAudioTrackIndex,
  type AudioPlayMode,
  type PersistedMediaPlayerSettings
} from './utils/mediaPlayerSettings'
import { useMusicDesktop,useIslandTransport,flushMusicDesktopSettings } from './music/MusicDesktop'
import { useAudioLyrics } from './utils/useAudioLyrics'
import { audioCoverUrl, mergeTrackMetadata, requestAudioMetadata, normalizeAudioTrackInfo, parseArtistTitleFromFilename, type AudioMetaEntry } from './utils/audioLibraryAggregation'
import {
  applyAudioMetadataUpdate,
  loadLocalAudioMetaOverrides,
  sanitizeAudioMetadataPatch,
  saveLocalAudioMetaOverride,
  type AudioMetadataPatch
} from './utils/audioMetadataEdit'
import { PHONE_ALBUM_ORDER_STORAGE_KEY, readPhoneAlbumOrder } from './utils/phoneAlbumOrder'
import { phoneMuted, PHONE_ROOT } from './utils/phoneVisibility'
import { ZenControls } from './components/canvas/ZenControls'
import { PhoneAlbumWall, PhoneAlbumMenu } from './components/canvas/PhoneAlbums'
import { PhoneImportDialog } from './components/canvas/PhoneImportDialog'
import { SidebarDrawer, type NavTuple } from './components/canvas/SidebarDrawer'
import {
  FloatingToolbar,
  type GalleryArrangeMode,
  type GalleryViewMode,
  type MediaKindFilter,
  type SortDirection,
  type SortMode
} from './components/canvas/FloatingToolbar'
import { CanvasGallery } from './components/canvas/CanvasGallery'
import { RadialMenu, type RadialHandle } from './components/canvas/RadialMenu'
import { DEFAULT_NOTEBOOK_CATEGORY_ID } from './utils/notebookModel'
import { GalleryScrollOverlay } from './components/canvas/GalleryScrollOverlay'
import { compareRecentViews, mergeRecentViews, RECENT_SORT_DEFAULT, type RecentView } from './utils/recentViews'
import {
  getStartupPhase,
  resolveRestoredViewContext,
  sanitizeSavedViewContext,
  type SavedViewContext,
  type SnapshotState
} from './utils/startupState'
import { releaseMediaElement } from './utils/releaseMediaElement.ts'
import { PhotoWall3D } from './components/canvas/PhotoWall3D'
import { normalizeWallEffects, type WallEffects } from './utils/photoWall/effects.ts'
import { createInspectorGridSource, InspectorDrawer } from './components/canvas/InspectorDrawer'
import { assetToImmediateDetail, matchesDetailRevision } from './utils/inspectorInstant'
import { resolveComfyAnalysis, shareDetailRead } from './utils/assetComfy'
import { createLayoutWriter, layoutKey, viewKey as savedViewKey, restoreView } from './utils/layoutPersistence'
import { EmbeddedViewer } from './components/StandaloneViewerApp'
import { ViewerLightbox } from './components/canvas/ViewerLightbox'
import { MusicCollections } from './components/canvas/MusicCollections'
import { VinylMusicStage } from './components/canvas/VinylMusicStage'
import { NotebookRoute as NotebookWorkspace } from './components/canvas/Bookshelf'
import { hydratePaper } from './utils/bookSound'
import { hydrateInk } from './utils/inkStore'
import { startJournal, flushJournal } from './journal/journalStore'
import { hydrateBooks, openJournal, openShelf } from './utils/bookshelfStore'
import { WidgetRuntime } from './widgets/WidgetRuntime'
import { NotebookAlarmToast } from './components/canvas/NotebookAlarmToast'
import { notebookStore } from './utils/notebookStore'
import {
  AssetContextMenu,
  BatchAssetContextMenu,
  CategoryAlbumContextMenu,
  CustomFilterContextMenu,
  FolderContextMenu,
  GalleryStageContextMenu
} from './components/canvas/ContextMenu'
import { AssetCatalogView, PromptLibraryView } from './components/canvas/SecondaryViews'
import {
  BG_PRESETS,
  CanvasModals,
  FONT_PRESETS,
  type AppModal,
  type BackgroundConfig,
  solidBackground,
  type TypographyConfig
} from './components/canvas/CanvasModals'
import { FrostedTooltipLayer } from './components/canvas/FrostedTooltipLayer'
import {
  FloatingPillMediaPlayer,
  unlockMediaSpectrum,
  type FloatingPillLayout,
  type FloatingPillPlayerState,
  type GlobalAudioController
} from './components/canvas/GlobalAudioDock'

export type Section =
  | 'all'
  | 'image'
  | 'video'
  | 'audio'
  | 'music'
  | 'phone'
  | 'recent'
  | 'favorite'
  | 'private'
  | 'trash'
  | 'comfy'
  | 'prompt'
  | 'workflow'
  | 'lora'
  | 'model'
  | 'notebook'



const EMPTY: Snapshot = {
  assets: [],
  folders: [],
  subfolders: [],
  promptGroups: [],
  prompts: [],
  models: [],
  workflows: [],
  comfyAssetPaths: [],
  recentAssetPaths: [],
  counts: { all: 0, image: 0, video: 0, audio: 0, favorite: 0, trash: 0, untagged: 0 },
  theme: 'light',
  uiPreferences: { leftSidebarWidth: 232, rightInspectorWidth: 320, thumbnailSize: 170 }
}

const VALID_INITIAL_SECTIONS = new Set<Section>([
  'all', 'image', 'video', 'audio', 'music', 'phone', 'recent', 'favorite', 'trash', 'comfy', 'prompt', 'workflow', 'lora', 'model'
])
const VALID_MEDIA_FILTERS = new Set<MediaKindFilter>(['image', 'video', 'audio'])

function hasExplicitInitialView(): boolean {
  const fromWindow = (window as unknown as { __IR_INITIAL_VIEW?: string }).__IR_INITIAL_VIEW
  const fromQuery = new URLSearchParams(window.location.search).get('view')
  const candidate = (fromWindow || fromQuery || '').trim().toLowerCase() as Section
  return Boolean(candidate && VALID_INITIAL_SECTIONS.has(candidate))
}

const BG_STORAGE_KEY = 'ir-studio-bg-v1'
const FOLDERS_STORAGE_KEY = 'ir-studio-folders-v1'
const PRIVACY_STORAGE_KEY = 'ir-studio-privacy-v1'
const CARD_SIZES_STORAGE_KEY = 'ir-studio-card-sizes-v1'
const BENTO_STORAGE_KEY = 'ir-studio-bento-layouts-v2'
const SIDEBAR_STORAGE_KEY = 'ir-studio-sidebar-v1'
const TYPOGRAPHY_STORAGE_KEY = 'ir-studio-typography-v1'
const AUDIO_COVERS_STORAGE_KEY = 'ir-studio-audio-covers-v1'
const MEDIA_DIMS_STORAGE_KEY = 'ir-studio-media-dims-v1'
const MOTION_STORAGE_KEY = 'ir-studio-motion-v1'
const FOCAL_POINTS_STORAGE_KEY = 'ir-studio-focal-points-v1'
const CARD_FIT_MODES_STORAGE_KEY = 'ir-studio-card-fit-modes-v1'

function sanitizeCardFitModes(raw: unknown): Record<string, 'cover' | 'contain'> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, 'cover' | 'contain'> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === 'contain') out[k] = 'contain'
  }
  return out
}
function sanitizeFocalPoints(raw: unknown): Record<string, FocalPoint> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, FocalPoint> = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue
    const x = Number((val as { x?: unknown }).x)
    const y = Number((val as { y?: unknown }).y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    out[key] = {
      x: Math.max(0, Math.min(100, Number(x.toFixed(1)))),
      y: Math.max(0, Math.min(100, Number(y.toFixed(1))))
    }
  }
  return out
}

const DEFAULT_MOTION: MotionConfig = {
  speed: 0.5,
  style: 'spring'
}

const DEFAULT_TYPOGRAPHY: TypographyConfig = {
  preset: 'system',
  systemFont: 'Source Han Sans VF',
  fontSize: 13
}

const DEFAULT_BG_CONFIG: BackgroundConfig = {
  mode: 'default',
  presetId: 'warm-linen',
  blur: 10,
  overlay: 48,
  panelBlur: 18,
  panelOpacity: 78,
  posX: 50,
  posY: 50,
  zoom: 100,
  scrollParallax: true,
  adaptiveAccent: true
}

type PersistedLayout = {
  sidebarOpen: boolean
  inspectorPinned: boolean
  showCaptions: boolean
  viewMode: GalleryViewMode
  sortMode: SortMode
  sortDirection: SortDirection
  recentManual?: boolean
  toolbarPosition?: BarPoint|null
  toolbarCollapsed: boolean
  topBannersCollapsed?: boolean
  customOrder?: string[]
  columnMap?: Record<string, number>
  slotMapsByScope?: Record<string, SlotMap>
  floatingPill?: FloatingPillLayout
  lastView?: SavedViewContext
}

const DEFAULT_LAYOUT: PersistedLayout = {
  sidebarOpen: true,
  inspectorPinned: true,
  showCaptions: false,
  viewMode: 'masonry',
  sortMode: 'date',
  sortDirection: 'desc',
  toolbarCollapsed: false
}

type PersistedFolders = { mutedPaths: string[] }
type PersistedPrivacy = { privateIds: number[] }
type PersistedSidebar = { hiddenSections: string[]; customFilters: CustomSidebarFilter[] }

const WALL_SECTIONS: readonly { key: Section; label: string }[] = [
  { key: 'all', get label() { return ui("全部素材") } },
  { key: 'image', get label() { return ui("图像") } },
  { key: 'video', get label() { return ui("视频") } },
  { key: 'audio', get label() { return ui("音频") } },
  { key: 'recent', get label() { return ui("最近浏览") } },
  { key: 'favorite', get label() { return ui("收藏夹") } },
  { key: 'comfy', get label() { return ui("ComfyUI 工作区") } }
]

const SORT_LABELS: Record<SortMode, string> = {
  get date() { return ui("素材时间") },
  get recent() { return ui("最近浏览时间") },
  get created() { return ui("创建时间") },
  get name() { return ui("名称") },
  get size() { return ui("文件大小") },
  get custom() { return ui("手动排序") }
}

const SECTION_LABELS: Record<Section, string> = {
  get all() { return ui("全部素材") },
  get image() { return ui("图像") },
  get video() { return ui("视频") },
  get audio() { return ui("音频") },
  get music() { return ui("音乐") },
  phone: 'Phone',
  get recent() { return ui("最近浏览") },
  get favorite() { return ui("收藏夹") },
  get private() { return ui("私密相册") },
  get trash() { return ui("回收站") },
  get comfy() { return ui("ComfyUI 工作区") },
  get prompt() { return ui("提示词库") },
  get workflow() { return ui("工作流库") },
  get lora() { return ui("LoRA 模型") },
  get model() { return ui("基础模型") },
  get notebook() { return ui("笔记本") }
}

const LIBRARY_SECTION_KEYS: Section[] = ['all', 'image', 'video', 'audio', 'music', 'phone', 'recent', 'favorite', 'private', 'trash']
const AI_SECTION_KEYS: Section[] = ['comfy', 'prompt', 'workflow', 'lora', 'model']

function getInitialSection(): Section {
  const fromWindow = (window as unknown as { __IR_INITIAL_VIEW?: string }).__IR_INITIAL_VIEW
  const fromQuery = new URLSearchParams(window.location.search).get('view')
  const candidate = (fromWindow || fromQuery || 'all').toLowerCase() as Section
  return VALID_INITIAL_SECTIONS.has(candidate) ? candidate : 'all'
}

function isPathInside(filePath: string, dirPath: string): boolean {
  const nf = normalizePath(filePath)
  const nd = normalizePath(dirPath)
  return nf === nd || nf.startsWith(`${nd}/`)
}

function BannerPopover({ anchor, onDismiss, children }: {
  anchor: HTMLButtonElement | null
  onDismiss: () => void
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })

  useLayoutEffect(() => {
    if (!anchor) return
    const update = () => {
      const rect = anchor.getBoundingClientRect()
      const width = Math.max(1, Math.min(560, window.innerWidth - 16))
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left))
      const below = window.innerHeight - rect.bottom - 14
      const above = rect.top - 14
      const flip = below < 160 && above > below
      setStyle({
        left, width, maxHeight: Math.min(280, Math.max(1, flip ? above : below)),
        ...(flip ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 })
      })
    }
    update()
    const observer = new ResizeObserver(update)
    const toolbar = anchor.closest('.cs-floating-bar')
    if (toolbar) observer.observe(toolbar)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && !target.closest('.cs-toolbar-badge-btn') &&
          !panelRef.current?.contains(target)) onDismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onDismiss])

  return createPortal(
    <div ref={panelRef} className="cs-banner-popover cs-anim-pop" style={style} onClick={e => e.stopPropagation()}>
      {children}
    </div>,
    document.body
  )
}

function normalizeMutedPaths(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((path): path is string => typeof path === 'string' && path.length > 0).map(normalizePath)
    : []
}

function normalizeLayout(raw?: Partial<PersistedLayout> | null): PersistedLayout {
  if (!raw) return DEFAULT_LAYOUT
  const viewMode: GalleryViewMode =
    raw.viewMode === 'list' || raw.viewMode === 'wall3d' || raw.viewMode === 'masonry'
      ? raw.viewMode
      : 'masonry'
  const sortMode: SortMode =
    raw.sortMode === 'date' ||
    raw.sortMode === 'created' ||
    raw.sortMode === 'recent' ||
    raw.sortMode === 'name' ||
    raw.sortMode === 'size' ||
    raw.sortMode === 'custom'
      ? raw.sortMode
      : 'date'
  const sortDirection: SortDirection = raw.sortDirection === 'asc' ? 'asc' : 'desc'
  const pill = raw.floatingPill
  const position = pill?.position
  const lastView = sanitizeSavedViewContext(raw.lastView, VALID_INITIAL_SECTIONS, VALID_MEDIA_FILTERS) ?? undefined
  return {
    ...DEFAULT_LAYOUT,
    ...raw,
    toolbarPosition: readBarPosition(raw.toolbarPosition),
    toolbarCollapsed: typeof raw.toolbarCollapsed === 'boolean' ? raw.toolbarCollapsed : DEFAULT_LAYOUT.toolbarCollapsed,
    floatingPill: {
      ...pill,
      compact: typeof pill?.compact === 'boolean' ? pill.compact : undefined,
      position: position && Number.isFinite(position.x) && Number.isFinite(position.y) ? position : null
    },
    viewMode,
    sortMode,
    sortDirection,
    lastView
  }
}

function normalizeBgConfig(raw?: Partial<BackgroundConfig> | null): BackgroundConfig {
  if (!raw) return DEFAULT_BG_CONFIG
  const zoom = typeof raw.zoom === 'number' && raw.zoom >= 100 && raw.zoom <= 200 ? raw.zoom : 100
  const rawOverlay = typeof raw.overlay === 'number' ? raw.overlay : DEFAULT_BG_CONFIG.overlay
  const overlay = rawOverlay <= 1 ? Math.round(rawOverlay * 100) : Math.min(88, Math.max(0, Math.round(rawOverlay)))
  const rawPanelOpacity = typeof raw.panelOpacity === 'number' ? raw.panelOpacity : DEFAULT_BG_CONFIG.panelOpacity
  const panelOpacity = rawPanelOpacity <= 1 ? Math.round(rawPanelOpacity * 100) : Math.min(94, Math.max(36, Math.round(rawPanelOpacity)))
  return {
    ...DEFAULT_BG_CONFIG,
    ...raw,
    zoom,
    overlay,
    panelOpacity
  }
}

type ConfirmDialogState = {
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  checkboxLabel?: string
  onConfirm: (checked: boolean) => Promise<void> | void
}

type HistoryEntry = {
  section: Section
  folderId?: number
  subfolderPath?: string
  customFilterId?: string
  categoryAlbumId?: string
}

type GalleryArrangeSnapshot = {
  scope: string
  slots: BentoScope | undefined
  manual?:import('./utils/masonryEngine').ManualSlots
  sizes: Record<string, BentoLayouts['sizes'][string] | undefined>
  sort?: { mode: SortMode; direction: SortDirection; recent: boolean }
}

// The desktop has native editor windows. Only the browser entry injects
// in-page editors, so the main WebView never imports the two studio roots.
type BrowserEditors = {
  ImageEditor?: typeof import('./components/canvas/ImageEditor').default
  VideoStudio?: typeof import('./components/canvas/VideoStudio').default
}
export function App({ ImageEditor, VideoStudio }:BrowserEditors = {}) {
  const interfaceLanguage = useUiLocale()

  const initialLayout = useMemo(() => normalizeLayout(restoreView(
    safeGetJson(layoutKey, DEFAULT_LAYOUT), safeGetJson(savedViewKey, {})
  )), [])
  const [writeLayout] = useState(() => createLayoutWriter<PersistedLayout>(
    safeSetJson, layout => saveHostUiSettings({ layout })
  ))
  const explicitInitialView = useMemo(() => hasExplicitInitialView(), [])

  // Core data from real DesktopBridge + SQLite
  const [data, setData] = useState<Snapshot>(EMPTY)
  const indexedAssetsByPath = useMemo(() => {
    const byPath = new Map<string, Asset>()
    for (const asset of data.assets) byPath.set(asset.path, asset)
    return byPath
  }, [data.assets])
  const [geminiSkin, setGeminiSkin] = useState<GeminiSkinId>(() =>
    document.documentElement.dataset.skin ? sanitizeGeminiSkin(document.documentElement.dataset.skin) : readCachedGeminiSkin())
  const [mode, setMode] = useState(() => displayMode(document.documentElement.dataset.mode ?? document.documentElement.dataset.theme))
  const media = useMemo(() => window.matchMedia('(prefers-color-scheme: dark)'), [])
  const [systemDark, setSystemDark] = useState(media.matches)
  const theme = resolveTone(mode, getGeminiSkinMeta(geminiSkin).polarity, systemDark)
  const themeWrite = useRef<Promise<unknown>>(Promise.resolve())
  const skinEdited = useRef(false)
  const surfaceEdited = useRef(false)
  useEffect(() => {
    const sync = () => setSystemDark(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [media])
  const [settingsReady, setSettingsReady] = useState(false)
  const [snapshotState, setSnapshotState] = useState<SnapshotState>('loading')
  const startupPhase = getStartupPhase(settingsReady, snapshotState)
  const startupReported = useRef(false)
  const [initialGalleryMounted, setInitialGalleryMounted] = useState(false)
  const markInitialGalleryMounted = useCallback(() => setInitialGalleryMounted(true), [])
  const [startupViewValidated, setStartupViewValidated] = useState<boolean>(explicitInitialView)
  const [pendingRestoreScrollTop, setPendingRestoreScrollTop] = useState<number | null>(null)
  const handleInitialScrollRestored = useCallback(() => setPendingRestoreScrollTop(null), [])
  const pendingRestoreViewRef = useRef<SavedViewContext | null>(null)
  const lastScrollTopRef = useRef<number>(0)
  const scrollSaveTimerRef = useRef<number | null>(null)
  const [scale, setScale] = useState(170)
  const requestedScale = useRef(scale)
  useLayoutEffect(() => { requestedScale.current = scale }, [scale])
  const [windowFocused, setWindowActive] = useState(true)
  const surfaceAwake = useSurfaceAwake()
  const assistantEnabled = useStudioFeature('assistant')
  const widgetsEnabled = useStudioFeature('widgets')
  useEffect(()=>{ void studioOptions.load() },[])
  const windowActive = windowFocused && surfaceAwake

  // Navigation & history (including subfolders, custom filters & category albums)
  const [section, setSection] = useState<Section>(getInitialSection)
  const [folderId, setFolderId] = useState<number | undefined>()
  const [activeSubfolderPath, setActiveSubfolderPath] = useState<string | undefined>()
  const [activeCustomFilterId, setActiveCustomFilterId] = useState<string | undefined>()
  const [activeCategoryAlbumId, setActiveCategoryAlbumId] = useState<string | undefined>()
  const [history, setHistory] = useState<HistoryEntry[]>(() => [{ section: getInitialSection() }])
  const [historyIdx, setHistoryIdx] = useState(0)
  const [workbenchVisible, setWorkbenchVisible] = useState(!window.chrome?.webview)

  // Filtering, searching & sorting
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [aiOnly, setAiOnly] = useState(false)
  const [mediaFilters, setMediaFilters] = useState<Set<MediaKindFilter>>(() => new Set())
  const [sortMode, setSortMode] = useState<SortMode>(initialLayout.sortMode)
  const [recentSortMode, setRecentSortMode] = useState<SortMode>(initialLayout.recentManual===true?'custom':RECENT_SORT_DEFAULT.mode)
  const [recentSortDirection, setRecentSortDirection] = useState<SortDirection>(RECENT_SORT_DEFAULT.direction)
  const [recentUpdates, setRecentUpdates] = useState<RecentView[]>([])
  const viewerSequence = useRef<Asset[] | null>(null)
  const viewPromotionTimers = useRef(new Set<number>())
  useEffect(() => () => {
    for (const timer of viewPromotionTimers.current) window.clearTimeout(timer)
    viewPromotionTimers.current.clear()
  }, [])
  useEffect(() => {
    if (section === 'recent') return
    setRecentSortMode(mode=>mode==='custom'?mode:RECENT_SORT_DEFAULT.mode)
    setRecentSortDirection(RECENT_SORT_DEFAULT.direction)
  }, [section])
  const [sortDirection, setSortDirection] = useState<SortDirection>(initialLayout.sortDirection)
  const [customOrder, setCustomOrder] = useState<string[]>(() => initialLayout.customOrder ?? [])
  const [floatingPillLayout, setFloatingPillLayout] = useState<FloatingPillLayout>(() => initialLayout.floatingPill ?? {})
  const [arrangeUndo, setArrangeUndo] = useState<GalleryArrangeSnapshot | null>(null)
  const [slotMapsByScope, setSlotMapsByScope] = useState<Record<string, SlotMap>>(() => initialLayout.slotMapsByScope ?? {})

  // Round 1 persisted states: muted folders, private album, per-card sizes, sidebar customization
  const [mutedFolderPaths, setMutedFolderPaths] = useState<Set<string>>(() => {
    const saved = safeGetJson<PersistedFolders>(FOLDERS_STORAGE_KEY, { mutedPaths: [] })
    return new Set(normalizeMutedPaths(saved?.mutedPaths))
  })
  const [privateAssetIds, setPrivateAssetIds] = useState<Set<number>>(() => {
    const saved = safeGetJson<PersistedPrivacy>(PRIVACY_STORAGE_KEY, { privateIds: [] })
    return new Set(saved.privateIds ?? [])
  })
  const [legacyCardSizes, setLegacyCardSizes] = useState<Record<string, CardSizeOverride>>(() =>
    safeGetJson<Record<string, CardSizeOverride>>(CARD_SIZES_STORAGE_KEY, {})
  )
  const [showCaptions, setShowCaptions] = useState(initialLayout.showCaptions)
  const [bento, setBento] = useState(() => readBentoLayouts(safeGetJson<unknown>(BENTO_STORAGE_KEY, null)))
  const bentoEdited = useRef(false)
  const [sizeEdit, setSizeEdit] = useState<{ id: number; patch: CardSizeOverride | null; bentoSize?: BentoSize | null; widthPreset?: 1 | 2 }>()
  const editBento = useCallback((update: (current: BentoLayouts) => BentoLayouts) => {
    bentoEdited.current = true
    setBento(update)
  }, [])
  const cardSizes = useMemo(() => {
    const projected = { ...legacyCardSizes }
    const grid = gridGeometry(scale, scale)
    for (const [id, size] of Object.entries(bento.sizes)) {
      if (!size) delete projected[id]
      else projected[id] = { colSpan: size.colSpan, featured: size.colSpan > 1,
        customHeight: Math.max(1, size.rowSpan * (grid.rowUnit + grid.gap) - grid.gap - (showCaptions ? 48 : 0)) }
    }
    return projected
  }, [legacyCardSizes, bento.sizes, scale, showCaptions])
  const [hiddenSections, setHiddenSections] = useState<Set<string>>(() => {
    const saved = safeGetJson<PersistedSidebar>(SIDEBAR_STORAGE_KEY, { hiddenSections: [], customFilters: [] })
    return new Set(saved.hiddenSections ?? [])
  })
  const [customFilters, setCustomFilters] = useState<CustomSidebarFilter[]>(() => {
    const saved = safeGetJson<PersistedSidebar>(SIDEBAR_STORAGE_KEY, { hiddenSections: [], customFilters: [] })
    return saved.customFilters ?? []
  })
  const [categoryAlbums, setCategoryAlbums] = useState<CategoryAlbum[]>(() =>
    sanitizeCategoryAlbums(safeGetJson(CATEGORY_ALBUMS_STORAGE_KEY, { albums: [] }))
  )
  const [collapsedCategoryIds, setCollapsedCategoryIds] = useState(() =>
    readCollapsedCategoryIds(safeGetJson(MEDIA_CATEGORY_TREE_STORAGE_KEY, { collapsed: [] }))
  )
  const toggleCategoryCollapsed = useCallback((id: string) => {
    setCollapsedCategoryIds(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const [typography, setTypography] = useState<TypographyConfig>(() =>
    safeGetJson<TypographyConfig>(TYPOGRAPHY_STORAGE_KEY, DEFAULT_TYPOGRAPHY)
  )
  const [motionConfig, setMotionConfig] = useState<MotionConfig>(() =>
    safeGetJson<MotionConfig>(MOTION_STORAGE_KEY, DEFAULT_MOTION)
  )
  const [audioCovers, setAudioCovers] = useState<Record<string, string>>(() =>
    safeGetJson<Record<string, string>>(AUDIO_COVERS_STORAGE_KEY, {})
  )
  const [mediaDims, setMediaDims] = useState<Record<string, { w: number; h: number }>>(() =>
    safeGetJson<Record<string, { w: number; h: number }>>(MEDIA_DIMS_STORAGE_KEY, {})
  )
  const [phoneAlbumOrder, setPhoneAlbumOrder] = useState(() =>
    readPhoneAlbumOrder(safeGetJson(PHONE_ALBUM_ORDER_STORAGE_KEY, { ids: [] }))
  )
  const [people,setPeople]=useState<ImageCharacters>({})
  const [characterReady,allowPeople]=useState(false)
  const [annotationState,markAnnotation]=useState<'idle'|'saving'|'error'|'saved'>('idle')
  const annotationDirty=useRef(false)
  const annotationRevision=useRef(0)
  const [assetNotes, setAssetNotes] = useState<Record<string, string>>(() =>
    sanitizeAssetNotes(safeGetJson<Record<string, string>>(ASSET_NOTES_STORAGE_KEY, {}))
  )
  const [cardFitModes, setCardFitModes] = useState<Record<string, 'cover' | 'contain'>>(() =>
    sanitizeCardFitModes(safeGetJson<Record<string, 'cover' | 'contain'>>(CARD_FIT_MODES_STORAGE_KEY, {}))
  )
  const [galleryGridSource] = useState(createInspectorGridSource)
  const [dateFilter, setDateFilter] = useState<{ ym: string; label: string } | null>(null)
  const [focalPoints, setFocalPoints] = useState<Record<string, FocalPoint>>(() =>
    sanitizeFocalPoints(safeGetJson<Record<string, FocalPoint>>(FOCAL_POINTS_STORAGE_KEY, {}))
  )
  const [focalEditAssetId, setFocalEditAssetId] = useState<number | null>(null)
  const viewerTicket = useRef(0)
  const [openTarget, setOpenTarget] = useState(() => viewerTarget(safeGetJson<unknown>('ir-viewer-target', null)))
  const [standaloneViewerOpen, setStandaloneViewerOpen] = useState(false)
  const [standaloneViewerPath, setStandaloneViewerPath] = useState<string | null>(null)
  const [folderPrivateExpanded, setFolderPrivateExpanded] = useState(false)
  const [subfolderBarOpen, setSubfolderBarOpen] = useState(true)

  // Inline video card playback state (mutually exclusive with Global Audio Engine)
  const inlineVideoRef = useRef<HTMLVideoElement>(null)
  const inlineVideoStartRatioRef = useRef<number | null>(null)
  const inlineVideoGuardTimerRef = useRef<number | undefined>(undefined)
  const pendingInlinePlay = useRef<{ video: HTMLVideoElement; resume?: () => void } | null>(null)
  const userPausedVideos = useRef(new Set<number>())
  const [inlineVideoAsset, setInlineVideoAsset] = useState<Asset | null>(null)
  const [videoPlayback] = useState(createVideoPlaybackState)
  const inlineVideoMounts = useRef(new Map<number, HTMLSpanElement>())
  const clearInlineVideoGuard = useCallback(() => {
    if (inlineVideoGuardTimerRef.current !== undefined) {
      window.clearTimeout(inlineVideoGuardTimerRef.current)
      inlineVideoGuardTimerRef.current = undefined
    }
  }, [])
  const pauseInlineVideo = useCallback(() => {
    clearInlineVideoGuard()
    pendingInlinePlay.current = null
    inlineVideoRef.current?.pause()
    videoPlayback.setPlayingAssetId(null)
  }, [clearInlineVideoGuard, videoPlayback])
  const releaseInlineVideo = useCallback(() => {
    clearInlineVideoGuard()
    const video = inlineVideoRef.current
    inlineVideoRef.current = null
    pendingInlinePlay.current = null
    inlineVideoStartRatioRef.current = null
    releaseMediaElement(video)
    video?.remove()
    videoPlayback.setPlayingAssetId(null)
  }, [clearInlineVideoGuard, videoPlayback])
  const bindInlineVideoMount = useCallback((id: number, node: HTMLSpanElement | null) => {
    const video = inlineVideoRef.current
    if (node) {
      inlineVideoMounts.current.set(id, node)
      if (video?.dataset.assetId === String(id)) node.append(video)
      return
    }
    const previous = inlineVideoMounts.current.get(id)
    inlineVideoMounts.current.delete(id)
    if (video && video.parentElement === previous) {
      pauseInlineVideo()
      video.remove()
    }
  }, [pauseInlineVideo])
  const [inlineVideoTime, setInlineVideoTime] = useState(0)
  const [inlineVideoDuration, setInlineVideoDuration] = useState(0)
  const initialMediaPlayer = useMemo<PersistedMediaPlayerSettings>(
    () => normalizeMediaPlayerSettings(safeGetJson(MEDIA_PLAYER_STORAGE_KEY, DEFAULT_MEDIA_PLAYER_SETTINGS)),
    []
  )
  const [inlineVideoVolume, setInlineVideoVolume] = useState(initialMediaPlayer.volume)
  const [inlineVideoMuted, setInlineVideoMuted] = useState(initialMediaPlayer.muted)
  const inlineVideoPlaying = useSyncExternalStore(
    videoPlayback.subscribe,
    () => videoPlayback.getPlayingAssetId() !== null
  )

  // Global Single Audio Engine state (shared across Lightbox, Gallery, Inspector, MediaSession & Windows Taskbar)
  const globalAudioElRef = useRef<HTMLAudioElement>(null)
  const pendingAudioStartRatioRef = useRef<number | null>(null)
  const [audioTrack, setAudioTrack] = useState<Asset | null>(null)
  const {
    lyrics: audioLyrics,
    refresh: refreshAudioLyrics,
    saveCustomLyrics: saveAudioCustomLyrics,
    clearCustomLyrics: clearAudioCustomLyrics
  } = useAudioLyrics(audioTrack?.id)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [audioCurrentTime, setAudioCurrentTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const [audioVolume, setAudioVolume] = useState(initialMediaPlayer.volume)
  const [audioMuted, setAudioMuted] = useState(initialMediaPlayer.muted)
  const [audioPlayMode, setAudioPlayMode] = useState<AudioPlayMode>(initialMediaPlayer.playMode)
  const audioLoop = audioPlayMode === 'single'
  const [customAudioQueue, setCustomAudioQueue] = useState<Asset[] | null>(null)
  const [musicStageOpen, setMusicStageOpen] = useState(false)
  const localAudioMetaOverridesRef = useRef<Record<string, AudioMetaEntry>>(loadLocalAudioMetaOverrides())
  const [audioMetadataMap, setAudioMetadataMap] = useState<Record<string, AudioMetaEntry>>(
    () => ({ ...localAudioMetaOverridesRef.current })
  )
  const audioMetadataRequestedRef = useRef(new Map<number, number>())
  const [hotkeys, setHotkeys] = useState(() => readHotkeySettings(safeGetJson(HOTKEY_SETTINGS_KEY, { bindings: {} })))
  const [globalHotkeyStatus, setGlobalHotkeyStatus] = useState<GlobalHotkeyStatus>({})
  const bindingsForWindows = useMemo(() => globalHotkeyBindings(hotkeys), [hotkeys])
  const windowsBindingKey = JSON.stringify(bindingsForWindows)
  const updateHotkeys = useCallback((next: HotkeySettings) => {
    setHotkeys(next)
    safeSetJson(HOTKEY_SETTINGS_KEY, next)
    saveHostUiSettings({ hotkeysV1: next })
    void invoke('syncViewerHotkeys', next).catch(() => {})
  }, [])
  const [cardDisplay, setCardDisplay] = useState<PersistedCardDisplaySettings>(() =>
    normalizeCardDisplaySettings(safeGetJson(CARD_DISPLAY_STORAGE_KEY, DEFAULT_CARD_DISPLAY_SETTINGS))
  )

  const syncSharedMediaPlayer = useCallback((next: { volume: number; muted: boolean }) => {
    const vol = clampMediaVolume(next.volume)
    const muted = Boolean(next.muted)
    setAudioVolume(vol)
    setInlineVideoVolume(vol)
    setAudioMuted(muted)
    setInlineVideoMuted(muted)
  }, [])

  const setSharedMediaVolume = useCallback((vol: number) => {
    const clamped = clampMediaVolume(vol)
    setAudioMuted(false)
    setInlineVideoMuted(false)
    setAudioVolume(clamped)
    setInlineVideoVolume(clamped)
  }, [])

  const toggleSharedMediaMute = useCallback(() => {
    setAudioMuted(prev => {
      const next = !prev
      setInlineVideoMuted(next)
      return next
    })
  }, [])

  // Gallery view & drawer layout
  const [viewMode, setViewMode] = useState<GalleryViewMode>(initialLayout.viewMode)
  const [sidebarOpen, setSidebarOpen] = useState(initialLayout.sidebarOpen)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const inspectorOpenRef = useRef(false)
  inspectorOpenRef.current = inspectorOpen
  const deferInspectorIpcUntilRef = useRef(0)
  const [inspectorPinned, setInspectorPinned] = useState(initialLayout.inspectorPinned)
  const artLayout = useArtWorkspaceLayout()
  const [toolbarPosition,setToolbarPosition] = useState<BarPoint|undefined>(initialLayout.toolbarPosition??undefined)
  const [toolbarCollapsed, setToolbarCollapsed] = useState(initialLayout.toolbarCollapsed)
  const [topBannersCollapsed, setTopBannersCollapsed] = useState(initialLayout.topBannersCollapsed ?? true)
  const bannerAnchor = useRef<HTMLButtonElement | null>(null)
  const [bannerPopover, setBannerPopover] = useState<'subfolders' | 'private' | null>(null)
  const dismissBannerPopover = useCallback(() => setBannerPopover(null), [])
  const [zenMode, setZenMode] = useState(false)
  const [appMenuOpen, setAppMenuOpen] = useState(false)
  const [rescanning, setRescanning] = useState(false)
  const [orbDropActive, setOrbDropActive] = useState(false)

  // Selection, detail, ComfyUI analysis & viewer
  const [selectedPath, setSelectedPath] = useState<string | undefined>()
  const currentSelection = useRef(selectedPath)
  currentSelection.current = selectedPath
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [selectedDetail, setSelectedDetail] = useState<AssetDetail | undefined>()
  const [selectedColor, setSelectedColor] = useState<string | undefined>()
  const [analysisLoading, setAnalysisLoading] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const [locateRequest, setLocateRequest] = useState<{ assetPath: string; assetId: number; nonce: number } | null>(null)
  const detailCacheRef = useRef<Map<string, AssetDetail>>(new Map())
  const [readOpeningDetail] = useState(() => shareDetailRead(path => invoke<AssetDetail>('getAsset', { path })))
  const [viewer, setViewer] = useState<AssetDetail | undefined>()
  const [promptGroupId, setPromptGroupId] = useState<number | undefined>()

  // Modals, context menus, confirm, rename, delete-file, custom-filter & batch tag
  const [phoneImportOpen, setPhoneImportOpen] = useState(false)
  const [phoneAlbumMenu, setPhoneAlbumMenu] = useState<{ x: number; y: number; album: NonNullable<Snapshot['subfolders']>[number] }>()
  const [confirmCheckbox, setConfirmCheckbox] = useState(false)
  const [modal, setModal] = useState<AppModal>('none')
  const [editingPrompt, setEditingPrompt] = useState<PromptRecord | undefined>()
  const [modalAnchor, setModalAnchor] = useState<AnchorPoint | null>(null)
  const [cutout,setCutout]=useState<Asset>()
  const [viewingLocation,setViewingLocation]=useState(false)
  const [dedupeSeed, setDedupeSeed] = useState<number>()
  const [forge,setForge]=useState<{assets:Asset[],compress:boolean,snapToken?:string}>()
  const [assetMenu, setAssetMenu] = useState<{ x: number; y: number; asset: Asset; result?: boolean } | undefined>()
  const [editorSession, setEditorSession] = useState<{ asset: Asset; handoff?: PrismHandoffDraft; seq: number }>()
  const editorSeqRef = useRef(0)
  const [videoStudioState, setVideoStudioState] = useState<{ open: boolean; asset?: Asset }>({ open: false })
  const [stageMenu, setStageMenu] = useState<{ x: number; y: number } | undefined>()
  const [arrangeGeneration, setArrangeGeneration] = useState(0)
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; node: FolderNode } | undefined>()
  const [customFilterMenu, setCustomFilterMenu] = useState<{ x: number; y: number; filter: CustomSidebarFilter } | undefined>()
  const [categoryAlbumMenu, setCategoryAlbumMenu] = useState<{ x: number; y: number; album: CategoryAlbum } | undefined>()
  const [categoryAlbumModal, setCategoryAlbumModal] = useState<{
    mode: 'create' | 'rename'
    editing?: CategoryAlbum
    addAssetIds?: number[]
    mediaType?: CategoryMediaType
    musicGroup?: MusicGroupType
    parentId?: string
  } | null>(null)
  const [categoryAlbumName, setCategoryAlbumName] = useState('')
  const modalMusicGroup = categoryAlbumModal?.musicGroup ?? categoryAlbumModal?.editing?.musicGroup
  const modalMusicLabel = modalMusicGroup ? ui(MUSIC_GROUP_LABELS[modalMusicGroup]) : undefined
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null)
  const [deleteFileTarget, setDeleteFileTarget] = useState<Asset | null>(null)
  const [deletePermanent, setDeletePermanent] = useState(false)
  const [deleteFileBusy, setDeleteFileBusy] = useState(false)
  const [renameNode, setRenameNode] = useState<FolderNode | null>(null)
  const [renameText, setRenameText] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [customFilterModal, setCustomFilterModal] = useState<{
    mode: 'create' | 'rename'
    group: 'library' | 'ai'
    editing?: CustomSidebarFilter
  } | null>(null)
  const [cfName, setCfName] = useState('')
  const [cfTagQuery, setCfTagQuery] = useState('')
  const [cfKinds, setCfKinds] = useState<Set<MediaKindFilter>>(() => new Set())
  const [cfAiOnly, setCfAiOnly] = useState(false)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchTagText, setBatchTagText] = useState('')
  const [batchTagBusy, setBatchTagBusy] = useState(false)

  // Background customization & unified accent theme (safe under WebView2 about:blank)
  const [bgConfig, setBgConfig] = useState<BackgroundConfig>(() =>
    normalizeBgConfig(safeGetJson(BG_STORAGE_KEY, DEFAULT_BG_CONFIG))
  )
  const [accentTheme, setAccentTheme] = useState<AccentThemeConfig>(() => readCachedAccentTheme())
  const [themeDecor, setThemeDecor] = useState<ThemeDecorIntensity>(() => readCachedThemeDecor())
  const [mellowConfig, setMellowConfig] = useState<MellowGradientConfig>(() => readCachedMellowConfig())
  const [wallControlsExpanded, setWallControlsExpanded] = useState(() =>
    safeGetJson('ir-wall-controls-v1', {expanded:false}).expanded === true)
  const wallControlsEdited = useRef(false)
  const [wallEffects, setWallEffects] = useState(() => normalizeWallEffects(safeGetJson('ir-wall-effects-v1', {})))
  const wallEffectsEdited = useRef(false)
  const [pickerView, setPickerView] = useState<PickerView>(() =>
    normalizePickerView(safeGetJson<{mode?:string}>('ir-picker-view-v1', {}).mode))
  const pickerViewEdited = useRef(false)
  const [addFlowMode, setAddFlowMode] = useState<AddMode>(() => {
    const cached = safeGetJson<{ mode?: string }>('ir-add-flow-v1', {})
    return isAddMode(cached?.mode)?cached.mode:'dialog'
  })
  const [adaptiveAccent, setAdaptiveAccent] = useState<AdaptiveAccentTokens | null>(null)
  const [toast, setToast] = useState<{message: string; undo?: () => void} | null>(null)
  const viewportAssetReader = useRef<((top: number) => Asset | null) | null>(null)

  // Refs
  const searchRef = useRef<HTMLInputElement>(null)
  const orbRef = useRef<HTMLDivElement>(null)
  const galleryScrollRef = useRef<HTMLDivElement>(null)
  const radialRef = useRef<RadialHandle>(null)
  const radialCursor = useRef({ x: -1, y: -1 })
  const canvasStageRef = useRef<HTMLDivElement>(null)
  const bgVideoRef = useRef<HTMLVideoElement>(null)
  const bgImgRef = useRef<HTMLDivElement>(null)
  const lastAnchorRef = useRef<AnchorPoint | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const scaleSaveTimerRef = useRef<number | null>(null)
  const scaleSyncedRef = useRef(false)
  const settingsHydratedRef = useRef(false)
  const layoutBaselineRef = useRef(initialLayout)
  const preWallDrawersRef = useRef<{ sidebar: boolean; inspector: boolean } | null>(null)
  const colorPersistChainRef = useRef<Map<number, Promise<void>>>(new Map())
  const pendingColorRef = useRef<Map<number, string>>(new Map())

  const showToast = useCallback((message: string, undo?: () => void) => {
    setToast({message, undo})
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), undo ? 5200 : 2800)
  }, [])

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    if (scaleSaveTimerRef.current) window.clearTimeout(scaleSaveTimerRef.current)
    if (scrollSaveTimerRef.current) window.clearTimeout(scrollSaveTimerRef.current)
  }, [])

  // Capture trigger button center for AnchoredModal fly-out / fly-back
  useEffect(() => {
    const onPointerDownCapture = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      const trigger = target?.closest('button, [role="button"], .cs-menu-item') as HTMLElement | null
      if (trigger) {
        const r = trigger.getBoundingClientRect()
        lastAnchorRef.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      } else {
        lastAnchorRef.current = { x: e.clientX, y: e.clientY }
      }
    }
    window.addEventListener('pointerdown', onPointerDownCapture, true)
    return () => window.removeEventListener('pointerdown', onPointerDownCapture, true)
  }, [])

  const openModal = useCallback((next: AppModal, prompt?: PromptRecord) => {
    setModalAnchor(lastAnchorRef.current)
    setEditingPrompt(prompt)
    setModal(next)
  }, [])

  useEffect(()=>{
    if(!assistantEnabled)return
    const showAssistantSettings=()=>openModal('settings')
    window.addEventListener('ir-assistant-settings',showAssistantSettings)
    return ()=>window.removeEventListener('ir-assistant-settings',showAssistantSettings)
  },[openModal,assistantEnabled])

  // Hydrate all persisted settings from Host Bridge (getUiSettings)
  useEffect(() => {
    let active = true
    void loadHostUiSettings().then(saved => {
      if (!active) return
      hydrateInk(saved?.bookInkV1)
      hydratePaper(saved?.bookSoundV1)
      hydrateBooks(saved?.bookshelfV1, saved?.bookPositionsV1)
      if (saved?.hotkeysV1) setHotkeys(readHotkeySettings(saved.hotkeysV1))
      if (!skinEdited.current && saved?.accentThemeV1) {
        setAccentTheme(writeCachedAccentTheme(sanitizeAccentTheme(saved.accentThemeV1)))
      }
      if (!skinEdited.current && saved?.geminiSkinV1) {
        const hydratedDecor = writeCachedThemeDecor(sanitizeThemeDecor(saved.geminiSkinV1))
        const hydratedSkin = writeCachedGeminiSkin(sanitizeGeminiSkin(saved.geminiSkinV1), hydratedDecor)
        setThemeDecor(hydratedDecor)
        setGeminiSkin(hydratedSkin)
        applyGeminiSkinToRoot(hydratedSkin)
      }
      if (!surfaceEdited.current && saved?.mellowConfigV1) {
        setMellowConfig(writeCachedMellowConfig(sanitizeMellowConfig(saved.mellowConfigV1)))
      }
      if (!wallControlsEdited.current && saved) {
        const expanded = saved.wallControlsV1?.expanded === true
        setWallControlsExpanded(expanded)
        safeSetJson('ir-wall-controls-v1', {expanded})
      }
      if (!wallEffectsEdited.current && saved) {
        const restored = normalizeWallEffects(saved.wallEffectsV1)
        setWallEffects(restored)
        safeSetJson('ir-wall-effects-v1', restored)
      }
      if (!pickerViewEdited.current && saved) {
        const mode = normalizePickerView(saved.pickerViewV1?.mode)
        setPickerView(mode)
        safeSetJson('ir-picker-view-v1', {mode})
      }
      if (saved?.addFlowV1 && isAddMode(saved.addFlowV1.mode)) {
        setAddFlowMode(saved.addFlowV1.mode)
        safeSetJson('ir-add-flow-v1', { mode: saved.addFlowV1.mode })
      }
      if (saved?.background) {
        setBgConfig(normalizeBgConfig(saved.background as Partial<BackgroundConfig>))
      }
      if (saved?.layout) {
        const hydrated = normalizeLayout(saved.layout as Partial<PersistedLayout>)
        layoutBaselineRef.current = hydrated
        setSidebarOpen(hydrated.sidebarOpen)
        setInspectorPinned(hydrated.inspectorPinned)
        setShowCaptions(hydrated.showCaptions)
        setViewMode(hydrated.viewMode)
        setSortMode(hydrated.sortMode)
        setRecentSortMode(hydrated.recentManual===true?'custom':RECENT_SORT_DEFAULT.mode)
        setSortDirection(hydrated.sortDirection)
        setToolbarPosition(hydrated.toolbarPosition??undefined)
        setToolbarCollapsed(hydrated.toolbarCollapsed)
        if (typeof hydrated.topBannersCollapsed === 'boolean') {
          setTopBannersCollapsed(hydrated.topBannersCollapsed)
        }
        setFloatingPillLayout(hydrated.floatingPill ?? {})
        if (Array.isArray(hydrated.customOrder)) setCustomOrder(hydrated.customOrder)
        if (hydrated.slotMapsByScope && typeof hydrated.slotMapsByScope === 'object') {
          setSlotMapsByScope(hydrated.slotMapsByScope)
        }
        if (!explicitInitialView && hydrated.lastView) {
          const lv = hydrated.lastView
          pendingRestoreViewRef.current = lv
          setSection((lv.section as Section) || 'all')
          setFolderId(lv.folderId)
          setActiveSubfolderPath(lv.subfolderPath)
          setActiveCustomFilterId(lv.customFilterId)
          setActiveCategoryAlbumId(lv.categoryAlbumId)
          setMediaFilters(new Set((lv.mediaFilters ?? []) as MediaKindFilter[]))
          setAiOnly(Boolean(lv.aiOnly))
          setDateFilter(lv.dateFilter ?? null)
          setHistory([{
            section: (lv.section as Section) || 'all',
            folderId: lv.folderId,
            subfolderPath: lv.subfolderPath,
            customFilterId: lv.customFilterId,
            categoryAlbumId: lv.categoryAlbumId
          }])
          setHistoryIdx(0)
          const savedScroll = lv.scrollTop ?? 0
          lastScrollTopRef.current = savedScroll
          if (savedScroll > 0) setPendingRestoreScrollTop(savedScroll)
        } else if (!explicitInitialView) {
          setStartupViewValidated(true)
        }
      } else if (!explicitInitialView) {
        if (initialLayout.lastView) {
          const lv = initialLayout.lastView
          pendingRestoreViewRef.current = lv
          setSection((lv.section as Section) || 'all')
          setFolderId(lv.folderId)
          setActiveSubfolderPath(lv.subfolderPath)
          setActiveCustomFilterId(lv.customFilterId)
          setActiveCategoryAlbumId(lv.categoryAlbumId)
          setMediaFilters(new Set((lv.mediaFilters ?? []) as MediaKindFilter[]))
          setAiOnly(Boolean(lv.aiOnly))
          setDateFilter(lv.dateFilter ?? null)
          setHistory([{
            section: (lv.section as Section) || 'all',
            folderId: lv.folderId,
            subfolderPath: lv.subfolderPath,
            customFilterId: lv.customFilterId,
            categoryAlbumId: lv.categoryAlbumId
          }])
          setHistoryIdx(0)
          const savedScroll = lv.scrollTop ?? 0
          lastScrollTopRef.current = savedScroll
          if (savedScroll > 0) setPendingRestoreScrollTop(savedScroll)
        } else {
          setStartupViewValidated(true)
        }
      }
      if (saved?.folders) {
        const f = saved.folders as Partial<PersistedFolders>
        if (Array.isArray(f.mutedPaths)) {
          setMutedFolderPaths(new Set(normalizeMutedPaths(f.mutedPaths)))
        }
      }
      if (saved?.privacy) {
        const pr = saved.privacy as Partial<PersistedPrivacy>
        if (Array.isArray(pr.privateIds)) {
          setPrivateAssetIds(new Set(pr.privateIds.filter(n => typeof n === 'number')))
        }
      }
      if (saved?.cardSizes && typeof saved.cardSizes === 'object') {
        setLegacyCardSizes(saved.cardSizes as Record<string, CardSizeOverride>)
      }
      if (saved?.bentoLayoutsV2 && !bentoEdited.current) setBento(readBentoLayouts(saved.bentoLayoutsV2))
      if (saved?.sidebar) {
        const sb = saved.sidebar as Partial<PersistedSidebar>
        if (Array.isArray(sb.hiddenSections)) setHiddenSections(new Set(sb.hiddenSections))
        if (Array.isArray(sb.customFilters)) setCustomFilters(sb.customFilters)
      }
      if (saved?.typography && typeof saved.typography === 'object') {
        setTypography({ ...DEFAULT_TYPOGRAPHY, ...(saved.typography as Partial<TypographyConfig>) })
      }
      if (saved?.audioCovers && typeof saved.audioCovers === 'object') {
        setAudioCovers(saved.audioCovers as Record<string, string>)
      }
      if (saved?.mediaDims && typeof saved.mediaDims === 'object') {
        setMediaDims(saved.mediaDims as Record<string, { w: number; h: number }>)
      }
      if (saved?.motion && typeof saved.motion === 'object') {
        setMotionConfig({ ...DEFAULT_MOTION, ...(saved.motion as Partial<MotionConfig>) })
      }
      if (saved?.focalPoints && typeof saved.focalPoints === 'object') {
        setFocalPoints(sanitizeFocalPoints(saved.focalPoints))
      }
      if (saved?.phoneAlbumOrderV1) setPhoneAlbumOrder(readPhoneAlbumOrder(saved.phoneAlbumOrderV1))
      try{
        setPeople(readCharacters(saved?.imageCharactersV1))
        allowPeople(hostSettingsAvailable())
      }catch{showToast(ui('角色索引无法读取，已保留原有记录'))}
      if (saved?.assetNotes && typeof saved.assetNotes === 'object') {
        setAssetNotes(sanitizeAssetNotes(saved.assetNotes))
      }
      if (saved?.cardFitModes && typeof saved.cardFitModes === 'object') {
        setCardFitModes(sanitizeCardFitModes(saved.cardFitModes))
      }
      if (saved?.categoryAlbumsV1 && typeof saved.categoryAlbumsV1 === 'object') {
        setCategoryAlbums(sanitizeCategoryAlbums(saved.categoryAlbumsV1))
      }
      if (saved?.notebookV1 && typeof saved.notebookV1 === 'object') {
        notebookStore.hydrateFromHost(saved.notebookV1)
      }
      if (saved?.mediaCategoryTreeV1) {
        setCollapsedCategoryIds(readCollapsedCategoryIds(saved.mediaCategoryTreeV1))
      }
      if (saved?.mediaPlayer && typeof saved.mediaPlayer === 'object') {
        const hydratedPlayer = normalizeMediaPlayerSettings(saved.mediaPlayer)
        setAudioVolume(hydratedPlayer.volume)
        setInlineVideoVolume(hydratedPlayer.volume)
        setAudioMuted(hydratedPlayer.muted)
        setInlineVideoMuted(hydratedPlayer.muted)
        setAudioPlayMode(hydratedPlayer.playMode)
      }
      if (saved?.viewerPreferences) setOpenTarget(viewerTarget(saved.viewerPreferences.target))
      if (saved?.cardDisplay && typeof saved.cardDisplay === 'object') {
        setCardDisplay(normalizeCardDisplaySettings(saved.cardDisplay))
      }
      settingsHydratedRef.current = true
      setSettingsReady(true)
    })
    return () => { active = false }
  }, [])

  // Only release temporary browser URLs when the media itself changes.
  useEffect(() => {
    const url = bgConfig.customUrl
    return () => { if (url?.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [bgConfig.customUrl])

  // Persist background config
  useEffect(() => {
    const persistable = savedBackground(bgConfig)
    safeSetJson(BG_STORAGE_KEY, persistable)
    if (settingsHydratedRef.current) saveHostUiSettings({ background: persistable })
  }, [bgConfig])

  const currentViewSnapshot = useMemo<SavedViewContext>(() => ({
    section,
    folderId: activeCustomFilterId || activeCategoryAlbumId ? undefined : folderId,
    subfolderPath: activeCustomFilterId || activeCategoryAlbumId ? undefined : activeSubfolderPath,
    customFilterId: activeCategoryAlbumId ? undefined : activeCustomFilterId,
    categoryAlbumId: activeCategoryAlbumId,
    mediaFilters: Array.from(mediaFilters),
    aiOnly,
    dateFilter,
    scrollTop: Math.max(0, Math.round(lastScrollTopRef.current))
  }), [section, folderId, activeSubfolderPath, activeCustomFilterId, activeCategoryAlbumId, mediaFilters, aiOnly, dateFilter])

  const currentViewSnapshotRef = useRef(currentViewSnapshot)
  currentViewSnapshotRef.current = currentViewSnapshot

  const buildLiveLayoutPayload = useCallback((scrollTopOverride?: number): PersistedLayout => {
    const view: SavedViewContext = {
      ...currentViewSnapshotRef.current,
      scrollTop: Math.max(0, Math.round(scrollTopOverride ?? lastScrollTopRef.current))
    }
    const base: PersistedLayout = {
      ...layoutBaselineRef.current,
      sidebarOpen,
      inspectorPinned,
      showCaptions,
      viewMode,
      sortMode,
      sortDirection,
      recentManual:recentSortMode==='custom',
      toolbarPosition:toolbarPosition??null, toolbarCollapsed,
      topBannersCollapsed,
      customOrder,
      slotMapsByScope,
      floatingPill: { ...layoutBaselineRef.current.floatingPill, ...floatingPillLayout },
      lastView: startupViewValidated ? view : layoutBaselineRef.current.lastView
    }
    layoutBaselineRef.current = base
    return base
  }, [sidebarOpen, inspectorPinned, showCaptions, viewMode, sortMode, sortDirection, recentSortMode, toolbarPosition, toolbarCollapsed, topBannersCollapsed, customOrder, slotMapsByScope, floatingPillLayout, startupViewValidated])

  // The builder identity changes only with structural preferences. View changes
  // and trailing scroll saves can therefore persist just the current view.
  const persistCurrentLayoutNow = useCallback((scrollTopOverride?: number) => {
    if (!settingsHydratedRef.current || !startupViewValidated) return
    writeLayout(buildLiveLayoutPayload(scrollTopOverride), buildLiveLayoutPayload, currentViewSnapshotRef.current)
  }, [buildLiveLayoutPayload, startupViewValidated, writeLayout])

  useEffect(() => {
    if (settingsReady) persistCurrentLayoutNow()
  }, [settingsReady, persistCurrentLayoutNow, currentViewSnapshot])

  useEffect(() => {
    const flushBeforeExit = () => {
      void flushPendingSketchPages().catch(()=>{})
      if (!settingsHydratedRef.current || !startupViewValidated) return
      const liveTop = galleryScrollRef.current ? Math.round(galleryScrollRef.current.scrollTop) : lastScrollTopRef.current
      lastScrollTopRef.current = Math.max(0, liveTop)
      persistCurrentLayoutNow(lastScrollTopRef.current)
      void flushHostUiSettings().catch(() => {})
    }
    window.addEventListener('pagehide', flushBeforeExit)
    window.addEventListener('beforeunload', flushBeforeExit)
    return () => {
      window.removeEventListener('pagehide', flushBeforeExit)
      window.removeEventListener('beforeunload', flushBeforeExit)
    }
  }, [startupViewValidated, persistCurrentLayoutNow])

  // Persist motion config & sync CSS motion variables globally
  useEffect(() => {
    safeSetJson(MOTION_STORAGE_KEY, motionConfig)
    const root = document.documentElement
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    const applyMotion = () => {
      const speed = Number.isFinite(motionConfig.speed) ? motionConfig.speed : DEFAULT_MOTION.speed
      if (reduce.matches || speed <= 0) {
        root.style.setProperty('--motion-scale', '0')
        root.dataset.motionOff = 'true'
      } else {
        const styleMultiplier = motionConfig.style === 'snappy' ? 0.55 : 1
        const scaleVal = Number(((1 / speed) * styleMultiplier).toFixed(3))
        root.style.setProperty('--motion-scale', String(scaleVal))
        delete root.dataset.motionOff
      }
      root.dataset.motionStyle = motionConfig.style || DEFAULT_MOTION.style
    }
    applyMotion()
    reduce.addEventListener('change', applyMotion)
    if (settingsHydratedRef.current) saveHostUiSettings({ motion: motionConfig as unknown as Record<string, unknown> })
    return () => reduce.removeEventListener('change', applyMotion)
  }, [motionConfig])

  // Persist muted folders
  useEffect(() => {
    const payload: PersistedFolders = { mutedPaths: Array.from(mutedFolderPaths) }
    safeSetJson(FOLDERS_STORAGE_KEY, payload)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ folders: payload as unknown as Record<string, unknown> })
    void flushHostUiSettings().catch(() => showToast(ui("显示设置保存失败，请重试")))
  }, [mutedFolderPaths, showToast])

  // Persist private album IDs
  useEffect(() => {
    const payload: PersistedPrivacy = { privateIds: Array.from(privateAssetIds) }
    safeSetJson(PRIVACY_STORAGE_KEY, payload)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ privacy: payload as unknown as Record<string, unknown> })
    void flushHostUiSettings().catch(() => showToast(ui("显示设置保存失败，请重试")))
  }, [privateAssetIds])

  useEffect(() => {
    if (!bentoEdited.current) return
    safeSetJson(BENTO_STORAGE_KEY, bento)
    if (settingsHydratedRef.current) saveHostUiSettings({ bentoLayoutsV2: bento })
  }, [bento])

  // Persist sidebar customization (hidden sections + custom filters)
  useEffect(() => {
    const payload: PersistedSidebar = {
      hiddenSections: Array.from(hiddenSections),
      customFilters
    }
    safeSetJson(SIDEBAR_STORAGE_KEY, payload)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ sidebar: payload as unknown as Record<string, unknown> })
  }, [hiddenSections, customFilters])

  // Persist custom category albums (virtual grouping; never moves local files)
  useEffect(() => {
    const payload = serializeCategoryAlbums(categoryAlbums)
    safeSetJson(CATEGORY_ALBUMS_STORAGE_KEY, payload)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ categoryAlbumsV1: payload })
  }, [categoryAlbums])

  useEffect(() => {
    const payload = { collapsed: Array.from(collapsedCategoryIds) }
    safeSetJson(MEDIA_CATEGORY_TREE_STORAGE_KEY, payload)
    if (settingsHydratedRef.current) saveHostUiSettings({ mediaCategoryTreeV1: payload })
  }, [collapsedCategoryIds])

  // Persist global typography & apply to document root
  useEffect(() => {
    safeSetJson(TYPOGRAPHY_STORAGE_KEY, typography)
    const family =
      typography.preset === 'system' && typography.systemFont
        ? `"${resolveBundledFamily(typography.systemFont)}", "Microsoft YaHei UI", sans-serif`
        : FONT_PRESETS[typography.preset === 'system' ? 'default' : typography.preset].family
    document.documentElement.style.setProperty('--font-ui', family)
    window.dispatchEvent(new Event('ir-interface-font'))
    document.documentElement.style.setProperty('--text-base', `${typography.fontSize}px`)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ typography: typography as unknown as Record<string, unknown> })
  }, [typography])

  // Persist custom audio covers
  useEffect(() => {
    safeSetJson(AUDIO_COVERS_STORAGE_KEY, audioCovers)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ audioCovers: audioCovers as unknown as Record<string, unknown> })
  }, [audioCovers])

  // Persist detected real video dimensions
  useEffect(() => {
    safeSetJson(MEDIA_DIMS_STORAGE_KEY, mediaDims)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ mediaDims: mediaDims as unknown as Record<string, unknown> })
  }, [mediaDims])

  // Persist per-asset custom focal points (incremental patch, never alters global default object-position)
  useEffect(() => {
    safeSetJson(FOCAL_POINTS_STORAGE_KEY, focalPoints)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ focalPoints: focalPoints as unknown as Record<string, unknown> })
  }, [focalPoints])

  // Persist per-asset stationery memos (shared 2-way between Inspector & card 3D back face)
  useEffect(() => {
    safeSetJson(ASSET_NOTES_STORAGE_KEY, assetNotes)
    if (!settingsHydratedRef.current) return
    if(!annotationDirty.current)return
    const ticket=++annotationRevision.current
    markAnnotation('saving')
    saveHostUiSettings({assetNotes,...(characterReady?{imageCharactersV1:people}:{})})
    const timer=window.setTimeout(()=>{
      void flushHostUiSettings().then(()=>{
        if(ticket!==annotationRevision.current)return
        if(!hostSettingsAvailable()){markAnnotation('error');return}
        annotationDirty.current=false
        markAnnotation('saved')
      },()=>{if(ticket===annotationRevision.current)markAnnotation('error')})
    },210)
    return ()=>window.clearTimeout(timer)
  }, [assetNotes,people,characterReady])

  // Persist per-card display fit mode ('cover' default, 'contain' full-view override)
  useEffect(() => {
    safeSetJson(CARD_FIT_MODES_STORAGE_KEY, cardFitModes)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ cardFitModes })
  }, [cardFitModes])

  // Persist Floating Pill media player volume, mute & playMode state across sessions
  useEffect(() => {
    const payload: PersistedMediaPlayerSettings = {
      volume: clampMediaVolume(audioVolume),
      muted: Boolean(audioMuted),
      playMode: audioPlayMode
    }
    safeSetJson(MEDIA_PLAYER_STORAGE_KEY, payload)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ mediaPlayer: payload })
  }, [audioVolume, audioMuted, audioPlayMode])

  // Persist low-frequency media card display & badge preferences
  useEffect(() => {
    safeSetJson(CARD_DISPLAY_STORAGE_KEY, cardDisplay)
    if (!settingsHydratedRef.current) return
    saveHostUiSettings({ cardDisplay })
  }, [cardDisplay])

  const handleUpdateAssetNote = useCallback((assetId: number, text: string) => {
    annotationDirty.current=true
    setAssetNotes(prev => updateAssetNote(prev, assetId, text))
  }, [])

  const handleToggleDateFilter = useCallback((ym: string, label: string) => {
    setDateFilter(prev => {
      if (prev?.ym === ym) {
        showToast(ui("已取消时间段筛选"))
        return null
      }
      showToast(ui("已按 {} 筛选画廊素材", label))
      return { ym, label }
    })
  }, [showToast])

  const handleUpdateFocalPoint = useCallback((assetId: number, fp: FocalPoint | null) => {
    const key = String(assetId)
    setFocalPoints(prev => {
      if (!fp) {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      }
      const x = Math.max(0, Math.min(100, Number(fp.x.toFixed(1))))
      const y = Math.max(0, Math.min(100, Number(fp.y.toFixed(1))))
      const cur = prev[key]
      if (cur && cur.x === x && cur.y === y) return prev
      return { ...prev, [key]: { x, y } }
    })
  }, [])

  // Adaptive accent color extraction from custom image background
  useEffect(() => {
    let active = true
    if (
      !bgConfig.adaptiveAccent ||
      bgConfig.mode !== 'custom' ||
      !bgConfig.customUrl ||
      bgConfig.customMediaType === 'video'
    ) {
      setAdaptiveAccent(null)
      return
    }
    void extractAdaptiveAccent(bgConfig.customUrl, theme).then(res => {
      if (active) setAdaptiveAccent(res)
    })
    return () => { active = false }
  }, [bgConfig.adaptiveAccent, bgConfig.mode, bgConfig.customUrl, bgConfig.customMediaType, theme])

  // Zero-recalc GPU-composited background parallax: writes transform directly on the single background DOM node
  useEffect(() => {
    if (!surfaceAwake) return
    const scroller = galleryScrollRef.current
    const stage = canvasStageRef.current
    const zoomFactor = Number((1.08 * (bgConfig.zoom / 100)).toFixed(4))
    const applyTransform = (offsetPx: number) => {
      const value = `translate3d(0, ${offsetPx.toFixed(2)}px, 0) scale(${zoomFactor})`
      if (bgImgRef.current) bgImgRef.current.style.transform = value
      if (bgVideoRef.current) bgVideoRef.current.style.transform = value
    }
    applyTransform(0)
    if (!bgConfig.scrollParallax || !scroller || !stage) return

    let frame = 0
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const render = () => {
      frame = 0
      const range = scroller.scrollHeight - scroller.clientHeight
      const progress = range > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / range)) : 0
      const travel = motion.matches ? 0 : Math.min(range * 0.2, stage.clientHeight * 0.075, 72)
      applyTransform(-progress * Math.max(0, travel))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(render) }
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    scroller.addEventListener('scroll', schedule, { passive: true })
    motion.addEventListener('change', schedule)
    schedule()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('scroll', schedule)
      motion.removeEventListener('change', schedule)
      applyTransform(0)
    }
  }, [surfaceAwake, bgConfig.scrollParallax, bgConfig.zoom, bgConfig.mode, bgConfig.customUrl, section, viewMode])

  // Derive the native resize surround from the same opaque color as the titlebar.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.mode = mode
    root.dataset.skin = geminiSkin
    const title = getComputedStyle(root).getPropertyValue('--surface-titlebar').trim()
    // Mellow's CSS title bar is transparent. WPF and WebView need an opaque backing.
    const background = /^#[0-9a-f]{6}$/i.test(title) ? title : theme === 'light' ? '#F6F2FB' : '#1C1F33'
    void invoke('syncWindowFrame', { theme, background, skin: geminiSkin, mode }).catch(() => {})
  }, [theme, geminiSkin, mode])

  // Track window normal/maximized state for full-bleed 8-way Win32 edge resize (zero 8px frame inset)
  const [canWindowResize, setCanWindowResize] = useState(true)

  useEffect(() => {
    let mounted = true
    void invoke<{ canResize?: boolean; isMaximized?: boolean }>('windowGetState')
      .then(s => { if (mounted && typeof s?.canResize === 'boolean') setCanWindowResize(s.canResize) })
      .catch(() => {})
    const offState = onWindowStateChanged(canResize => {
      if (mounted && typeof canResize === 'boolean') setCanWindowResize(canResize)
    })
    return () => {
      mounted = false
      offState()
    }
  }, [])

  // Edge-to-edge 8px Win32 native resize hit-testing when window is not maximized
  useEffect(() => {
    if (!canWindowResize || !window.chrome?.webview) {
      document.documentElement.style.removeProperty('--window-resize-cursor')
      delete document.documentElement.dataset.windowResize
      return
    }
    const EDGE = 8
    const CORNER = 12
    const detectDirection = (x: number, y: number): { dir: string; cursor: string } | null => {
      const w = window.innerWidth
      const h = window.innerHeight
      if (w <= 0 || h <= 0) return null
      const nearL = x <= EDGE
      const nearR = x >= w - EDGE
      const nearT = y <= EDGE
      const nearB = y >= h - EDGE
      if (!nearL && !nearR && !nearT && !nearB) return null

      const cL = x <= CORNER
      const cR = x >= w - CORNER
      const cT = y <= CORNER
      const cB = y >= h - CORNER
      if (cT && cL) return { dir: 'topLeft', cursor: 'nwse-resize' }
      if (cT && cR) return { dir: 'topRight', cursor: 'nesw-resize' }
      if (cB && cL) return { dir: 'bottomLeft', cursor: 'nesw-resize' }
      if (cB && cR) return { dir: 'bottomRight', cursor: 'nwse-resize' }
      if (nearL) return { dir: 'left', cursor: 'ew-resize' }
      if (nearR) return { dir: 'right', cursor: 'ew-resize' }
      if (nearT) return { dir: 'top', cursor: 'ns-resize' }
      if (nearB) return { dir: 'bottom', cursor: 'ns-resize' }
      return null
    }

    const setResizeCursor = (cursor: string) => {
      const root = document.documentElement
      if (cursor) {
        root.style.setProperty('--window-resize-cursor', cursor)
        root.dataset.windowResize = '1'
      } else {
        root.style.removeProperty('--window-resize-cursor')
        delete root.dataset.windowResize
      }
    }

    let activeCursor = ''
    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return
      const hit = detectDirection(e.clientX, e.clientY)
      const next = hit ? hit.cursor : ''
      if (next !== activeCursor) {
        activeCursor = next
        setResizeCursor(next)
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return
      const hit = detectDirection(e.clientX, e.clientY)
      if (!hit) return
      e.preventDefault()
      e.stopPropagation()
      void beginWindowResize(hit.dir).catch(() => {})
    }

    const onLeave = () => {
      if (activeCursor) {
        activeCursor = ''
        setResizeCursor('')
      }
    }

    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
    window.addEventListener('pointerdown', onPointerDown, { capture: true })
    document.addEventListener('pointerleave', onLeave)
    window.addEventListener('blur', onLeave)
    return () => {
      setResizeCursor('')
      window.removeEventListener('pointermove', onPointerMove, { capture: true })
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
      document.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('blur', onLeave)
    }
  }, [canWindowResize])

  // Sleep the video background when the window loses focus or is minimized.
  useEffect(() => {
    let mounted = true
    const offActivity = onWindowActivityChanged(active => {
      if (mounted) setWindowActive(active)
    })
    const onBlur = () => { if (mounted) setWindowActive(false) }
    const onFocus = () => { if (mounted) setWindowActive(!document.hidden) }
    const onVisibility = () => { if (mounted) setWindowActive(!document.hidden && document.hasFocus()) }

    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      mounted = false
      offActivity()
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Video background GPU auto-sleep when window loses focus/minimizes or standalone/inline viewer is open
  const isVideoBg = bgConfig.mode === 'custom' && bgConfig.customMediaType === 'video' && Boolean(bgConfig.customUrl)
  useEffect(() => {
    const vid = bgVideoRef.current
    if (!vid || !isVideoBg) return
    const shouldSleep = !windowActive || Boolean(viewer) || standaloneViewerOpen
    if (shouldSleep) {
      if (!vid.paused) vid.pause()
    } else {
      if (vid.paused) void vid.play().catch(() => {})
    }
  }, [windowActive, viewer, standaloneViewerOpen, isVideoBg, bgConfig.customUrl])

  const latestImportAssets=useRef<Asset[]>([])
  const applySnapshot = useCallback((snap: Snapshot) => {
    latestImportAssets.current=snap.assets
    setData(snap)
    if (!scaleSyncedRef.current && snap.uiPreferences?.thumbnailSize) {
      scaleSyncedRef.current = true
      setScale(Math.max(150, Math.min(270, snap.uiPreferences.thumbnailSize)))
    }
  }, [])

  const calibratedTimes = useRef(new Map<number, GalleryTimePatch>())
  const [refreshGeneration, setRefreshGeneration] = useState(0)
  const [timeArrangeGeneration, setTimeArrangeGeneration] = useState(0)
  useEffect(() => {
    if (!surfaceAwake) return
    const assets = data.assets.filter(asset => {
      const patch = calibratedTimes.current.get(asset.id)
      return !asset.timeCalibrated && !(patch && sameAssetRevision(asset, patch))
    })
    if (!assets.length) return
    let disposed = false
    let cursor = 0
    let timer = window.setTimeout(calibrate, 250)
    async function calibrate() {
      const batch = assets.slice(cursor, cursor + 256).filter(asset => {
        const patch = calibratedTimes.current.get(asset.id)
        return !(patch && sameAssetRevision(asset, patch))
      })
      try {
        if (batch.length) {
          const updates = await invoke<GalleryTimePatch[]>('calibrateGalleryTimes', { ids: batch.map(asset => asset.id) })
          for (const patch of updates ?? []) calibratedTimes.current.set(patch.id, patch)
        }
      } catch { /* provisional file timestamps stay usable */ }
      cursor += 256
      if (!disposed && cursor < assets.length) timer = window.setTimeout(calibrate, 250)
    }
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [data.assets, surfaceAwake])

  const snapshotRequest = useRef(0)
  const reload = useCallback(async (silent = false, verifyDisk = false) => {
    const request = ++snapshotRequest.current
    try {
      const snap = await invoke<Snapshot>(verifyDisk ? 'refreshSnapshot' : 'getSnapshot')
      if (request !== snapshotRequest.current) return false
      applySnapshot(snap)
      if (!silent) setRefreshGeneration(generation => generation + 1)
      setSnapshotState('ready')
      return true
    } catch (err) {
      if (request !== snapshotRequest.current) return false
      setSnapshotState(state => state === 'ready' ? state : 'error')
      if (!silent) showToast(ui("加载素材库失败：{}", err instanceof Error ? err.message : String(err)))
      return false
    }
  }, [applySnapshot, showToast])

  const refreshAfterPhoneImport = useCallback(() => reload(true), [reload])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => onLibraryIndexChanged(() => { void reload(true) }), [reload])
  useEffect(() => onPrismEvent(action => {
    if (action === 'projectSaved') {
      void reload(true)
      showToast(ui("IR Prism 工程已保存"))
    } else if (action === 'imageExported') {
      void reload(true)
      showToast(ui("IR Prism 已导出新图并同步至图库"))
    }
  }), [reload, showToast])

  // Recheck library membership at confirmation, independently of the picker snapshot.
  useEffect(() => onPrismEvent((action, raw) => {
    if (action !== 'cutLibraryConfirm' && action !== 'creativeLibraryConfirm') return
    const paths=resolveCutPaths(data.assets, privateAssetIds, (raw as {ids?:unknown})?.ids, mutedFolderPaths)
    void invoke('cutLibraryResult',action==='creativeLibraryConfirm'?{creativePaths:paths.filter(p=>/\.(?:png|jpe?g|webp|bmp|avif)$/i.test(p))}:{paths}).catch(err=>showToast(String(err)))
  }), [data.assets,privateAssetIds,mutedFolderPaths,showToast])
  const openInCut = (asset?:Asset) => {
    if (!isDesktopHost()) { setVideoStudioState({open:true,asset}); return }
    void invoke('openCutWindow',{path:asset?.path}).catch(err=>showToast(String(err)))
  }

  const openInPrism = useCallback((asset?: Asset, handoff?: PrismHandoffDraft) => {
    if (isDesktopHost()) {
      void openPrismWindow({ asset: asset ?? null, handoff: handoff ?? null }).catch(err => {
        showToast((err as Error).message || ui("无法打开 IR Prism 窗口"))
      })
      return
    }
    if (!asset) {
      showToast(ui("当前图库没有可编辑的 PNG / JPG / BMP 图片，请先导入图片素材"))
      return
    }
    editorSeqRef.current += 1
    setViewer(undefined)
    setEditorSession({ asset, handoff, seq: editorSeqRef.current })
  }, [showToast])
  useEffect(() => {
    notebookStore.startTicker()
    startJournal()
    const offAlarm = onNotebookAlarmTriggered(payload => {
      notebookStore.handleHostAlarmTriggered(payload)
    })
    return () => {
      offAlarm()
      notebookStore.stopTicker()
    }
  }, [])
  useEffect(() => {
    notebookStore.setWorkspaceVisible(section === 'notebook')
  }, [section])


  const handleScaleChange = useCallback((next: number) => {
    const clamped = Math.max(150, Math.min(270, Math.round(next)))
    if (clamped === requestedScale.current) return
    requestedScale.current = clamped
    setScale(clamped)
    if (scaleSaveTimerRef.current) window.clearTimeout(scaleSaveTimerRef.current)
    scaleSaveTimerRef.current = window.setTimeout(() => {
      void invoke('setUiPreferences', { thumbnailSize: clamped }).catch(() => {})
    }, 260)
  }, [])

  // Only the gallery under the pointer owns thumbnail zoom.
  useEffect(() => {
    if (viewMode !== 'masonry') return
    const onWheel = (e: WheelEvent) => {
      const scroller = galleryScrollRef.current
      if (!scroller || !e.ctrlKey || !e.deltaY || !e.cancelable ||
          e.altKey || e.shiftKey || e.metaKey || shouldYieldGalleryWheel(e, scroller)) return
      e.preventDefault()
      handleScaleChange(requestedScale.current + (e.deltaY < 0 ? 10 : -10))
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [viewMode, handleScaleChange])

  const [tagRevision, refreshGalleryTags] = useState(0)
  const searchMatchedIds = useGallerySearch(deferredSearch, people, data.assets, tagRevision)

  // Fetch AssetDetail & ComfyWorkflowAnalysis when selectedPath changes (with 0ms optimistic first frame + LRU cache)
  const rememberDetail = useCallback((detail: AssetDetail) => {
    const cache = detailCacheRef.current
    cache.delete(detail.path)
    cache.set(detail.path, detail)
    if (cache.size > 128) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }, [])

  const refreshSelectedDetail = useCallback(async (path: string, active?: () => boolean, opening = false) => {
    try {
      // Edits require a fresh host read; opening a viewer may share the
      // gallery's pending read of this same path.
      const detail = await (opening ? readOpeningDetail(path) : invoke<AssetDetail>('getAsset', { path }))
      if (active && !active()) return undefined
      const cached = detailCacheRef.current.get(path)
      const fresh = detail.hasAi && detail.comfyAnalysis === undefined && matchesDetailRevision(detail, cached)
        ? { ...detail, comfyAnalysis: cached.comfyAnalysis } : detail
      rememberDetail(fresh)
      if (currentSelection.current === path) {
        setSelectedDetail(fresh)
        setSelectedColor(fresh.color ?? undefined)
      }
      return fresh
    } catch {
      return undefined
    }
  }, [rememberDetail, readOpeningDetail])

  const selectedAsset = selectedPath ? indexedAssetsByPath.get(selectedPath) : undefined
  useEffect(() => {
    if (!selectedPath) {
      setSelectedDetail(undefined)
      setSelectedColor(undefined)
      setAnalysisLoading(false)
      setAnalysisError('')
      return
    }
    let cancelled = false
    const cached = detailCacheRef.current.get(selectedPath)
    const cachedDetail = !selectedAsset || matchesDetailRevision(selectedAsset, cached) ? cached : undefined
    const initial = selectedAsset ? assetToImmediateDetail(selectedAsset, cachedDetail) : cachedDetail
    setSelectedDetail(initial)
    setSelectedColor(initial?.color ?? undefined)
    setAnalysisLoading(Boolean(initial?.hasAi && initial.comfyAnalysis === undefined))
    setAnalysisError('')

    let fetchTimer = 0
    const active = () => !cancelled && currentSelection.current === selectedPath
    const runFetch = async () => {
      if (!active()) return
      let detail: AssetDetail
      try {
        detail = await readOpeningDetail(selectedPath)
      } catch {
        if (active()) setAnalysisLoading(false)
        return
      }
      if (!active()) return
      rememberDetail(detail)
      const needsLegacyRead = detail.hasAi && detail.comfyAnalysis === undefined
      startTransition(() => {
        setSelectedDetail(detail)
        setSelectedColor(detail.color ?? undefined)
        setAnalysisLoading(needsLegacyRead)
        setAnalysisError('')
      })
      if (!needsLegacyRead) return
      // Only older versions of the bridge require a second call. A newer
      // authoritative result (including null) always supersedes the cache.
      try {
        const analysis = await resolveComfyAnalysis(detail,
          path => invoke<ComfyWorkflowAnalysis>('getComfyAnalysis', { path }))
        if (!active()) return
        const latest = detailCacheRef.current.get(selectedPath)
        if (matchesDetailRevision(detail, latest) && latest.hasAi && latest.comfyAnalysis === undefined) {
          const enriched = { ...latest, comfyAnalysis: analysis ?? null }
          rememberDetail(enriched)
          startTransition(() => setSelectedDetail(prev =>
            prev && matchesDetailRevision(prev, enriched) && prev.hasAi && prev.comfyAnalysis === undefined
              ? { ...prev, comfyAnalysis: enriched.comfyAnalysis } : prev))
        }
      } catch (err) {
        if (!active()) return
        if (cachedDetail?.comfyAnalysis && matchesDetailRevision(detail, cachedDetail)) {
          const restored = { ...detail, comfyAnalysis: cachedDetail.comfyAnalysis }
          rememberDetail(restored)
          setSelectedDetail(prev => prev === detail ? restored : prev)
        }
        setAnalysisError(err instanceof Error ? err.message : String(err))
      } finally {
        if (active()) setAnalysisLoading(false)
      }
    }

    const waitMs = Math.max(0, deferInspectorIpcUntilRef.current - Date.now())
    let cancelFetch: (()=>void)|undefined
    if (waitMs > 0) fetchTimer = window.setTimeout(()=>{cancelFetch=drawerGate.after(runFetch)}, waitMs)
    else void runFetch()

    return () => {
      cancelled = true
      cancelFetch?.()
      if (fetchTimer) window.clearTimeout(fetchTimer)
    }
  }, [selectedPath, selectedAsset?.id, selectedAsset?.modifiedAt, selectedAsset?.sizeBytes, selectedAsset?.hasAi, rememberDetail, readOpeningDetail])

  const effectiveSelectedDetail = useMemo<AssetDetail | undefined>(() => {
    if (!selectedPath) return undefined
    if (selectedDetail && selectedDetail.path === selectedPath) return selectedDetail
    const found = indexedAssetsByPath.get(selectedPath)
    const cached = detailCacheRef.current.get(selectedPath)
    return found ? assetToImmediateDetail(found, cached) : cached
  }, [selectedPath, selectedDetail, indexedAssetsByPath])
  const selectedAnalysis = effectiveSelectedDetail?.comfyAnalysis ?? undefined
  const viewerAnalysis = viewer?.comfyAnalysis === undefined
    ? (viewer?.path === selectedPath ? selectedAnalysis : undefined)
    : viewer.comfyAnalysis ?? undefined

  useEffect(() => {
    if (viewer && selectedDetail && viewer.path === selectedDetail.path) {
      setViewer(selectedDetail)
    }
  }, [viewer, selectedDetail])

  // Close menus on outside click
  useEffect(() => {
    const closeAll = () => {
      setAssetMenu(undefined)
      setStageMenu(undefined)
      setFolderMenu(undefined)
      setPhoneAlbumMenu(undefined)
      setCustomFilterMenu(undefined)
      setCategoryAlbumMenu(undefined)
      setAppMenuOpen(false)
      setBannerPopover(null)
    }
    window.addEventListener('click', closeAll)
    return () => window.removeEventListener('click', closeAll)
  }, [])

  // Theme switch
  const handleSetTheme = useCallback(async (next: DisplayMode) => {
    setMode(next)
    const write = invoke('setTheme', { theme: next })
    themeWrite.current = write
    try { await write }
    catch { showToast(ui("主题保存失败，请检查资料库后重试")) }
  }, [showToast])

  // Navigation with back/forward history
  // Remember only the view interrupted by an excursion to the notebook / sketchbook.
  // Returning to an unrelated section or folder must still start at the top.
  const galleryReturn = useRef<(HistoryEntry & { top: number }) | null>(null)
  const transitionScroll = useCallback((next: HistoryEntry) => {
    const current = currentViewSnapshotRef.current
    const previous = galleryReturn.current
    let top = 0
    if (next.section === 'notebook') {
      if (current.section !== 'notebook') {
        galleryReturn.current = current.section === 'private' || !galleryScrollRef.current ? null
          : { ...current, section: current.section as Section, top: galleryScrollRef.current.scrollTop }
      }
    } else {
      if (current.section === 'notebook' && previous && previous.section === next.section &&
          previous.folderId === next.folderId && previous.subfolderPath === next.subfolderPath &&
          previous.categoryAlbumId === next.categoryAlbumId && previous.customFilterId === next.customFilterId) {
        top = previous.top
      }
      galleryReturn.current = null
    }
    lastScrollTopRef.current = top
    setPendingRestoreScrollTop(top > 0 ? top : null)
  }, [])
  const [smartOpen,setSmartOpen] = useState(false)
  const smartMusic = smartOpen && section === 'music' && !activeCategoryAlbumId && !folderId
  const navigateTo = useCallback((
    nextSection: Section,
    nextFolderId?: number,
    nextSubfolderPath?: string,
    nextCustomFilterId?: string,
    nextCategoryAlbumId?: string
  ) => {
    setSmartOpen(false)
    setSection(nextSection)
    setFolderId(nextFolderId)
    setActiveSubfolderPath(nextSubfolderPath)
    setActiveCustomFilterId(nextCustomFilterId)
    setActiveCategoryAlbumId(nextCategoryAlbumId)
    setFolderPrivateExpanded(false)
    setSelectedPaths(new Set())
    transitionScroll({ section: nextSection, folderId: nextFolderId, subfolderPath: nextSubfolderPath,
      customFilterId: nextCustomFilterId, categoryAlbumId: nextCategoryAlbumId })
    setHistory(prev => {
      const head = prev.slice(0, historyIdx + 1)
      const last = head[head.length - 1]
      if (
        last &&
        last.section === nextSection &&
        last.folderId === nextFolderId &&
        last.subfolderPath === nextSubfolderPath &&
        last.customFilterId === nextCustomFilterId &&
        last.categoryAlbumId === nextCategoryAlbumId
      ) {
        return prev
      }
      const updated = [
        ...head,
        {
          section: nextSection,
          folderId: nextFolderId,
          subfolderPath: nextSubfolderPath,
          customFilterId: nextCustomFilterId,
          categoryAlbumId: nextCategoryAlbumId
        }
      ]
      setHistoryIdx(updated.length - 1)
      return updated
    })
  }, [historyIdx, transitionScroll])

  const goBack = useCallback(() => {
    if (historyIdx <= 0) return
    let nextIdx = historyIdx - 1
    while (nextIdx >= 0 && history[nextIdx].section === 'private') nextIdx--
    if (nextIdx < 0) return
    const entry = history[nextIdx]
    setHistoryIdx(nextIdx)
    setSection(entry.section)
    setFolderId(entry.folderId)
    setActiveSubfolderPath(entry.subfolderPath)
    setActiveCustomFilterId(entry.customFilterId)
    setActiveCategoryAlbumId(entry.categoryAlbumId)
    setFolderPrivateExpanded(false)
    transitionScroll(entry)
  }, [history, historyIdx, transitionScroll])

  const goForward = useCallback(() => {
    if (historyIdx >= history.length - 1) return
    let nextIdx = historyIdx + 1
    while (nextIdx < history.length && history[nextIdx].section === 'private') nextIdx++
    if (nextIdx >= history.length) return
    const entry = history[nextIdx]
    setHistoryIdx(nextIdx)
    setSection(entry.section)
    setFolderId(entry.folderId)
    setActiveSubfolderPath(entry.subfolderPath)
    setActiveCustomFilterId(entry.customFilterId)
    setActiveCategoryAlbumId(entry.categoryAlbumId)
    setFolderPrivateExpanded(false)
    transitionScroll(entry)
  }, [history, historyIdx, transitionScroll])

  // Mouse side buttons (XButton1 = back, XButton2 = forward)
  useEffect(() => {
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault()
        goBack()
      } else if (e.button === 4) {
        e.preventDefault()
        goForward()
      }
    }
    window.addEventListener('mouseup', onMouseUp)
    return () => window.removeEventListener('mouseup', onMouseUp)
  }, [goBack, goForward])

  // Switch gallery view mode
  const handleSetViewMode = useCallback((nextMode: GalleryViewMode) => {
    if (nextMode === viewMode) return
    if (nextMode === 'wall3d') {
      preWallDrawersRef.current = { sidebar: sidebarOpen, inspector: inspectorOpen }
      setSidebarOpen(false)
      setInspectorOpen(false)
    } else if (viewMode === 'wall3d' && preWallDrawersRef.current) {
      setSidebarOpen(preWallDrawersRef.current.sidebar)
      setInspectorOpen(preWallDrawersRef.current.inspector)
      preWallDrawersRef.current = null
    }
    setViewMode(nextMode)
  }, [viewMode, sidebarOpen, inspectorOpen])

  const folderIndex = useMemo(() => indexFolders(data.folders), [data.folders])
  const activeFolderNode = folderId != null ? folderIndex.byId.get(folderId) : undefined
  const linkedFolderIds = useMemo(
    () => folderId == null ? new Set<number>() : folderIndex.linked(folderId),
    [folderIndex, folderId]
  )

  const activeCustomFilter = useMemo(
    () => (activeCustomFilterId ? customFilters.find(f => f.id === activeCustomFilterId) : undefined),
    [customFilters, activeCustomFilterId]
  )

  const activeCategoryAlbum = useMemo(
    () => (activeCategoryAlbumId ? categoryAlbums.find(a => a.id === activeCategoryAlbumId) : undefined),
    [categoryAlbums, activeCategoryAlbumId]
  )

  const musicMemberIds = useMemo(
    () => new Set(categoryAlbums.find(album => album.id === MUSIC_ROOT_ID)?.assetIds),
    [categoryAlbums]
  )

  const activeCategoryAlbumIdSet = useMemo(
    () => (activeCategoryAlbum ? new Set(activeCategoryAlbum.assetIds) : null),
    [activeCategoryAlbum]
  )

  const subfolders = useMemo(() => data.subfolders ?? [], [data.subfolders])
  const phoneAlbums = useMemo(() => subfolders.filter(album => album.remotePath), [subfolders])
  const activePhoneAlbum = section === 'phone' ? phoneAlbums.find(album => album.path === activeSubfolderPath) : undefined
  const isPhoneOverview = section === 'phone' && folderId == null
  useEffect(() => {
    if (!startupViewValidated || snapshotState !== 'ready' || folderId == null) return
    if (!activeFolderNode) {
      setFolderId(undefined)
      setActiveSubfolderPath(undefined)
      setSelectedPath(undefined)
      setSelectedPaths(new Set())
    } else if (activeSubfolderPath && !subfolders.some(folder =>
      folder.workspaceNodeId === folderId && normalizePath(folder.path) === normalizePath(activeSubfolderPath))) {
      setActiveSubfolderPath(undefined)
      if (section === 'phone' && activeSubfolderPath.startsWith('phone:')) setFolderId(undefined)
    }
  }, [startupViewValidated, snapshotState, folderId, activeSubfolderPath, activeFolderNode, subfolders, section])

  // Immediate child subfolders for the top quick-switch capsule bar
  const currentChildSubfolders = useMemo(() => {
    if (folderId == null) return []
    const parentTarget = activeSubfolderPath ? normalizePath(activeSubfolderPath) : null
    return subfolders.filter(s => {
      if (s.workspaceNodeId !== folderId) return false
      const sp = s.parentPath ? normalizePath(s.parentPath) : null
      return sp === parentTarget
    })
  }, [subfolders, folderId, activeSubfolderPath])

  const rootSubfoldersForFolder = useMemo(() => {
    if (folderId == null) return []
    return subfolders.filter(s => s.workspaceNodeId === folderId && !s.parentPath)
  }, [subfolders, folderId])

  const comfyPathSet = useMemo(() => new Set(data.comfyAssetPaths), [data.comfyAssetPaths])
  const effectiveSortMode = section === 'recent' ? recentSortMode : sortMode
  const effectiveSortDirection = section === 'recent' ? recentSortDirection : sortDirection
  const selectSortMode = useCallback((mode: SortMode) => {
    startTransition(() => {
      if (section === 'recent') {
        setRecentSortMode(mode)
        if (mode === 'recent') setRecentSortDirection('desc')
      } else {
        setSortMode(mode)
        if (mode === 'recent') setSortDirection('desc')
      }
    })
  }, [section])
  const selectSortDirection = useCallback((dir: SortDirection) => {
    startTransition(() => {
      if (section === 'recent') setRecentSortDirection(dir)
      else setSortDirection(dir)
    })
  }, [section])
  const recentOrderMap = useMemo(() => {
    const saved = data.recentViews ?? data.recentAssetPaths.map((path, index) => ({ path, lastViewedAt: -index }))
    const views = mergeRecentViews(saved, recentUpdates).filter(view => indexedAssetsByPath.has(view.path))
    return new Map(views.map((view, rank) => [view.path, rank]))
  }, [indexedAssetsByPath, data.recentViews, data.recentAssetPaths, recentUpdates])
  const isRecentAsset = useCallback((path: string) => (recentOrderMap.get(path) ?? Infinity) < 200, [recentOrderMap])
  // Isolate non-recent views from recentUpdates so clicking a card never recomputes 23k visibleAssets or Bento layouts
  const activeRecentOrderMap = useMemo(
    () => (section === 'recent' || effectiveSortMode === 'recent' ? recentOrderMap : null),
    [section, effectiveSortMode, recentOrderMap]
  )
  const activeRecentFilter = section === 'recent' ? isRecentAsset : null

  const loraModels = useMemo(
    () => data.models.filter(m => m.kind.toLowerCase().includes('lora')),
    [data.models]
  )
  const baseModels = useMemo(
    () => data.models.filter(m => !m.kind.toLowerCase().includes('lora')),
    [data.models]
  )

  const phoneFolderIds = useMemo(() => new Set(data.phoneFolderIds), [data.phoneFolderIds])
  const isLibrarySection =
    section === 'phone' ||
    Boolean(activeCustomFilter) ||
    Boolean(activeCategoryAlbum) ||
    section === 'all' ||
    section === 'image' ||
    section === 'video' ||
    section === 'audio' ||
    section === 'music' ||
    section === 'recent' ||
    section === 'favorite' ||
    section === 'private' ||
    section === 'trash' ||
    section === 'comfy'

  const mutedRoots = useMemo(() => [...mutedFolderPaths].filter(path => !path.startsWith('phone:')).map(raw => {
    const root = normalizePath(raw)
    return { raw, root, prefix: root + '/' }
  }), [mutedFolderPaths])

  // Helper: check if an asset is excluded by a muted folder/subfolder in the current view
  const isMutedInView = useCallback((assetPath: string): boolean => {
    if (mutedRoots.length === 0) return false
    const activeDirNorm = activeSubfolderPath
      ? normalizePath(activeSubfolderPath)
      : activeFolderNode?.rootPath
        ? normalizePath(activeFolderNode.rootPath)
        : null

    const path = normalizePath(assetPath)
    for (const { raw: muted, root, prefix } of mutedRoots) {
      if (path !== root && !path.startsWith(prefix)) continue
      // When user explicitly clicked into this muted folder/subfolder itself, allow viewing it!
      if (activeDirNorm && (activeDirNorm === muted || isPathInside(activeDirNorm, muted))) {
        continue
      }
      return true
    }
    return false
  }, [mutedRoots, activeSubfolderPath, activeFolderNode])

  // Private assets belonging to the currently selected folder (for the collapsible banner)
  const folderPrivateAssets = useMemo(() => {
    if (hiddenSections.has('private') || folderId == null || section === 'private' || section === 'trash' || privateAssetIds.size === 0) return []
    const linkedIds = new Set<number>()
    if (activeFolderNode?.linkedFolderId != null) linkedIds.add(activeFolderNode.linkedFolderId)
    return data.assets.filter(a => {
      if (a.hidden || !privateAssetIds.has(a.id)) return false
      if (activePhoneAlbum) return a.phoneAlbumKey === activePhoneAlbum.id
      if (activeSubfolderPath) return isPathInside(a.path, activeSubfolderPath)
      if (linkedIds.size > 0) return linkedIds.has(a.folderId)
      return false
    })
  }, [data.assets, folderId, section, privateAssetIds, hiddenSections, activeFolderNode, activeSubfolderPath, activePhoneAlbum])

  const mediaFilterKey = Array.from(mediaFilters).sort().join(',')
  const layoutResetKey = `${section}-${folderId ?? 'root'}-${activeSubfolderPath ?? ''}-${activeCustomFilterId ?? ''}-${activeCategoryAlbumId ?? ''}-${viewMode}-${aiOnly ? 'ai' : 'all'}-${mediaFilterKey}`
  const pinnedTimes = useMemo(() => new Map<number, GalleryTimePatch>(),
    [layoutResetKey, refreshGeneration, timeArrangeGeneration])
  const browseAssets = useMemo(() => pinGalleryTimes(data.assets, calibratedTimes.current, pinnedTimes),
    [data.assets, pinnedTimes])

  // Filtered and sorted assets
  const visibleAssets = useMemo(() => {
    if (isPhoneOverview) return browseAssets.filter(a => a.phoneAlbumKey && !a.hidden &&
      !privateAssetIds.has(a.id) && !phoneMuted(mutedFolderPaths, a.phoneAlbumKey) && !isMutedInView(a.path))
    const q = deferredSearch.trim().toLowerCase()
    const folderToken = activeFolderNode?.name.toLowerCase()
    const activeKindsFilter =
      mediaFilters.size > 0 && mediaFilters.size < 3 ? mediaFilters : null

    let list = browseAssets.filter(a => {
      if (section === 'phone' && (!a.phoneAlbumKey || (activePhoneAlbum && a.phoneAlbumKey !== activePhoneAlbum.id))) return false
      if (section === 'trash' && !activeCustomFilter) {
        if (!a.hidden) return false
      } else {
        if (a.hidden) return false
      }

      const isPrivate = privateAssetIds.has(a.id)
      if (section === 'private' && !activeCustomFilter) {
        if (!isPrivate) return false
      } else if (section !== 'trash') {
        if (isPrivate) return false
      }

      if (section !== 'trash' && section !== 'private' && phoneMuted(mutedFolderPaths, a.phoneAlbumKey)) return false
      if (activeCategoryAlbumIdSet) {
        if (!activeCategoryAlbumIdSet.has(a.id) || (activeCategoryAlbum?.mediaType && activeCategoryAlbum.mediaType !== a.kind)) return false
      } else if (section === 'music') {
        if (a.kind !== 'audio' || !musicMemberIds.has(a.id)) return false
      } else if (activeCustomFilter) {
        if (activeCustomFilter.aiOnly && !a.hasAi) return false
        if (activeCustomFilter.mediaKinds?.length) {
          if (!activeCustomFilter.mediaKinds.includes(a.kind as MediaKindFilter)) return false
        }
        if (activeCustomFilter.tagQuery) {
          const tq = activeCustomFilter.tagQuery.toLowerCase()
          if (!a.name.toLowerCase().includes(tq) && !a.path.toLowerCase().includes(tq)) return false
        }
        if (isMutedInView(a.path)) return false
      } else if (folderId != null) {
        if (activePhoneAlbum) {
          if (a.phoneAlbumKey !== activePhoneAlbum.id) return false
        } else if (activeSubfolderPath) {
          if (!isPathInside(a.path, activeSubfolderPath)) return false
        } else if (linkedFolderIds.size > 0) {
          if (!linkedFolderIds.has(a.folderId)) return false
        } else if (folderToken !== undefined) {
          const token = folderToken
          if (!a.path.toLowerCase().includes(token) && !a.name.toLowerCase().includes(token)) {
            return false
          }
        }
        if (isMutedInView(a.path)) return false
      } else {
        if (section === 'image' && a.kind !== 'image') return false
        if (section === 'video' && a.kind !== 'video') return false
        if (section === 'audio' && a.kind !== 'audio') return false
        if (section === 'favorite' && !a.favorite) return false
        if (section === 'recent' && !(activeRecentFilter?.(a.path) ?? false)) return false
        if (section === 'comfy' && !comfyPathSet.has(a.path)) return false
        if (section !== 'trash' && section !== 'private' && isMutedInView(a.path)) return false
      }

      if (activeKindsFilter && !activeKindsFilter.has(a.kind as MediaKindFilter)) return false
      if (aiOnly && !a.hasAi) return false
      if (dateFilter) {
        const ti = resolveAssetTimeInfo(a)
        if (!ti || ti.ym !== dateFilter.ym) return false
      }

      if (q) {
        if (searchMatchedIds) {
          if (!searchMatchedIds.has(a.id)) return false
        } else {
          if (!a.name.toLowerCase().includes(q) && !a.path.toLowerCase().includes(q)) return false
        }
      }
      return true
    })

    if (effectiveSortMode === 'custom' && customOrder.length > 0) {
      const rank = new Map<string, number>()
      customOrder.forEach((p, idx) => rank.set(p, idx))
      list.sort((a, b) => {
        const ra = rank.get(a.path) ?? Number.MAX_SAFE_INTEGER
        const rb = rank.get(b.path) ?? Number.MAX_SAFE_INTEGER
        return ra - rb
      })
    } else if (effectiveSortMode === 'date') {
      list = sortGalleryByTime(list, effectiveSortDirection === 'asc')
    } else {
      const dir = effectiveSortDirection === 'asc' ? 1 : -1
      list.sort((a, b) => {
        if (effectiveSortMode === 'recent' && activeRecentOrderMap) return compareRecentViews(activeRecentOrderMap, a.path, b.path, effectiveSortDirection)
        if (effectiveSortMode === 'name') return a.name.localeCompare(b.name, 'zh-CN') * dir
        if (effectiveSortMode === 'size') return (a.sizeBytes - b.sizeBytes) * dir
        if (effectiveSortMode === 'created') return (a.id - b.id) * dir
        return 0
      })
    }

    return list
  }, [
    browseAssets,
    mutedFolderPaths,
    linkedFolderIds,
    activePhoneAlbum,
    isPhoneOverview,
    section,
    folderId,
    activeSubfolderPath,
    activeFolderNode,
    activeCustomFilter,
    activeCategoryAlbumIdSet,
    activeCategoryAlbum?.mediaType,
    musicMemberIds,
    privateAssetIds,
    comfyPathSet,
    activeRecentOrderMap,
    activeRecentFilter,
    mediaFilters,
    aiOnly,
    dateFilter,
    deferredSearch,
    searchMatchedIds,
    effectiveSortMode,
    effectiveSortDirection,
    customOrder,
    isMutedInView
  ])

  // Single-pass O(N) counts & folder counts (replaces 8+ full scans and O(F*N) filtering)
  const { counts, adjustedFolders, categoryAlbumCounts } = useMemo(() => {

    let all = 0
    let image = 0
    let video = 0
    let audio = 0
    let favorite = 0
    let privateCount = 0
    let trash = 0
    let comfy = 0

    const folderBuckets = new Map<number, number>()
    const folderRootByLinkedId = new Map<number, string>()
    for (const f of data.folders) {
      if (f.linkedFolderId != null && f.rootPath) {
        folderRootByLinkedId.set(f.linkedFolderId, normalizePath(f.rootPath))
      }
    }
    const activeKinds = new Map<number, Asset['kind']>()

    for (let i = 0; i < data.assets.length; i++) {
      const a = data.assets[i]
      if (a.hidden) {
        trash++
        continue
      }
      if (privateAssetIds.has(a.id)) {
        privateCount++
        continue
      }
      if (phoneMuted(mutedFolderPaths, a.phoneAlbumKey)) continue
      activeKinds.set(a.id, a.kind)

      // Per-folder count excludes muted subfolders inside that folder, while keeping the folder's own root visible
      let muted = false
      let excludedForFolder = false
      if (mutedRoots.length) {
        const path = normalizePath(a.path)
        const ownRoot = folderRootByLinkedId.get(a.folderId)
        for (const { raw, root, prefix } of mutedRoots) {
          if (path !== root && !path.startsWith(prefix)) continue
          muted = true
          if (ownRoot && ownRoot === raw) continue
          excludedForFolder = true
          break
        }
      }
      if (a.folderId > 0 && !excludedForFolder) {
        folderBuckets.set(a.folderId, (folderBuckets.get(a.folderId) ?? 0) + 1)
      }
      if (muted) continue
      all++
      if (a.kind === 'image') image++
      else if (a.kind === 'video') video++
      else if (a.kind === 'audio') audio++
      if (a.favorite) favorite++
      if (comfyPathSet.has(a.path)) comfy++
    }

    const nextFolders = data.folders.map(f =>
      f.linkedFolderId == null ? f : { ...f, count: folderBuckets.get(f.linkedFolderId) ?? 0 }
    )

    const albumCounts = new Map<string, number>()
    for (const album of categoryAlbums) {
      let c = 0
      for (let i = 0; i < album.assetIds.length; i++) {
        const kind = activeKinds.get(album.assetIds[i])
        if (kind && (!album.mediaType || kind === album.mediaType)) c++
      }
      albumCounts.set(album.id, c)
    }

    return {
      counts: { all, image, video, audio, favorite, privateCount, trash, comfy },
      adjustedFolders: nextFolders.sort((a,b)=>Number(a.name==='拖入素材')-Number(b.name==='拖入素材')),
      categoryAlbumCounts: albumCounts
    }
  }, [data.assets, data.folders, categoryAlbums, privateAssetIds, mutedRoots, mutedFolderPaths, comfyPathSet])

  // Selection changes the recent ranking, never the library and folder totals.
  const recentCount = useMemo(() => {
    let total = 0
    for (const [path, rank] of recentOrderMap) {
      if (rank >= 200) break
      const asset = indexedAssetsByPath.get(path)
      if (!asset || asset.hidden || privateAssetIds.has(asset.id) || phoneMuted(mutedFolderPaths, asset.phoneAlbumKey)) continue
      if (mutedRoots.length) {
        const normalized = normalizePath(path)
        if (mutedRoots.some(({ root, prefix }) => normalized === root || normalized.startsWith(prefix))) continue
      }
      total++
    }
    return total
  }, [recentOrderMap, indexedAssetsByPath, privateAssetIds, mutedRoots, mutedFolderPaths])

  const navItems: readonly NavTuple[] = useMemo(() => [
    ['all', <Layers size={15} />, ui("全部素材"), counts.all],
    ['image', <FileImage size={15} />, ui("图像"), counts.image],
    ['video', <Film size={15} />, ui("视频"), counts.video],
    ['audio', <AudioLines size={15} />, ui("音频"), counts.audio],
    ['music', <Disc3 size={15} />, ui("音乐"), categoryAlbumCounts.get(MUSIC_ROOT_ID) ?? 0],
    ['phone', <Smartphone size={15} />, 'Phone', undefined],
    ['recent', <Clock size={15} />, ui("最近浏览"), recentCount],
    ['favorite', <Heart size={15} />, ui("收藏夹"), counts.favorite],
    ['private', <LockKeyhole size={15} />, ui("私密相册"), undefined],
    ['trash', <Trash2 size={15} />, ui("回收站"), counts.trash]
  ], [counts, categoryAlbumCounts, recentCount, interfaceLanguage])

  const breadcrumbItems = useMemo<BreadcrumbSegment[]>(() => {
    const resetFiltersAndScrollTop = () => {
      if (search) setSearch('')
      if (dateFilter) setDateFilter(null)
      if (galleryScrollRef.current) galleryScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' })
    }

    if (activeCategoryAlbum) {
      return [
        {
          id: 'category-root',
          label: activeCategoryAlbum.musicGroup ? ui("音乐") : activeCategoryAlbum.mediaType ? SECTION_LABELS[activeCategoryAlbum.mediaType] : ui("分类相册"),
          title: ui("返回上级视图"),
          onClick: () => navigateTo(activeCategoryAlbum.musicGroup ? 'music' : activeCategoryAlbum.mediaType ?? 'all')
        },
        {
          id: `category:${activeCategoryAlbum.id}`,
          label: activeCategoryAlbum.name,
          title: activeCategoryAlbum.name,
          onClick: resetFiltersAndScrollTop
        }
      ]
    }
    if (activeCustomFilter) {
      return [{ id: `cf:${activeCustomFilter.id}`, label: activeCustomFilter.name, onClick: resetFiltersAndScrollTop }]
    }
    if (activePhoneAlbum) {
      return [
        {
          id: 'section:phone',
          label: 'Phone',
          title: ui("返回手机相册总览"),
          onClick: () => navigateTo('phone')
        },
        {
          id: `phone:${activePhoneAlbum.id}`,
          label: activePhoneAlbum.name,
          title: activePhoneAlbum.remotePath ?? activePhoneAlbum.name,
          onClick: resetFiltersAndScrollTop
        }
      ]
    }
    if (activeFolderNode) {
      const items: BreadcrumbSegment[] = []
      // Walk folder parentId ancestors (collections / nested folders)
      const folderChain: FolderNode[] = []
      const seenFolders = new Set<number>()
      let cursor: FolderNode | undefined = activeFolderNode
      while (cursor && !seenFolders.has(cursor.id)) {
        seenFolders.add(cursor.id)
        folderChain.unshift(cursor)
        cursor = cursor.parentId != null ? folderIndex.byId.get(cursor.parentId) : undefined
      }
      for (const f of folderChain) {
        const isCurrentFolder = f.id === activeFolderNode.id && !activeSubfolderPath
        items.push({
          id: `folder:${f.id}`,
          label: f.name,
          title: f.rootPath ?? f.name,
          onClick: isCurrentFolder
            ? resetFiltersAndScrollTop
            : () => navigateTo('all', f.id, undefined, undefined)
        })
      }
      // Walk nested subfolder ancestor chain (e.g. 图 / 角色 / QQ)
      if (activeSubfolderPath) {
        const subMap = new Map<string, NonNullable<Snapshot['subfolders']>[number]>()
        for (const s of subfolders) {
          if (s.workspaceNodeId === activeFolderNode.id) subMap.set(normalizePath(s.path), s)
        }
        const subChain: NonNullable<Snapshot['subfolders']>[number][] = []
        const seenSubs = new Set<string>()
        let subKey: string | null = normalizePath(activeSubfolderPath)
        while (subKey && !seenSubs.has(subKey)) {
          seenSubs.add(subKey)
          const node = subMap.get(subKey)
          if (!node) break
          subChain.unshift(node)
          subKey = node.parentPath ? normalizePath(node.parentPath) : null
        }
        for (let i = 0; i < subChain.length; i++) {
          const sub = subChain[i]
          const isCurrent = i === subChain.length - 1
          items.push({
            id: `sub:${sub.id}`,
            label: sub.name,
            title: sub.path,
            onClick: isCurrent
              ? resetFiltersAndScrollTop
              : () => navigateTo('all', activeFolderNode.id, sub.path, undefined)
          })
        }
      }
      return items
    }
    return [{
      id: `section:${section}`,
      label: SECTION_LABELS[section],
      onClick: resetFiltersAndScrollTop
    }]
  }, [interfaceLanguage, activeCategoryAlbum, activeCustomFilter, activePhoneAlbum, activeFolderNode, activeSubfolderPath, folderIndex, subfolders, section, navigateTo, search, dateFilter])

  const breadcrumb = useMemo(
    () => breadcrumbItems.map(item => item.label).join(' / '),
    [breadcrumbItems]
  )

  const updateRecentView = useCallback((path: string, lastViewedAt: number) => {
    setRecentUpdates(views => mergeRecentViews(views, [{ path, lastViewedAt }]))
  }, [])
  const recordAssetView = useCallback((path: string, deferPromotion = false) => {
    void invoke<{ lastViewedAt: number }>('recordView', { path })
      .then(({ lastViewedAt }) => {
        if (!deferPromotion) {
          updateRecentView(path, lastViewedAt)
          return
        }
        // Keep the mouse target stable while a selection click may become a double-click preview.
        const timer = window.setTimeout(() => {
          viewPromotionTimers.current.delete(timer)
          updateRecentView(path, lastViewedAt)
        }, 500)
        viewPromotionTimers.current.add(timer)
      })
      .catch(() => {})
  }, [updateRecentView])

  // Actions via real DesktopBridge
  const confirmPrivate = useCallback((onConfirm: () => void) => {
    setModalAnchor(lastAnchorRef.current)
    setConfirmDialog({ title: ui("进入私密相册"), description: ui("确认要切换至私密相册吗？"), confirmLabel: ui("确定"), onConfirm })
  }, [interfaceLanguage])

  const locateAsset = useCallback((target?:Asset) => {
    if (!target) return
    if (section !== 'private' && privateAssetIds.has(target.id)) {
      confirmPrivate(() => navigateTo('private'))
      return
    }
    const inCurrentGallery =
      isLibrarySection &&
      !isPhoneOverview &&
      viewMode !== 'wall3d' &&
      visibleAssets.some(a => a.path === target.path || a.id === target.id)

    if (!inCurrentGallery) {
      setSearch('')
      setMediaFilters(new Set())
      setAiOnly(false)
      setDateFilter(null)
      if (viewMode === 'wall3d') setViewMode('masonry')
      const targetSection: Section = target.hidden
        ? 'trash'
        : privateAssetIds.has(target.id)
          ? 'private'
          : 'all'
      navigateTo(targetSection)
    }
    setSelectedPath(target.path)
    setSelectedPaths(new Set([target.path]))
    setLocateRequest({ assetPath: target.path, assetId: target.id, nonce: Date.now() + Math.random() })
  }, [isLibrarySection, isPhoneOverview, viewMode, visibleAssets, privateAssetIds, navigateTo, section, confirmPrivate])
  const handleLocateSelectedAsset = useCallback(() => locateAsset(effectiveSelectedDetail ?? undefined), [locateAsset,effectiveSelectedDetail])

  useEffect(()=>{
    const receive=(event:Event)=>{
      const {action,value}=(event as CustomEvent<{action:string;value:string}>).detail
      if(action==='forge'){
        if(forge){showToast(ui("请先完成当前工坊任务，截图已保存在 Snap 保存目录"));return}
        setForge({assets:[],compress:false,snapToken:value})
      }else if(action==='locate'){
        const a=indexedAssetsByPath.get(value)
        if(!a||a.hidden||privateAssetIds.has(a.id)){showToast(ui("原素材不可用或处于隐私区域"));return}
        setSearch('');setMediaFilters(new Set());setAiOnly(false);setDateFilter(null)
        if(viewMode==='wall3d')setViewMode('masonry')
        navigateTo('all');setSelectedPath(a.path);setSelectedPaths(new Set([a.path]))
        setLocateRequest({assetPath:a.path,assetId:a.id,nonce:Date.now()})
      }else{
        if(action==='library')void reload(true)
        showToast(value)
      }
    }
    window.addEventListener('ir-snap-result',receive)
    return ()=>window.removeEventListener('ir-snap-result',receive)
  },[forge,indexedAssetsByPath,privateAssetIds,viewMode,navigateTo,reload,showToast])

  const handleLocateHandled = useCallback((nonce: number) => {
    setLocateRequest(curr => (curr && curr.nonce === nonce ? null : curr))
  }, [])

  const selectAsset = useCallback((asset: Asset, additive = false, inspect = true) => {
    const immediate = assetToImmediateDetail(asset, detailCacheRef.current.get(asset.path))
    setSelectedPath(asset.path)
    setSelectedDetail(immediate)
    setSelectedColor(immediate.color ?? undefined)
    setAnalysisLoading(Boolean(immediate.hasAi && immediate.comfyAnalysis === undefined))
    setAnalysisError('')
    const openingInspector = inspect && !inspectorOpenRef.current
    if (openingInspector) {
      deferInspectorIpcUntilRef.current = Date.now() + 260
      setInspectorOpen(true)
    } else if (inspect) {
      setInspectorOpen(true)
    }
    if (additive) {
      setSelectedPaths(prev => {
        const next = new Set(prev)
        if (next.has(asset.path)) next.delete(asset.path)
        else next.add(asset.path)
        return next
      })
    } else {
      setSelectedPaths(new Set([asset.path]))
    }
    if (openingInspector) {
      window.setTimeout(() => recordAssetView(asset.path, effectiveSortMode === 'recent'), 260)
    } else {
      recordAssetView(asset.path, effectiveSortMode === 'recent')
    }
  }, [recordAssetView, effectiveSortMode])

  // Warm only on an actual selection in standalone mode. Rapid selection
  // changes cancel the outstanding hint; a double click never waits for it.
  const viewerPrepared = useRef(false)
  useEffect(() => {
    if (!surfaceAwake || !workbenchVisible || !selectedPath || openTarget !== 'standalone' || !isDesktopHost() || viewerPrepared.current) return
    const item = indexedAssetsByPath.get(selectedPath)
    if (!item || item.hidden || !['image', 'audio', 'video'].includes(item.kind)) return
    let hint:ReturnType<typeof startupIdle.defer>|undefined
    const cancel=drawerGate.after(()=>{
      hint=startupIdle.defer(() => {
        viewerPrepared.current = true
        void invoke('prepareViewer').catch(() => { viewerPrepared.current = false })
      })
    })
    return () => { cancel();hint?.cancel() }
  }, [surfaceAwake, workbenchVisible, selectedPath, openTarget, indexedAssetsByPath])

  const openAssetInStandaloneWindow = useCallback(async (asset: Asset, originRect?: { left: number; top: number; width: number; height: number }, continuation = false) => {
    setSelectedPath(asset.path)
    if (asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio') {
      try {
        const { lastViewedAt } = await invoke<{ lastViewedAt: number }>('openAssetDefault', { assetId: asset.id })
        updateRecentView(asset.path, lastViewedAt)
      } catch (err) {
        showToast(ui("打开失败：{}", err instanceof Error ? err.message : String(err)))
      }
      return
    }

    if (!continuation) viewerSequence.current = visibleAssets.filter(a => a.kind === 'image' || a.kind === 'video' || a.kind === 'audio')

    // Close in-window lightbox and pause inline media before opening standalone window to prevent double sound
    setViewer(undefined)
    releaseInlineVideo()
    setInlineVideoAsset(null)
    if (asset.kind === 'audio' && globalAudioElRef.current) {
      try { globalAudioElRef.current.pause() } catch { /* ignore */ }
      setAudioPlaying(false)
    }

    const ticket = ++viewerTicket.current
    const detail = assetToImmediateDetail(asset, detailCacheRef.current.get(asset.path))
    detail.previewUrl = toRawMediaUrl(asset.thumbUrl) ?? detail.previewUrl
    recordAssetView(asset.path)
    void refreshSelectedDetail(asset.path, undefined, true)
    if (window.chrome?.webview) {
      const analysis = detail.comfyAnalysis ?? undefined
      const mediaList = viewerSequence.current ?? []
      const idx = mediaList.findIndex(a => a.path === detail.path)
      const dims = mediaDims[String(detail.id)]
      const enrichedAsset = (!detail.width || !detail.height) && dims
        ? { ...detail, width: dims.w, height: dims.h }
        : detail
      const episodeQueue = detail.kind === 'video'
        ? buildVideoEpisodeQueue(mediaList, enrichedAsset).items
        : undefined
      setStandaloneViewerOpen(true)
      setStandaloneViewerPath(detail.path)
      void openMediaViewer({
        asset: enrichedAsset,
        analysis,
        customCoverUrl: audioCovers[String(detail.id)],
        hasPrev: idx > 0,
        hasNext: idx >= 0 && idx < mediaList.length - 1,
        episodeQueue,
        mediaPlayer: { volume: audioVolume, muted: audioMuted },
        theme,
        originRect
      }).catch(() => {
        if (ticket !== viewerTicket.current) return
        setStandaloneViewerOpen(false)
        setViewer(detail)
      })
      return
    }

    setViewer(detail)
  }, [refreshSelectedDetail, showToast, visibleAssets, mediaDims, audioCovers, audioVolume, audioMuted, theme, recordAssetView, updateRecentView, releaseInlineVideo])

  const openAssetViewer = useCallback(async (asset: Asset, originRect?: { left: number; top: number; width: number; height: number }, continuation = false) => {
    setSelectedPath(asset.path)
    if (asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio') {
      try {
        const { lastViewedAt } = await invoke<{ lastViewedAt: number }>('openAssetDefault', { assetId: asset.id })
        updateRecentView(asset.path, lastViewedAt)
      } catch (err) {
        showToast(ui("打开失败：{}", err instanceof Error ? err.message : String(err)))
      }
      return
    }

    // Search, inspector and banner use the same path as gallery cards.
    if ((continuation && standaloneViewerOpen) ||
        (window.chrome?.webview && openTarget === 'standalone' && asset.kind !== 'audio')) {
      await openAssetInStandaloneWindow(asset, originRect, continuation)
      return
    }

    if (!continuation) viewerSequence.current = visibleAssets.filter(a => a.kind === 'image' || a.kind === 'video' || a.kind === 'audio')

    ++viewerTicket.current
    if (standaloneViewerOpen) void closeMediaViewer().catch(() => {})
    // Pause inline gallery video before opening borderless in-window lightbox (0ms instant open)
    releaseInlineVideo()
    setInlineVideoAsset(null)
    if (asset.kind === 'audio' && globalAudioElRef.current) {
      try { globalAudioElRef.current.pause() } catch { /* ignore */ }
      setAudioPlaying(false)
    }

    // Instant 0ms synchronous open using immediate asset metadata, then hydrate full detail in background
    const dims = mediaDims[String(asset.id)]
    const immediate = assetToImmediateDetail(
      (!asset.width || !asset.height) && dims ? { ...asset, width: dims.w, height: dims.h } : asset,
      selectedDetail?.path === asset.path ? selectedDetail : undefined
    )
    setViewer(immediate)

    const detail = await refreshSelectedDetail(asset.path, undefined, true)
    if (!detail) return
    recordAssetView(detail.path)
    setViewer(prev => (prev && prev.path === detail.path ? detail : prev))
  }, [openTarget, standaloneViewerOpen, openAssetInStandaloneWindow, refreshSelectedDetail, showToast, visibleAssets, mediaDims, selectedDetail, recordAssetView, updateRecentView, releaseInlineVideo])

  const openAssetWithSystemDefault = useCallback((asset: Asset) => {
    void invoke<{ lastViewedAt: number }>('openAssetDefault', { assetId: asset.id })
      .then(({ lastViewedAt }) => updateRecentView(asset.path, lastViewedAt)).catch(err =>
      showToast(ui("系统打开失败：{}", err instanceof Error ? err.message : String(err)))
    )
  }, [showToast, updateRecentView])

  const handleCopyAssetImage = useCallback(async (asset: Asset) => {
    if (asset.kind !== 'image') return
    try {
      await copyAssetImage(asset.id)
      showToast(ui("已复制图片"))
    } catch (err) {
      showToast(ui("复制图片失败：{}", err instanceof Error ? err.message : String(err)))
    }
  }, [showToast])

  const toggleFavorite = useCallback(async (asset: Asset) => {
    const nextFavorite = !asset.favorite
    try {
      await invoke('toggleFavorite', { path: asset.path, favorite: nextFavorite })
      await reload(true)
      if (selectedPath === asset.path) await refreshSelectedDetail(asset.path)
      showToast(nextFavorite ? ui("已收藏「{}」", asset.name) : ui("已取消收藏「{}」", asset.name))
    } catch (err) {
      showToast(ui("收藏操作失败：{}", err instanceof Error ? err.message : String(err)))
    }
  }, [reload, selectedPath, refreshSelectedDetail, showToast])

  const togglePrivateAsset = useCallback((asset: Asset) => {
    setPrivateAssetIds(prev => {
      const next = new Set(prev)
      if (next.has(asset.id)) {
        next.delete(asset.id)
        showToast(ui("已将「{}」从私密相册恢复", asset.name))
      } else {
        next.add(asset.id)
        if (selectedPath === asset.path && section !== 'private') {
          setSelectedPath(undefined)
          setInspectorOpen(false)
        }
        showToast(ui("已将「{}」隐藏到私密相册", asset.name))
      }
      return next
    })
  }, [selectedPath, section, showToast])

  const toggleMuteFolderPath = useCallback((path: string) => {
    const key = normalizePath(path)
    if (key.startsWith('phone:')) {
      if (activePhoneAlbum && (key === PHONE_ROOT || key === normalizePath(activePhoneAlbum.path))) navigateTo('phone')
      setMutedFolderPaths(prev => {
        const next = new Set(prev)
        if (!next.delete(key)) next.add(key)
        return next
      })
      return
    }
    setMutedFolderPaths(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
        showToast(ui("已恢复该文件夹在汇总视图中的显示"))
      } else {
        next.add(key)
        showToast(ui("已从父级与全部素材中静默隐藏该文件夹（仍可直接点击进入）"))
      }
      return next
    })
  }, [showToast, activePhoneAlbum, navigateTo])

  const handleUpdateCardSize = useCallback((assetId: number, patch: CardSizeOverride | null) => {
    if (viewMode === 'masonry') {
      setSizeEdit({ id: assetId, patch })
      return
    }
    const id = String(assetId)
    editBento(prev => ({
      ...prev,
      sizes: { ...prev.sizes, [id]: patch ? sizeFromEdit(prev.sizes[id] ?? { colSpan: 1, rowSpan: 3 }, patch,
        gridGeometry(Math.max(scale * 4, galleryScrollRef.current?.parentElement?.clientWidth ?? 0), scale), showCaptions ? 48 : 0) : null }
    }))
  }, [viewMode, editBento, scale, showCaptions])

  const toggleMediaFilter = useCallback((kind: MediaKindFilter) => {
    setMediaFilters(prev => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }, [])

  const syncTrashedPaths = useCallback(async (paths: ReadonlySet<string>) => {
    setSelectedPaths(prev => {
      const next = new Set(prev)
      paths.forEach(path => next.delete(path))
      return next
    })
    if (selectedPath && paths.has(selectedPath)) {
      setSelectedPath(undefined)
      setInspectorOpen(false)
    }
    return reload(true)
  }, [selectedPath, reload])

  const trashOrRestoreAsset = useCallback(async (asset: Asset, restore: boolean) => {
    try {
      await invoke(restore ? 'restoreAsset' : 'trashAsset', { path: asset.path })
      await reload(true)
      if (!restore && selectedPath === asset.path) {
        setSelectedPath(undefined)
        setInspectorOpen(false)
      }
      showToast(restore ? ui("已恢复「{}」", asset.name) : ui("已将「{}」移到回收站", asset.name),
        restore ? undefined : () => { void trashOrRestoreAsset(asset, true) })
    } catch (err) {
      showToast(ui("操作失败：{}", err instanceof Error ? err.message : String(err)))
    }
  }, [reload, selectedPath, showToast])

  const handleConfirmDeleteFile = useCallback(async () => {
    if (!deleteFileTarget) return
    const target = deleteFileTarget
    setDeleteFileBusy(true)
    try {
      if (audioTrack?.id === target.id) {
        releaseMediaElement(globalAudioElRef.current)
        setAudioPlaying(false)
        setAudioTrack(null)
        setAudioCurrentTime(0)
        setAudioDuration(0)
      }
      if (inlineVideoAsset?.id === target.id) {
        releaseInlineVideo()
        setInlineVideoAsset(null)
        setInlineVideoTime(0)
        setInlineVideoDuration(0)
      }
      if (viewer?.id === target.id) setViewer(undefined)
      if (bgConfig.customMediaType === 'video' && bgConfig.customPath &&
          normalizePath(bgConfig.customPath) === normalizePath(target.path)) {
        releaseMediaElement(bgVideoRef.current)
        setBgConfig(prev => changeBackground(prev, { mode: prev.mode === 'custom' ? 'default' : prev.mode, customUrl: undefined }))
      }
      await deleteAssetFile(target.id, deletePermanent)
      setDeleteFileTarget(null)
      if (selectedPath === target.path) {
        setSelectedPath(undefined)
        setInspectorOpen(false)
      }
      setPrivateAssetIds(prev => {
        if (!prev.has(target.id)) return prev
        const next = new Set(prev)
        next.delete(target.id)
        return next
      })
      setCategoryAlbums(prev => pruneCategoryAlbumAssets(prev, new Set([target.id])))
      await reload(true)
      showToast(
        deletePermanent
          ? ui("已永久删除本地文件「{}」", target.name)
          : ui("已将「{}」移入 Windows 系统回收站", target.name)
      )
    } catch (err) {
      showToast(ui("删除本地文件失败：{}", err instanceof Error ? err.message : String(err)))
    } finally {
      setDeleteFileBusy(false)
    }
  }, [audioTrack?.id, bgConfig.customMediaType, bgConfig.customPath, deleteFileTarget, deletePermanent, inlineVideoAsset?.id, releaseInlineVideo, reload, selectedPath, showToast, viewer?.id])

  const setAssetAsBackground = useCallback((asset: { name: string; path?: string; kind?: string; previewUrl?: string; thumbUrl?: string }) => {
    const rawUrl = asset.previewUrl ?? toRawMediaUrl(asset.thumbUrl)
    if (!rawUrl || asset.kind === 'audio') {
      showToast(ui("该素材暂不支持设为全屏背景"))
      return
    }
    const isVideo = asset.kind === 'video' || /\.(mp4|webm|mov)$/i.test(asset.name)
    setBgConfig(prev => changeBackground(prev, {
      mode: 'custom',
      customPath: asset.path,
      customUrl: rawUrl,
      customMediaType: isVideo ? 'video' : 'image',
      customName: asset.name
    }))
    showToast(ui("已将「{}」设为全屏{}背景", asset.name, isVideo ? '动态视频' : ''))
  }, [showToast])

  const copyTextWithToast = useCallback(async (value: string, label: string) => {
    try {
      await invoke('copyText', { text: value })
      showToast(ui("已复制 {}", label))
    } catch {
      try {
        await navigator.clipboard.writeText(value)
        showToast(ui("已复制 {}", label))
      } catch {
        showToast(ui("复制 {} 失败", label))
      }
    }
  }, [showToast])

  const handleSelectColor = useCallback((color: string) => {
    if (!selectedDetail) return
    const assetId = selectedDetail.id
    const nextColor = selectedColor === color ? '' : color
    setSelectedColor(nextColor || undefined)
    setSelectedDetail(prev => (prev && prev.id === assetId ? { ...prev, color: nextColor || null } : prev))
    pendingColorRef.current.set(assetId, nextColor)

    const prevChain = colorPersistChainRef.current.get(assetId) ?? Promise.resolve()
    const nextChain = prevChain.then(async () => {
      const targetColor = pendingColorRef.current.get(assetId)
      if (targetColor === undefined) return
      try {
        await setAssetColor(assetId, targetColor)
      } catch (err) {
        showToast(ui("颜色标记保存失败：{}", err instanceof Error ? err.message : String(err)))
      }
    })
    colorPersistChainRef.current.set(assetId, nextChain)
  }, [selectedDetail, selectedColor, showToast])

  const handleRescan = useCallback(async () => {
    if (rescanning) return
    setRescanning(true)
    try {
      const res = await invoke<RescanResult>('rescanLibrary')
      if (res?.snapshot) applySnapshot(res.snapshot)
      else await reload(true)
      showToast(ui("扫描完成：新增 {}，更新 {}，移除 {}", res.added, res.updated, res.removed))
    } catch (err) {
      showToast(ui("扫描失败：{}", err instanceof Error ? err.message : String(err)))
    } finally {
      setRescanning(false)
    }
  }, [rescanning, applySnapshot, reload, showToast])

  const handleCommitSlotMap = useCallback((scopeKey: string, next: BentoCommit) => {
    editBento(prev => applyBentoCommit(prev, scopeKey, next))
    if ('size' in next) {
      setSizeEdit(undefined)
      return
    }
    if (effectiveSortMode !== 'custom') {
      // Commit the sort mode and slot assignment in the same render.
      if (section==='recent') setRecentSortMode('custom')
      else setSortMode('custom')
      showToast(ui("已自动切换为手动排序并保存位置"))
    }
  }, [editBento, effectiveSortMode, section, showToast])

  // Audio cover customization handlers (context menu / inspector / drag image onto audio / paste)
  const handlePickAudioCover = useCallback(async (asset: { id: number; name: string }) => {
    try {
      const picked = await pickCoverImage()
      if (!picked) return
      setAudioCovers(prev => ({ ...prev, [String(asset.id)]: picked.url }))
      showToast(ui("已更新「{}」的自定义封面", asset.name))
    } catch (err) {
      showToast(ui("选择封面失败：{}", err instanceof Error ? err.message : String(err)))
    }
  }, [showToast])

  const handleSetAudioCoverDataUrl = useCallback((assetId: number, dataUrl: string) => {
    setAudioCovers(prev => ({ ...prev, [String(assetId)]: dataUrl }))
    showToast(ui("已从剪贴板更新音频封面"))
  }, [showToast])

  const handleResetAudioCover = useCallback(async (assetId: number) => {
    if (audioMetadataMap[assetId]?.coverPath) {
      try {
        await invoke('resetAudioCover', { assetId })
        const reset = { ...audioMetadataMap[assetId], coverPath:null, coverUrl:null }
        localAudioMetaOverridesRef.current[assetId] = reset
        setAudioMetadataMap(old => ({ ...old, [assetId]:reset }))
      } catch { showToast(ui("恢复封面失败")); return }
    }
    setAudioCovers(prev => {
      const next = { ...prev }
      delete next[String(assetId)]
      return next
    })
    showToast(ui("已恢复默认音频封面"))
  }, [audioMetadataMap, showToast])

  const handleDropImageOnAudio = useCallback((imageAsset: Asset, audioAsset: Asset) => {
    const url = toRawMediaUrl(imageAsset.thumbUrl) ?? imageAsset.thumbUrl
    if (!url) return
    setAudioCovers(prev => ({ ...prev, [String(audioAsset.id)]: url }))
    showToast(ui("已将「{}」设为「{}」封面", imageAsset.name, audioAsset.name))
  }, [showToast])

  // Global Single Audio Engine implementation
  const visibleAudioAssets = useMemo(
    () => visibleAssets.filter(a => a.kind === 'audio'),
    [visibleAssets]
  )
  const audioPlaylist = useMemo(
    () => (customAudioQueue && customAudioQueue.length > 0 ? customAudioQueue : visibleAudioAssets),
    [customAudioQueue, visibleAudioAssets]
  )
  const musicAssets = useMemo(() => smartMusic ? data.assets.filter(a =>
    a.kind === 'audio' && musicMemberIds.has(a.id) && !a.hidden && !privateAssetIds.has(a.id) && !phoneMuted(mutedFolderPaths, a.phoneAlbumKey)) : [],
    [data.assets,smartMusic,musicMemberIds,privateAssetIds,mutedFolderPaths])
  const coverLibrary = useCallback(() => data.assets.filter(a =>
    a.kind === 'image' && !a.hidden && !privateAssetIds.has(a.id) && !phoneMuted(mutedFolderPaths, a.phoneAlbumKey)), [data.assets,privateAssetIds,mutedFolderPaths])

  // Match the host directory-art cache lifetime. The actual metadata lives in audioMetadataMap.
  const musicRevision = useMemo(() => ({}), [data.assets,musicMemberIds,privateAssetIds,refreshGeneration])
  const musicRead = useRef<{ revision: object; until: number } | null>(null)
  useEffect(() => {
    if (!musicAssets.length) return
    const recent = musicRead.current
    if (recent?.revision === musicRevision && recent.until > performance.now()) return
    let active = true
    async function hydrate() {
      const until = performance.now() + 15000
      for (let start = 0; active && start < musicAssets.length; start += 160) {
        const batch = await getAudioMetadataBatch(musicAssets.slice(start,start+160).map(a=>a.id))
        if (!active || !batch) return
        setAudioMetadataMap(prev => mergeTrackMetadata(prev, batch, localAudioMetaOverridesRef.current))
      }
      if (active) musicRead.current = { revision:musicRevision, until }
    }
    void hydrate().catch(()=>{ if (active) showToast(ui("部分音乐信息未能读取")) })
    return () => { active = false }
  }, [musicAssets,musicRevision,showToast])
  const playbackCovers = useMemo(() => {
    const merged: Record<string,string> = {}
    for (const [id,m] of Object.entries(audioMetadataMap)) if (m.coverUrl) merged[id] = m.coverUrl
    return { ...merged, ...audioCovers }
  }, [audioMetadataMap,audioCovers])
  const requestTrackMetadata = useCallback((ids: number[]) => {
    void requestAudioMetadata(ids, audioMetadataRequestedRef.current, refreshGeneration, getAudioMetadataBatch,
      batch => setAudioMetadataMap(prev => mergeTrackMetadata(prev, batch, localAudioMetaOverridesRef.current)))
  }, [refreshGeneration])

  const showPrivatePreviews = folderPrivateExpanded || bannerPopover === 'private'
  const privatePreviews = useMemo(() => {
    if (!showPrivatePreviews) return []
    return folderPrivateAssets.map(item => ({
      item,
      src: item.kind === 'audio' ? audioCoverUrl(item.thumbUrl, audioMetadataMap[item.id], playbackCovers[item.id]) : item.thumbUrl
    }))
  }, [folderPrivateAssets, showPrivatePreviews, audioMetadataMap, playbackCovers])

  useEffect(() => {
    const targetIds: number[] = []
    if (audioTrack) targetIds.push(audioTrack.id)
    if (effectiveSelectedDetail?.kind === 'audio') targetIds.push(effectiveSelectedDetail.id)
    if (viewer?.kind === 'audio') targetIds.push(viewer.id)
    if (showPrivatePreviews) {
      for (const item of folderPrivateAssets) if (item.kind === 'audio') targetIds.push(item.id)
    }
    requestTrackMetadata(targetIds)
  }, [audioTrack, viewer?.kind, viewer?.id, effectiveSelectedDetail?.id,
    effectiveSelectedDetail?.kind, folderPrivateAssets, showPrivatePreviews, requestTrackMetadata])

  const handleUpdateAudioMetadata = useCallback(async (assetId: number, patch: AudioMetadataPatch) => {
    const clean = sanitizeAudioMetadataPatch(patch)
    const key = String(assetId)
    let effective = applyAudioMetadataUpdate(audioMetadataMap, assetId, clean)[key]
    try {
      if (!await updateAudioMetadata(assetId, clean)) throw new Error(ui("保存失败"))
      // Clear any older browser-only override. A cleared field may now expose an embedded tag.
      saveLocalAudioMetaOverride(assetId, { title: '', artist: '', album: '' })
      if (clean.coverPath !== undefined || !clean.title || !clean.artist || !clean.album) {
        const batch = await getAudioMetadataBatch([assetId]).catch(() => null)
        effective = batch?.[key] ?? effective
      }
      if (clean.coverPath !== undefined) setAudioCovers(prev => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      showToast(ui("已更新歌曲信息"))
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('未知操作：updateAudioMetadata'))) {
        showToast(ui("歌曲信息保存失败，请重试"))
        return false
      }
      saveLocalAudioMetaOverride(assetId, clean)
      showToast(ui("当前宿主仅支持本地保存"))
    }
    // A batch started before this save must not overwrite the latest edit.
    localAudioMetaOverridesRef.current = { ...localAudioMetaOverridesRef.current, [key]: effective }
    setAudioMetadataMap(prev => mergeTrackMetadata(prev, { [key]: effective }, {}))
    if (audioTrack?.id === assetId) {
      const fallback = parseArtistTitleFromFilename(audioTrack.name)
      void refreshAudioLyrics({ title: effective.title || fallback.title, artist: effective.artist || fallback.artist || '' })
    }
    return true
  }, [audioMetadataMap, audioTrack?.id, audioTrack?.name, refreshAudioLyrics, showToast])

  const handleReportMediaDims = useCallback((assetId: number, w: number, h: number) => {
    if (w <= 0 || h <= 0) return
    const key = String(assetId)
    setMediaDims(prev => {
      const existing = prev[key]
      if (existing && existing.w === w && existing.h === h) return prev
      return { ...prev, [key]: { w, h } }
    })
  }, [])

  // Play video inline WITH sound directly inside its Masonry card (mutually exclusive with global audio)
  const playInlineVideo = useCallback((asset: Asset, startRatio?: number) => {
    const source = toVideoPlaybackUrl(asset.thumbUrl)
    if (!source) return
    userPausedVideos.current.delete(asset.id)
    globalAudioElRef.current?.pause()
    let video = inlineVideoRef.current
    if (!video || video.dataset.assetId !== String(asset.id) || video.src !== source) {
      releaseInlineVideo()
      const node = document.createElement('video')
      node.crossOrigin = 'anonymous'
      node.dataset.assetId = String(asset.id)
      node.playsInline = true
      node.preload = 'metadata'
      node.volume = inlineVideoVolume
      node.muted = inlineVideoMuted
      Object.assign(node.style, { position: 'absolute', inset: '0', zIndex: '2', width: '100%', height: '100%',
        objectFit: 'cover', objectPosition: 'var(--ir-video-focal, center)', display: 'block', pointerEvents: 'none' })
      inlineVideoRef.current = node
      const isCurrent = () => inlineVideoRef.current === node
      const abortWithNotice = (message: string) => {
        if (!isCurrent()) return
        releaseInlineVideo()
        setInlineVideoAsset(null)
        setInlineVideoTime(0)
        setInlineVideoDuration(0)
        showToast(message)
      }
      const armLoadGuard = (ms: number, message: string) => {
        clearInlineVideoGuard()
        inlineVideoGuardTimerRef.current = window.setTimeout(() => {
          inlineVideoGuardTimerRef.current = undefined
          if (!isCurrent()) return
          if (node.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !Number.isFinite(node.duration) || node.duration <= 0) {
            abortWithNotice(message)
          }
        }, ms)
      }
      node.onloadedmetadata = () => {
        if (!isCurrent()) return
        clearInlineVideoGuard()
        if (node.videoWidth && node.videoHeight && (!asset.width || !asset.height))
          handleReportMediaDims(asset.id, node.videoWidth, node.videoHeight)
        const duration = Number.isFinite(node.duration) ? node.duration : 0
        setInlineVideoDuration(duration)
        if (inlineVideoStartRatioRef.current !== null && duration > 0) {
          node.currentTime = inlineVideoStartRatioRef.current * duration
          inlineVideoStartRatioRef.current = null
        }
      }
      node.ontimeupdate = () => {
        if (!isCurrent()) return
        clearInlineVideoGuard()
        setInlineVideoTime(node.currentTime)
      }
      node.onplaying = () => { if (isCurrent()) clearInlineVideoGuard() }
      node.oncanplay = () => {
        if (isCurrent()) clearInlineVideoGuard()
        const intent = pendingInlinePlay.current
        if (intent?.video === node) intent.resume?.()
      }
      node.onstalled = () => {
        if (!isCurrent() || node.paused) return
        if (node.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
          armLoadGuard(8500, ui("视频缓冲停滞或编码暂不支持，已安全停止，可双击或用系统播放器打开"))
        }
      }
      node.onpause = () => {
        if (isCurrent() && node.paused && pendingInlinePlay.current?.video !== node) videoPlayback.setPlayingAssetId(null)
      }
      node.onended = () => {
        if (isCurrent()) {
          clearInlineVideoGuard()
          pendingInlinePlay.current = null
          videoPlayback.setPlayingAssetId(null)
        }
      }
      node.onerror = () => {
        abortWithNotice(ui("视频加载失败或编码暂不支持，可双击或用系统播放器打开"))
      }
      node.src = source
      inlineVideoMounts.current.get(asset.id)?.append(node)
      video = node
      setInlineVideoAsset(asset)
      setInlineVideoTime(0)
      setInlineVideoDuration(0)
      armLoadGuard(12000, ui("视频解码超时或暂不支持内置播放，已释放资源，可双击或用系统播放器打开"))
    }
    if (typeof startRatio === 'number') {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = startRatio * video.duration
        setInlineVideoTime(video.currentTime)
      } else {
        inlineVideoStartRatioRef.current = startRatio
      }
    }
    const intent: NonNullable<typeof pendingInlinePlay.current> = { video }
    pendingInlinePlay.current = intent
    videoPlayback.setPlayingAssetId(asset.id)
    const tryPlay = (retryWhenReady: boolean) => {
      intent.resume = undefined
      const loading = intent.video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
      // The first attempt stays in the trusted click. A cold rejection may retry once when data arrives.
      void intent.video.play().then(() => {
        if (pendingInlinePlay.current === intent) pendingInlinePlay.current = null
      }).catch((error: unknown) => {
        if (pendingInlinePlay.current !== intent) return
        if (retryWhenReady && loading && !intent.video.error &&
            error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)) {
          if (intent.video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) tryPlay(false)
          else intent.resume = () => tryPlay(false)
          return
        }
        pendingInlinePlay.current = null
        videoPlayback.setPlayingAssetId(null)
        if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
          releaseInlineVideo()
          setInlineVideoAsset(null)
          setInlineVideoTime(0)
          setInlineVideoDuration(0)
        }
        showToast(error instanceof DOMException && error.name === 'NotAllowedError'
          ? ui("浏览器阻止了播放，请再次点击播放")
          : ui("视频播放失败，请检查文件或编码格式"))
      })
    }
    tryPlay(true)
    unlockMediaSpectrum()
  }, [clearInlineVideoGuard, handleReportMediaDims, inlineVideoMuted, inlineVideoVolume, releaseInlineVideo, showToast, videoPlayback])

  const toggleGalleryVideo = useCallback((asset: Asset) => {
    const video = inlineVideoRef.current
    if (video?.dataset.assetId === String(asset.id) &&
        (!video.paused || pendingInlinePlay.current?.video === video)) {
      userPausedVideos.current.add(asset.id)
      inlineVideoStartRatioRef.current = null
      pauseInlineVideo()
    } else {
      playInlineVideo(asset)
    }
  }, [pauseInlineVideo, playInlineVideo])

  // Sync inline video volume / mute
  useEffect(() => {
    const v = inlineVideoRef.current
    if (!v) return
    v.volume = inlineVideoVolume
    v.muted = inlineVideoMuted
  }, [inlineVideoVolume, inlineVideoMuted, inlineVideoAsset?.path])

  const stepInlineVideo = useCallback((delta: -1 | 1) => {
    const vids = visibleAssets.filter(a => a.kind === 'video')
    if (!vids.length) return
    const idx = inlineVideoAsset ? vids.findIndex(v => v.path === inlineVideoAsset.path) : -1
    const nextIdx = idx < 0 ? 0 : (idx + delta + vids.length) % vids.length
    playInlineVideo(vids[nextIdx])
  }, [visibleAssets, inlineVideoAsset, playInlineVideo])

  // Handle events from standalone MediaViewerWindow (navigate / setBackground / setAudioCover / filterLora / closed)
  const openAssetViewerRef = useRef(openAssetViewer)
  openAssetViewerRef.current = openAssetViewer
  const standaloneViewerPathRef = useRef(standaloneViewerPath)
  standaloneViewerPathRef.current = standaloneViewerPath

  const handleExportedVideoAsset = useCallback((kind: 'screenshot' | 'gif', assetId: number) => {
    if (!Number.isSafeInteger(assetId) || assetId <= 0) return
    const albumName = kind === 'screenshot' ? VIDEO_SCREENSHOT_ALBUM_NAME : VIDEO_GIF_ALBUM_NAME
    setCategoryAlbums(prev => ensureNamedCategoryAlbumAndAdd(prev, albumName, assetId))
    void reload(true)
  }, [reload])

  useEffect(() => {
    const offClosed = onViewerClosed(() => {
      setStandaloneViewerOpen(false)
      setStandaloneViewerPath(null)
    })
    const offEvent = onViewerEvent((action, rawArgs) => {
      const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>
      if (action === 'navigate') {
        const delta = typeof args.delta === 'number' ? args.delta : 1
        const mediaList = viewerSequence.current ?? []
        const curPath = standaloneViewerPathRef.current
        const idx = curPath ? mediaList.findIndex(a => a.path === curPath) : -1
        const next = idx >= 0 ? mediaList[idx + delta] : undefined
        if (next) void openAssetViewerRef.current(next, undefined, true)
      } else if (action === 'openEpisode' && typeof args.path === 'string') {
        const mediaList = viewerSequence.current ?? []
        const targetLower = args.path.toLowerCase()
        const target = mediaList.find(a => a.path.toLowerCase() === targetLower)
        if (target) void openAssetViewerRef.current(target, undefined, true)
      } else if (action === 'syncMediaPlayer' && typeof args.volume === 'number') {
        syncSharedMediaPlayer({ volume: args.volume, muted: Boolean(args.muted) })
      } else if (action === 'exportedAsset' && (args.kind === 'screenshot' || args.kind === 'gif') && typeof args.assetId === 'number') {
        handleExportedVideoAsset(args.kind, args.assetId)
      } else if (action === 'setBackground' && args.asset && typeof args.asset === 'object') {
        setAssetAsBackground(args.asset as { name: string; kind?: string; previewUrl?: string; thumbUrl?: string })
      } else if (action === 'setAudioCover' && typeof args.assetId === 'number' && typeof args.url === 'string') {
        setAudioCovers(prev => ({ ...prev, [String(args.assetId)]: args.url as string }))
      } else if (action === 'filterLora' && typeof args.lora === 'string') {
        setSearch(args.lora)
        navigateTo('all')
        void closeMediaViewer().catch(() => {})
      }
    })
    return () => {
      offClosed()
      offEvent()
    }
  }, [setAssetAsBackground, navigateTo, syncSharedMediaPlayer, handleExportedVideoAsset])

  const playAudioTrack = useCallback((asset: Asset, startRatio?: number) => {
    const rawUrl = toRawMediaUrl(asset.thumbUrl)
    if (!rawUrl) return
    unlockMediaSpectrum()
    // Mutually exclusive: stop inline video when starting audio
    releaseInlineVideo()
    setInlineVideoAsset(null)
    const el = globalAudioElRef.current
    pendingAudioStartRatioRef.current = typeof startRatio === 'number' ? startRatio : null
    if (audioTrack?.path === asset.path && el) {
      if (typeof startRatio === 'number' && Number.isFinite(el.duration) && el.duration > 0) {
        el.currentTime = startRatio * el.duration
        setAudioCurrentTime(el.currentTime)
        pendingAudioStartRatioRef.current = null
      }
      void el.play().catch(() => {})
      setAudioPlaying(true)
      return
    }
    setAudioTrack(asset)
    setAudioCurrentTime(0)
    setAudioDuration(0)
    setAudioPlaying(true)
  }, [audioTrack?.path, releaseInlineVideo])

  const stepAudioTrack = useCallback((delta: -1 | 1) => {
    if (!audioPlaylist.length) return
    const idx = audioTrack ? audioPlaylist.findIndex(a => a.path === audioTrack.path) : -1
    const nextIdx = pickNextAudioTrackIndex(audioPlaylist.length, idx, delta, audioPlayMode)
    if (nextIdx >= 0 && audioPlaylist[nextIdx]) {
      playAudioTrack(audioPlaylist[nextIdx])
    }
  }, [audioPlaylist, audioTrack, audioPlayMode, playAudioTrack])

  const cycleSharedAudioPlayMode = useCallback(() => {
    setAudioPlayMode(prev => cycleAudioPlayMode(prev))
  }, [])

  const playGalleryAudioTrack = useCallback((track: Asset, ratio?: number) => {
    setCustomAudioQueue(visibleAudioAssets.length ? visibleAudioAssets : [track])
    playAudioTrack(track, ratio)
  }, [visibleAudioAssets, playAudioTrack])

  const audioTimeStore = useMemo(() => {
    let current = 0
    const listeners = new Set<() => void>()
    return {
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      getCurrentTime() { return current },
      publish(next: number) {
        if (Math.abs(next - current) < 0.02) return
        current = next
        listeners.forEach(l => l())
      }
    }
  }, [])

  const galleryAudioController: GlobalAudioController = useMemo(() => ({
    track: audioTrack,
    playing: audioPlaying,
    currentTime: 0,
    duration: 0,
    volume: audioVolume,
    muted: audioMuted,
    loop: audioLoop,
    playTrack: playGalleryAudioTrack,
    togglePlay: () => {
      const el = globalAudioElRef.current
      if (!el || !audioTrack) return
      if (el.paused) {
        void el.play().catch(() => {})
        setAudioPlaying(true)
      } else {
        el.pause()
        setAudioPlaying(false)
      }
    },
    seekTo: sec => {
      const el = globalAudioElRef.current
      if (!el || !Number.isFinite(el.duration)) return
      const clamped = Math.min(el.duration, Math.max(0, sec))
      el.currentTime = clamped
      audioTimeStore.publish(clamped)
      setAudioCurrentTime(clamped)
    },
    seekRatio: ratio => {
      const el = globalAudioElRef.current
      if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return
      const clamped = Math.min(1, Math.max(0, ratio))
      el.currentTime = clamped * el.duration
      audioTimeStore.publish(el.currentTime)
      setAudioCurrentTime(el.currentTime)
    },
    setVolume: setSharedMediaVolume,
    toggleMute: toggleSharedMediaMute,
    toggleLoop: () => setAudioPlayMode(prev => (prev === 'single' ? 'order' : 'single')),
    playPrev: () => stepAudioTrack(-1),
    playNext: () => stepAudioTrack(1),
    stop: () => {
      const el = globalAudioElRef.current
      releaseMediaElement(el)
      audioTimeStore.publish(0)
      setAudioPlaying(false)
      setAudioTrack(null)
      setAudioCurrentTime(0)
      setAudioDuration(0)
    }
  }), [
    audioTrack,
    audioPlaying,
    audioVolume,
    audioMuted,
    audioLoop,
    audioTimeStore,
    setSharedMediaVolume,
    toggleSharedMediaMute,
    playGalleryAudioTrack,
    stepAudioTrack
  ])

  const globalAudio: GlobalAudioController = useMemo(() => ({
    ...galleryAudioController,
    currentTime: audioCurrentTime,
    duration: audioDuration
  }), [galleryAudioController, audioCurrentTime, audioDuration])

  const globalAudioRef = useRef(globalAudio)
  globalAudioRef.current = globalAudio

  // Drive single global HTMLAudioElement src / volume / loop
  const globalAudioSrc = useMemo(
    () => (audioTrack ? toRawMediaUrl(audioTrack.thumbUrl) : undefined),
    [audioTrack]
  )

  useEffect(() => {
    const el = globalAudioElRef.current
    if (!el) return
    el.volume = audioVolume
    el.muted = audioMuted
    el.loop = audioLoop
  }, [audioVolume, audioMuted, audioLoop])

  useEffect(() => {
    const el = globalAudioElRef.current
    if (!el || !globalAudioSrc) return
    if (el.src !== globalAudioSrc) {
      el.src = globalAudioSrc
    }
    el.volume = audioVolume
    el.muted = audioMuted
    el.loop = audioLoop
    if (audioPlaying) {
      void el.play().catch(() => {})
    }
  }, [globalAudioSrc]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!settingsReady) return
    let current = true
    const bindings = JSON.parse(windowsBindingKey) as ReturnType<typeof globalHotkeyBindings>
    void invoke<GlobalHotkeyStatus>('syncGlobalHotkeys', { bindings }).then(status => {
      if (current) setGlobalHotkeyStatus(status ?? {})
    }).catch(() => {
      if (current) setGlobalHotkeyStatus(Object.fromEntries(
        Object.entries(bindings).filter(([, chord]) => chord).map(([action]) => [action, { status: 'unavailable' }])
      ))
    })
    return () => { current = false }
  }, [settingsReady, windowsBindingKey])

  const audioMetadata = audioTrack ? audioMetadataMap[String(audioTrack.id)] : undefined
  const currentAudioCover = audioTrack ? audioCoverUrl(audioTrack.thumbUrl, audioMetadata, playbackCovers[audioTrack.id]) : undefined
  const fallbackAudioInfo = useMemo(() => audioTrack ? parseArtistTitleFromFilename(audioTrack.name) : null, [audioTrack])
  const systemTitle = audioMetadata?.title || fallbackAudioInfo?.title || ''
  const systemArtist = audioMetadata?.artist || fallbackAudioInfo?.artist || ''
  const systemAlbum = audioMetadata?.album || ''
  const systemPlaybackState = audioTrack ? (audioPlaying ? 'playing' : 'paused') : 'stopped'
  const hasSystemAudio = Boolean(audioTrack)
  const prepareWindowClose = useCallback(async () => {
    if (settingsHydratedRef.current && startupViewValidated) {
      const liveTop = galleryScrollRef.current ? Math.round(galleryScrollRef.current.scrollTop) : lastScrollTopRef.current
      lastScrollTopRef.current = Math.max(0, liveTop)
      persistCurrentLayoutNow(lastScrollTopRef.current)
    }
    if(document.querySelector('[data-journal-dirty="true"]')){
      showToast(ui("请先保存或取消日志编辑"))
      return false
    }
    try {await flushJournal();await flushPendingSketchPages();await flushHostUiSettings();await themeWrite.current;await flushMusicDesktopSettings()}
    catch {showToast(ui("当前内容未保存，请检查空间后重试"));return false}
    return true
  }, [startupViewValidated, persistCurrentLayoutNow, showToast])
  useMusicDesktop(globalAudioElRef, audioTrack?.id, systemTitle, systemArtist,
    audioLyrics && audioLyrics.assetId === audioTrack?.id ? audioLyrics.text : '',
    () => (audioTrack) ? setMusicStageOpen(true) : navigateTo('music'),
    () => { if (modal === 'none' || modal === 'settings') { setMusicStageOpen(false); openModal('settings') } },undefined,prepareWindowClose)
  const audioTrackName = audioTrack?.name
  const systemPlaying=audioPlaying
  useIslandTransport({
    key:audioTrack?.id,title:systemTitle,artist:systemArtist,playing:systemPlaying,remote:false,
    duration:audioDuration,mode:audioPlayMode,volume:audioVolume,muted:audioMuted,
    cover:currentAudioCover,
    command(name,value){
      switch(name){
        case 'prev': (globalAudio.playPrev)(); break
        case 'next': (globalAudio.playNext)(); break
        case 'toggle': (globalAudio.togglePlay)(); break
        case 'mode': cycleSharedAudioPlayMode(); break
        case 'seek': (globalAudio.seekRatio)(value); break
        case 'volume': (globalAudio.setVolume)(value); break
        case 'mute': (globalAudio.toggleMute)(); break
        case 'stage': if(hasSystemAudio)setMusicStageOpen(true);break
      }
    }
  },globalAudioElRef)
  useEffect(() => {
    void setTaskbarPlayback(hasSystemAudio, systemPlaying, audioTrackName).catch(() => {})
  }, [hasSystemAudio, systemPlaying, audioTrackName])

  // Metadata and playback transitions are the only events that update Windows.
  useEffect(() => {
    let current = true
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined
    void invoke<boolean>('syncSystemMedia', {
      title: systemTitle, artist: systemArtist, album: systemAlbum, state: systemPlaybackState
    }).catch(() => false).then(native => {
      if (!current || !session) return
      try {
        if (native || systemPlaybackState === 'stopped') {
          session.metadata = null
          session.playbackState = 'none'
          for (const action of ['play', 'pause', 'previoustrack', 'nexttrack'] as const) session.setActionHandler(action, null)
          return
        }
        session.metadata = new MediaMetadata({ title: systemTitle, artist: systemArtist, album: systemAlbum })
        session.playbackState = systemPlaybackState
        session.setActionHandler('play', () => { void globalAudioElRef.current?.play().catch(() => {}) })
        session.setActionHandler('pause', () => {globalAudioElRef.current?.pause()})
        session.setActionHandler('previoustrack', () => {globalAudioRef.current.playPrev()})
        session.setActionHandler('nexttrack', () => {globalAudioRef.current.playNext()})
      } catch { /* browser media controls are optional */ }
    })
    return () => { current = false }
  }, [systemTitle, systemArtist, systemAlbum, systemPlaybackState, audioTrack?.id])

  useEffect(() => onTaskbarMediaCommand(command => {
    switch (command) {
      case 'prev': globalAudioRef.current.playPrev(); break
      case 'next': globalAudioRef.current.playNext(); break
      case 'toggle': globalAudioRef.current.togglePlay(); break
      case 'play': void globalAudioElRef.current?.play().catch(() => {}); break
      case 'pause': globalAudioElRef.current?.pause(); break
      case 'stop': globalAudioRef.current.stop(); break
    }
  }), [])

  // Batch operations
  const visibleSelection = useMemo(() => createVisibleSelection(visibleAssets), [visibleAssets])
  const selectedAssetList = useMemo(
    () => visibleSelection.select(selectedPaths),
    [visibleSelection, selectedPaths]
  )

  const imageActions=useGalleryTools({
    enabled:assistantEnabled,
    activeImage:assistantEnabled&&inspectorOpen&&!artLayout.active&&!zenMode&&viewMode!=='wall3d'&&effectiveSelectedDetail?.kind==='image'
      ?effectiveSelectedDetail:undefined,
    charactersReady:characterReady,
    canCutout:!!effectiveSelectedDetail&&supportsImageEditing(effectiveSelectedDetail.extension),
    openCutout:setCutout,
    applyImage:({asset,after})=>{
      // The host has already persisted and re-read this exact record. Do not
      // enqueue a second, broad settings write over unrelated user changes.
      annotationRevision.current++
      annotationDirty.current=false
      markAnnotation('saved')
      setAssetNotes(prev=>{
        const next={...prev}
        if(after.note===null)delete next[asset.id]
        else next[asset.id]=after.note
        return next
      })
      setPeople(prev=>changeCharacters(prev,[{id:asset.id,rows:after.characters}]).next)
      const cached=detailCacheRef.current.get(asset.path)
      if(cached?.id===asset.id)rememberDetail({...cached,tags:after.tags})
      setSelectedDetail(d=>d?.id===asset.id&&d.path===asset.path?{...d,tags:after.tags}:d)
      refreshGalleryTags(v=>v+1)
    },
    ready:settingsReady&&hostSettingsAvailable()&&startupViewValidated&&snapshotState==='ready',
    assets:isLibrarySection&&section!=='private'&&section!=='trash'&&section!=='phone'?visibleAssets:EMPTY.assets,
    selected:selectedPaths,privateIds:privateAssetIds,muted:mutedFolderPaths,phoneFolders:phoneFolderIds,
    albums:categoryAlbums,notes:assetNotes,audio:audioMetadataMap,people,dims:mediaDims,
    accept:change=>{
      if(change.kind==='album')setCategoryAlbums(change.after)
      else if(change.kind==='note')setAssetNotes(change.after)
      else{
        for(const [path,asset] of detailCacheRef.current){
          const tags=change.after[asset.id]
          if(tags)detailCacheRef.current.set(path,{...asset,tags})
        }
        setSelectedDetail(d=>d&&change.after[d.id]?{...d,tags:change.after[d.id]}:d)
        refreshGalleryTags(v=>v+1)
      }
    }
  })

  const handleBatchFavorite = useCallback(async () => {
    if (!selectedAssetList.length) return
    const targetFav = selectedAssetList.some(a => !a.favorite)
    const toUpdate = selectedAssetList.filter(a => a.favorite !== targetFav)
    if (!toUpdate.length) return

    const results = await Promise.allSettled(
      toUpdate.map(item => invoke('toggleFavorite', { path: item.path, favorite: targetFav }))
    )
    const succeeded = results.filter(r => r.status === 'fulfilled').length
    const failed = results.length - succeeded
    await reload(true)
    if (selectedPath) await refreshSelectedDetail(selectedPath)

    if (failed === 0) {
      showToast(targetFav ? ui("已批量收藏 {} 项素材", succeeded) : ui("已批量取消收藏 {} 项素材", succeeded))
    } else {
      showToast(ui("批量收藏完成：成功 {} 项，失败 {} 项", succeeded, failed))
    }
  }, [selectedAssetList, reload, selectedPath, refreshSelectedDetail, showToast])

  const handleBatchDeleteFiles = useCallback(() => {
    const targets = [...selectedAssetList]
    if (targets.length < 2) return
    setAssetMenu(undefined)
    setModalAnchor(lastAnchorRef.current)
    setConfirmDialog({
      title: ui("彻底删除 ") + targets.length + ui(" 个本地文件？"),
      description: ui("原文件、素材记录和对应缩略图将一并删除。此操作无法从回收站恢复。"),
      confirmLabel: ui("彻底删除本地文件"),
      danger: true,
      onConfirm: async () => {
        const ids = new Set(targets.map(item => item.id))
        if (audioTrack && ids.has(audioTrack.id)) {
          releaseMediaElement(globalAudioElRef.current)
          setAudioTrack(null)
          setAudioPlaying(false)
        }
        if (inlineVideoAsset && ids.has(inlineVideoAsset.id)) {
          releaseInlineVideo()
          setInlineVideoAsset(null)
        }
        if (viewer && ids.has(viewer.id)) setViewer(undefined)
        if (bgConfig.customPath && targets.some(item => normalizePath(item.path) === normalizePath(bgConfig.customPath!))) {
          releaseMediaElement(bgVideoRef.current)
          setBgConfig(prev => changeBackground(prev, { mode: prev.mode === 'custom' ? 'default' : prev.mode, customUrl: undefined }))
        }
        const removed = new Set<string>()
        let firstError = ''
        for (const item of targets) {
          try {
            await deleteAssetFile(item.id, true)
            removed.add(item.path)
          } catch (error) {
            firstError ||= error instanceof Error ? error.message : String(error)
          }
        }
        setSelectedPaths(prev => new Set([...prev].filter(path => !removed.has(path))))
        const removedAssetIds = new Set(targets.filter(item => removed.has(item.path)).map(item => item.id))
        if (removedAssetIds.size > 0) {
          setCategoryAlbums(prev => pruneCategoryAlbumAssets(prev, removedAssetIds))
        }
        if (selectedPath && removed.has(selectedPath)) {
          setSelectedPath(undefined)
          setInspectorOpen(false)
        }
        await reload(true)
        showToast(firstError ? ui("成功 ") + removed.size + ui(" 项，失败 ") + (targets.length - removed.size) + ui(" 项。") + firstError
          : ui("已彻底删除 ") + removed.size + ui(" 个本地文件"))
      }
    })
  }, [selectedAssetList, audioTrack, inlineVideoAsset, releaseInlineVideo, viewer, bgConfig.customPath, selectedPath, reload, showToast])

  const handleBatchTrash = useCallback(() => {
    if (!selectedAssetList.length) return
    const targets = [...selectedAssetList]
    setModalAnchor(lastAnchorRef.current)
    setConfirmDialog({
      title: ui("将 {} 项素材移到回收站？", targets.length),
      description: ui("素材会从主画廊隐藏，原始本地文件不会被删除，随时可在「回收站」中恢复。"),
      confirmLabel: ui("移到回收站"),
      danger: true,
      onConfirm: async () => {
        const results = await Promise.allSettled(
          targets.map(item => invoke('trashAsset', { path: item.path }))
        )
        const succeededPaths = new Set<string>()
        let failedCount = 0
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') succeededPaths.add(targets[idx].path)
          else failedCount++
        })

        await syncTrashedPaths(succeededPaths)

        if (failedCount === 0) {
          showToast(ui("已将 {} 项素材移到回收站", succeededPaths.size))
        } else {
          showToast(ui("批量移至回收站：成功 {} 项，失败 {} 项", succeededPaths.size, failedCount))
        }
      }
    })
  }, [selectedAssetList, syncTrashedPaths, showToast])

  const handleBatchTagSubmit = useCallback(async () => {
    const extraTags = batchTagText.split(/[,，]/).map(s => s.trim()).filter(Boolean)
    if (!extraTags.length || !selectedAssetList.length) return
    setBatchTagBusy(true)
    let succeededCount = 0
    let failedCount = 0
    try {
      for (const item of selectedAssetList) {
        let existingTags: string[]
        try {
          const detail = await invoke<AssetDetail>('getAsset', { path: item.path })
          if (!detail || !Array.isArray(detail.tags)) {
            failedCount++
            continue
          }
          existingTags = detail.tags
        } catch {
          failedCount++
          continue
        }
        try {
          const merged = Array.from(new Set([...existingTags, ...extraTags]))
          await invoke('setTags', { path: item.path, tags: merged })
          succeededCount++
        } catch {
          failedCount++
        }
      }

      if (succeededCount) refreshGalleryTags(v => v + 1)
      setBatchTagOpen(false)
      setBatchTagText('')
      if (selectedPath) await refreshSelectedDetail(selectedPath)

      if (failedCount === 0) {
        showToast(ui("已为 {} 项素材追加 {} 个标签", succeededCount, extraTags.length))
      } else {
        showToast(ui("批量追加标签完成：成功 {} 项，跳过/失败 {} 项（原有标签均已保护）", succeededCount, failedCount))
      }
    } finally {
      setBatchTagBusy(false)
    }
  }, [batchTagText, selectedAssetList, selectedPath, refreshSelectedDetail, showToast])

  const handleRenameSubmit = useCallback(async () => {
    const trimmed = renameText.trim()
    if (!renameNode || !trimmed) return
    if (trimmed === renameNode.name) {
      setRenameNode(null)
      return
    }
    setRenameBusy(true)
    try {
      await invoke('renameWorkspaceNode', { workspaceNodeId: renameNode.id, name: trimmed })
      setRenameNode(null)
      await reload(true)
      showToast(ui("已重命名为「{}」", trimmed))
    } catch (err) {
      showToast(ui("重命名失败：{}", err instanceof Error ? err.message : String(err)))
    } finally {
      setRenameBusy(false)
    }
  }, [renameNode, renameText, reload, showToast])

  const openCategoryCreator = useCallback((mediaType?: CategoryMediaType, parentId?: string) => {
    setModalAnchor(lastAnchorRef.current)
    setCategoryAlbumName('')
    setCategoryAlbumModal({ mode: 'create', mediaType, parentId })
  }, [])

  const openAlbumCreator = useCallback(() => openCategoryCreator(), [openCategoryCreator])

  const openMusicGroupCreator = useCallback((musicGroup: MusicGroupType) => {
    setModalAnchor(lastAnchorRef.current)
    setCategoryAlbumName('')
    setCategoryAlbumModal({ mode: 'create', musicGroup })
  }, [])

  const selectCategory = useCallback((album: CategoryAlbum) => {
    navigateTo(album.musicGroup ? 'music' : album.mediaType ?? 'all', undefined, undefined, undefined, album.id)
  }, [navigateTo])

  const requestSidebarNavigation = useCallback((target: Section) => {
    if (target === 'private') confirmPrivate(() => navigateTo('private'))
    else navigateTo(target)
  }, [navigateTo, confirmPrivate])

  const handleSaveCategoryAlbum = useCallback(() => {
    const name = categoryAlbumName.trim()
    if (!categoryAlbumModal || !name) return
    const { editing, mediaType, musicGroup, parentId, addAssetIds = [] } = categoryAlbumModal
    if (editing) {
      setCategoryAlbums(previous => renameCategoryAlbum(previous, editing.id, name))
      showToast(ui("已重命名为「{}」", name))
    } else {
      const result = musicGroup
        ? createMusicGroup(categoryAlbums, musicGroup, name)
        : createCategoryAlbum(categoryAlbums, name, Date.now(), addAssetIds, mediaType ? { mediaType, parentId } : undefined)
      if (!result) return
      setCategoryAlbums(result.albums)
      if (mediaType || musicGroup) {
        setCollapsedCategoryIds(previous => {
          const next = new Set(previous)
          if (musicGroup) next.delete(MUSIC_ROOT_ID)
          else if (mediaType) next.delete(mediaType)
          if (parentId) next.delete(parentId)
          return next
        })
      }
      if (!addAssetIds.length) selectCategory(result.created)
      showToast(addAssetIds.length ? ui("已添加 {} 项至「{}」", result.created.assetIds.length, name) : ui("已创建「{}」", name))
    }
    setCategoryAlbumModal(null)
    setCategoryAlbumName('')
  }, [categoryAlbumModal, categoryAlbumName, categoryAlbums, selectCategory, showToast])

  const handleAddAssetsToNotebookRef = useCallback((noteId: string | null, assets: readonly Asset[]) => {
    const imgs = assets
      .filter(a => a.kind === 'image')
      .map(a => ({ assetId: a.id, path: a.path, name: a.name, thumbUrl: a.thumbUrl }))
    if (!imgs.length) {
      showToast(ui("仅支持将图片添加为笔记本参考图"))
      return
    }
    const targetNoteId = noteId ?? notebookStore.createNote(undefined, { title: imgs[0].name.replace(/\.[^.]+$/, '') })
    const added = notebookStore.attachImagesBatch(targetNoteId, imgs)
    const note = notebookStore.getSnapshot().state.notes.find(n => n.id === targetNoteId)
    const title = note?.title.trim() || ui("未命名笔记")
    showToast(added > 0 ? ui("已添加 {} 张参考图至「{}」", added, title) : ui("图片已在「{}」参考图中", title))
  }, [showToast])

  const publicNotebookImages=()=>data.assets.filter(a => a.kind === 'image' && !a.hidden && !privateAssetIds.has(a.id) && !phoneMuted(mutedFolderPaths, a.phoneAlbumKey))
  const notebookImageAssets = useMemo(
    () => (section === 'notebook' ? publicNotebookImages() : []),
    [section, data.assets, privateAssetIds, mutedFolderPaths]
  )
  const notebookRecentPathSet = useMemo(() => {
    if (section !== 'notebook') return new Set<string>()
    const set = new Set<string>()
    for (const [p, rank] of recentOrderMap.entries()) {
      if (rank < 200) set.add(normalizePath(p))
    }
    return set
  }, [section, recentOrderMap])

  const handleChangeMusic = useCallback((assets: readonly Asset[], action: 'add' | 'remove') => {
    const result = changeMusicMembership(categoryAlbums, assets.filter(asset => !asset.hidden), action)
    if (result.changedCount) setCategoryAlbums(result.albums)
    if (action === 'add') {
      showToast(result.changedCount ? ui("已归入音乐 · {} 首", result.changedCount) : ui("没有新增曲目"))
    } else if (result.changedCount) showToast(ui("已从音乐移除 {} 首", result.changedCount))
  }, [categoryAlbums, showToast])

  const handleAddToCategory = useCallback((albumId: string, assets: readonly Asset[]) => {
    const album = categoryAlbums.find(item => item.id === albumId)
    if (!album) return
    const ids = assets.filter(asset => !album.mediaType || asset.kind === album.mediaType).map(asset => asset.id)
    const result = album.musicGroup
      ? addAssetsToMusicGroup(categoryAlbums, albumId, ids)
      : addAssetsToCategoryAlbum(categoryAlbums, albumId, ids)
    if (result.addedCount) setCategoryAlbums(result.albums)
    showToast(result.addedCount ? ui("已添加 {} 项至「{}」", result.addedCount, album.name) : ui("没有新增素材"))
  }, [categoryAlbums, showToast])

  const handleRemoveAssetsFromActiveAlbum = useCallback((assets: readonly Asset[]) => {
    if (section === 'music' && !activeCategoryAlbum) {
      handleChangeMusic(assets, 'remove')
      return
    }
    if (!activeCategoryAlbum || !assets.length) return
    const result = removeAssetsFromCategoryAlbum(categoryAlbums, activeCategoryAlbum.id, assets.map(asset => asset.id))
    setCategoryAlbums(result.albums)
    if (result.removedCount > 0) {
      showToast(ui("已从「{}」移出 {} 项素材", activeCategoryAlbum.name, result.removedCount))
    }
  }, [activeCategoryAlbum, categoryAlbums, handleChangeMusic, section, showToast])

  const handleDeleteCategoryAlbum = useCallback((album: CategoryAlbum) => {
    setModalAnchor(lastAnchorRef.current)
    const label = album.musicGroup ? ui(MUSIC_GROUP_LABELS[album.musicGroup]) : album.mediaType ? ui("子分类") : ui("分类相册")
    setConfirmDialog({
      title: ui("删除{}「{}」？", label, album.name),
      description: album.mediaType ? ui("此分类及下级分类的引用将被移除，原始素材会保留。") : ui("相册引用将被移除，原始素材会保留。"),
      confirmLabel: ui("删除{}", label),
      danger: true,
      onConfirm: () => {
        const remaining = deleteCategoryAlbum(categoryAlbums, album.id)
        setCategoryAlbums(remaining)
        const remainingIds = new Set(remaining.map(item => item.id))
        setCollapsedCategoryIds(previous => new Set([...previous].filter(id =>
          id === 'image' || id === 'video' || id === 'audio' || id === MUSIC_ROOT_ID || remainingIds.has(id))))
        if (activeCategoryAlbumId && !remainingIds.has(activeCategoryAlbumId)) navigateTo(album.musicGroup ? 'music' : album.mediaType ?? 'all')
        showToast(ui("已删除{}「{}」", label, album.name))
      }
    })
  }, [categoryAlbums, activeCategoryAlbumId, navigateTo, showToast])

  const handleSaveCustomFilter = useCallback(() => {
    const name = cfName.trim()
    if (!customFilterModal || !name) return
    if (customFilterModal.mode === 'rename' && customFilterModal.editing) {
      const targetId = customFilterModal.editing.id
      setCustomFilters(prev => prev.map(f => (f.id === targetId ? { ...f, name } : f)))
      showToast(ui("已将快捷视图重命名为「{}」", name))
    } else {
      const next: CustomSidebarFilter = {
        id: `cf-${Date.now().toString(36)}`,
        group: customFilterModal.group,
        name,
        mediaKinds: cfKinds.size > 0 ? Array.from(cfKinds) : undefined,
        tagQuery: cfTagQuery.trim() || undefined,
        aiOnly: cfAiOnly || undefined
      }
      setCustomFilters(prev => [...prev, next])
      navigateTo('all', undefined, undefined, next.id)
      showToast(ui("已新建快捷筛选视图「{}」", name))
    }
    setCustomFilterModal(null)
  }, [customFilterModal, cfName, cfKinds, cfTagQuery, cfAiOnly, navigateTo, showToast])

  // Viewer prev/next navigation
  const viewerMediaAssets = viewerSequence.current ?? []
  const viewerIndex = useMemo(
    () => (viewer ? viewerMediaAssets.findIndex(a => a.path === viewer.path) : -1),
    [viewer, viewerMediaAssets]
  )

  const viewerEpisodeQueue = useMemo(
    () => (viewer && viewer.kind === 'video' ? buildVideoEpisodeQueue(viewerMediaAssets, viewer).items : []),
    [viewer, viewerMediaAssets]
  )

  const selectViewerEpisode = useCallback(async (targetPath: string) => {
    const targetLower = targetPath.toLowerCase()
    const target = viewerMediaAssets.find(a => a.path.toLowerCase() === targetLower)
    if (!target) return
    setSelectedPath(target.path)
    const detail = await refreshSelectedDetail(target.path)
    if (detail) {
      recordAssetView(detail.path)
      setViewer(detail)
    }
  }, [viewerMediaAssets, refreshSelectedDetail, recordAssetView])

  const navigateViewer = useCallback(async (delta: number) => {
    if (viewerIndex < 0) return
    const nextAsset = viewerMediaAssets[viewerIndex + delta]
    if (!nextAsset) return
    setSelectedPath(nextAsset.path)
    const detail = await refreshSelectedDetail(nextAsset.path)
    if (detail) {
      recordAssetView(detail.path)
      setViewer(detail)
    }
  }, [viewerIndex, viewerMediaAssets, refreshSelectedDetail, recordAssetView])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (bypassHotkey(e) || viewer || musicStageOpen || e.repeat || document.querySelector('.jr-editor,.ir-aa-shell')) return
      const match = (action: Parameters<typeof matchesHotkey>[1]) => matchesHotkey(hotkeys, action, e)

      if (match('dismiss')) {
        if (focalEditAssetId !== null) {
          setFocalEditAssetId(null)
          showToast(ui("已保存显示焦点"))
          return
        }
        if (deleteFileTarget) { if (!deleteFileBusy) setDeleteFileTarget(null); return }
        if (categoryAlbumModal) { setCategoryAlbumModal(null); return }
        if (customFilterModal) { setCustomFilterModal(null); return }
        if (confirmDialog) { setConfirmDialog(null); return }
        if (renameNode) { setRenameNode(null); return }
        if (batchTagOpen) { setBatchTagOpen(false); return }
        if (modal !== 'none') { setModal('none'); return }
        if (assetMenu || stageMenu || folderMenu || phoneAlbumMenu || customFilterMenu || categoryAlbumMenu || appMenuOpen) {
          setAssetMenu(undefined)
          setStageMenu(undefined)
          setFolderMenu(undefined)
          setPhoneAlbumMenu(undefined)
          setCustomFilterMenu(undefined)
          setCategoryAlbumMenu(undefined)
          setAppMenuOpen(false)
          return
        }
        if (zenMode) { e.preventDefault(); setZenMode(false); return }
        if (artLayout.active && artLayout.immersed) { setArtImmersed(false); return }
        if (selectedPaths.size > 1) { setSelectedPaths(new Set()); return }
        return
      }

      if (modal !== 'none' || confirmDialog || deleteFileTarget || batchTagOpen || categoryAlbumModal || customFilterModal || renameNode) return

      if (match('radial') && radialRef.current?.key(e.code, radialCursor.current, galleryScrollRef.current)) {
        e.preventDefault()
        return
      }
      if (match('search')) {
        e.preventDefault()
        if (toolbarCollapsed) setToolbarCollapsed(false)
        window.setTimeout(() => searchRef.current?.focus(), 30)
        return
      }

      if (match('vinyl') && (audioTrack)) { e.preventDefault(); setMusicStageOpen(true); return }
      if (match('settings')) { e.preventDefault(); openModal('settings'); return }
      if (match('notebook')) { e.preventDefault(); navigateTo(section === 'notebook' ? 'all' : 'notebook'); return }
      if (match('previousTrack')) { e.preventDefault(); globalAudioRef.current.playPrev(); return }
      if (match('nextTrack')) { e.preventDefault(); globalAudioRef.current.playNext(); return }
      if (match('galleryPlayPause')) { e.preventDefault(); globalAudioRef.current.togglePlay(); return }

      if (e.key === 'Enter' && focalEditAssetId !== null) {
        e.preventDefault()
        setFocalEditAssetId(null)
        showToast(ui("已保存显示焦点"))
        return
      }

      if (match('zen')) {
        e.preventDefault()
        if (artLayout.active) {
          toggleArtImmersed()
          return
        }
        setZenMode(z => !z)
        return
      }
      if (match('sidebar')) {
        e.preventDefault()
        if (artLayout.active) toggleArtLeftOpen()
        else setSidebarOpen(o => !o)
        return
      }
      if (match('inspector')) {
        e.preventDefault()
        if (artLayout.active) toggleArtRightOpen()
        else setInspectorOpen(o => !o)
        return
      }
      if (match('drawers')) {
        e.preventDefault()
        if (artLayout.active) {
          const anyArtOpen = artLayout.leftOpen || artLayout.rightOpen
          setArtLeftOpen(!anyArtOpen)
          setArtRightOpen(!anyArtOpen)
          return
        }
        const anyOpen = sidebarOpen || inspectorOpen
        setSidebarOpen(!anyOpen)
        setInspectorOpen(!anyOpen)
        return
      }
      if (match('copyImage') && selectedPath) {
        const selection = window.getSelection()?.toString()
        if (!selection) {
          const found = visibleSelection.get(selectedPath)
          if (found && found.kind === 'image') {
            e.preventDefault()
            void handleCopyAssetImage(found)
            return
          }
        }
      }
      if (match('openSelection') && selectedPath && viewMode !== 'wall3d') {
        const found = visibleSelection.get(selectedPath)
        if (found && (found.kind === 'image' || found.kind === 'video' || found.kind === 'audio')) {
          e.preventDefault()
          void openAssetViewer(found)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    toolbarCollapsed,
    focalEditAssetId,
    showToast,
    deleteFileTarget,
    deleteFileBusy,
    categoryAlbumModal,
    customFilterModal,
    confirmDialog,
    renameNode,
    batchTagOpen,
    modal,
    viewer,
    assetMenu,
    stageMenu,
    folderMenu,
    phoneAlbumMenu,
    customFilterMenu,
    categoryAlbumMenu,
    appMenuOpen,
    zenMode,
    selectedPaths.size,
    sidebarOpen,
    inspectorOpen,
    artLayout.active,
    artLayout.immersed,
    artLayout.leftOpen,
    artLayout.rightOpen,
    selectedPath,
    viewMode,
    visibleSelection,
    hotkeys,
    audioTrack,
    musicStageOpen,
    section,
    navigateTo,
    openModal,
    openAssetViewer,
    handleCopyAssetImage
  ])

  useLayoutEffect(() => {
    applyAccentThemeToRoot(accentTheme, theme)
  }, [accentTheme, theme])

  useLayoutEffect(() => {
    applyGeminiSkinToRoot(geminiSkin)
  }, [geminiSkin])

  useEffect(() => {
    applyThemeDecorToRoot(themeDecor)
  }, [themeDecor])

  useLayoutEffect(() => {
    applyMellowSurfaceToRoot(mellowConfig, theme)
  }, [mellowConfig, theme])

  const updateAccentTheme = useCallback((next: AccentThemeConfig) => {
    const clean = writeCachedAccentTheme(next)
    setAccentTheme(clean)
    applyAccentThemeToRoot(clean, theme)
    saveHostUiSettings({ accentThemeV1: clean })
  }, [theme])

  const handleSelectGeminiSkin = useCallback((next: GeminiSkinId) => {
    const clean = writeCachedGeminiSkin(next, themeDecor)
    const meta = getGeminiSkinMeta(clean)
    setGeminiSkin(clean)
    applyGeminiSkinToRoot(clean, true)
    skinEdited.current = true
    const nextTheme = resolveTone(mode, meta.polarity, systemDark)
    const nextAccent = writeCachedAccentTheme(meta.recommendedAccent)
    setAccentTheme(nextAccent)
    applyAccentThemeToRoot(nextAccent, nextTheme)
    saveHostUiSettings({ geminiSkinV1: { id: clean, decor: themeDecor }, accentThemeV1: nextAccent })
    void flushHostUiSettings().catch(() => showToast(ui("皮肤未保存，请检查界面配置")))
  }, [mode, systemDark, showToast, themeDecor])

  const handleChangeThemeDecor = useCallback((next: ThemeDecorIntensity) => {
    skinEdited.current = true
    const clean = writeCachedThemeDecor(next, geminiSkin)
    setThemeDecor(clean)
    saveHostUiSettings({ geminiSkinV1: { id: geminiSkin, decor: clean } })
    void flushHostUiSettings().catch(() => showToast(ui("皮肤未保存，请检查界面配置")))
  }, [geminiSkin, showToast])

  const handleUpdateMellowConfig = useCallback((next: MellowGradientConfig) => {
    surfaceEdited.current = true
    const clean = writeCachedMellowConfig(next)
    setMellowConfig(clean)
    saveHostUiSettings({ mellowConfigV1: clean })
  }, [])

  const changeWallControls = useCallback((expanded: boolean) => {
    wallControlsEdited.current = true
    setWallControlsExpanded(expanded)
    safeSetJson('ir-wall-controls-v1', {expanded})
    saveHostUiSettings({ wallControlsV1: {expanded} })
  }, [])
  const changeWallEffects = useCallback((next: WallEffects) => {
    wallEffectsEdited.current = true
    const clean = normalizeWallEffects(next)
    setWallEffects(clean)
    safeSetJson('ir-wall-effects-v1', clean)
    // Coalesce slider input in the existing queue. Window close also drains it.
    saveHostUiSettings({ wallEffectsV1: clean })
  }, [])
  const handlePickerViewChange = useCallback((mode: PickerView) => {
    pickerViewEdited.current = true
    setPickerView(mode)
    safeSetJson('ir-picker-view-v1', {mode})
    saveHostUiSettings({pickerViewV1: {mode}})
  }, [])
  const handleChangeAddFlowMode = useCallback((next: AddMode) => {
    setAddFlowMode(next)
    safeSetJson('ir-add-flow-v1', { mode: next })
    saveHostUiSettings({ addFlowV1: { mode: next } })
  }, [])

  const importRef = useRef<ImportHandle>(null)
  const addFolder = useCallback(() => importRef.current?.start(), [])
  const handleAddResourceClick = useCallback(() => {
    if(addFlowMode==='mixed'){importRef.current?.browse();return}
    if(addFlowMode==='files'){importRef.current?.startFiles();return}
    if (addFlowMode === 'direct') {
      addFolder()
      return
    }
    openModal('resource')
  }, [addFlowMode, openModal, addFolder])

  // Dynamic background & frosted glass CSS variables
  const stageBgStyle = useMemo<CSSProperties>(() => {
    const vars: Record<string, string | number> = {
      '--panel-blur': `${bgConfig.panelBlur}px`,
      '--panel-alpha': Number((bgConfig.panelOpacity / 100).toFixed(2)),
      '--bg-blur': `${bgConfig.blur}px`,
      '--bg-overlay': Number((bgConfig.overlay / 100).toFixed(2)),
      '--bg-pos-x': `${bgConfig.posX}%`,
      '--bg-pos-y': `${bgConfig.posY}%`,
      '--bg-zoom': bgConfig.zoom / 100
    }
    if (adaptiveAccent) {
      vars['--accent'] = adaptiveAccent.accent
      vars['--accent-hover'] = adaptiveAccent.accentHover
      vars['--accent-soft'] = adaptiveAccent.accentSoft
      vars['--accent-ring'] = adaptiveAccent.accentRing
      vars['--border-accent'] = adaptiveAccent.borderAccent
      vars['--text-on-accent'] = adaptiveAccent.textOnAccent
    }
    return vars as CSSProperties
  }, [bgConfig, adaptiveAccent])

  const activeBgImage = useMemo(() => {
    if (bgConfig.mode === 'preset') return BG_PRESETS[bgConfig.presetId]?.bgImage
    if (bgConfig.mode === 'custom' && !isVideoBg && bgConfig.customUrl) return `url("${bgConfig.customUrl}")`
    return undefined
  }, [bgConfig.mode, bgConfig.presetId, bgConfig.customUrl, isVideoBg])

  const solidColor = bgConfig.mode === 'solid' ? solidBackground(bgConfig,theme) : undefined
  const hasBackgroundMedia = Boolean(activeBgImage || isVideoBg || solidColor)
  const effectiveSidebarOpen = artLayout.active
    ? artLayout.leftOpen && !artLayout.immersed && !zenMode
    : sidebarOpen && !zenMode && viewMode !== 'wall3d'
  const effectiveInspectorOpen = artLayout.active
    ? artLayout.rightOpen && !artLayout.immersed && !zenMode
    : inspectorOpen && !zenMode && viewMode !== 'wall3d'
  const effectiveInspectorPinned = artLayout.active ? artLayout.rightPinned : inspectorPinned
  useLayoutEffect(() => {
    const v = inlineVideoRef.current
    if (v && (!Number.isFinite(v.duration) || v.duration <= 0 || v.error)) {
      releaseInlineVideo()
      setInlineVideoAsset(null)
      setInlineVideoTime(0)
      setInlineVideoDuration(0)
    } else {
      pauseInlineVideo()
    }
  }, [layoutResetKey, pauseInlineVideo, releaseInlineVideo])

  const viewKey = `${layoutResetKey}-${effectiveSortMode}-${effectiveSortDirection}`

  useEffect(() => {
    setFocalEditAssetId(null)
  }, [layoutResetKey])

  const arrangeGallery = (mode: GalleryArrangeMode) => {
    if (mode === 'smart') {
      const activeGrid =
        galleryGridSource.read() ??
        gridGeometry(
          Math.max(420, (galleryScrollRef.current?.parentElement?.clientWidth || window.innerWidth || 1200) - 64),
          scale,
          MASONRY_GAP
        )
      const arranged = arrangeByResolution(
        visibleAssets,
        activeGrid,
        mediaDims,
        showCaptions ? MASONRY_CAPTION_HEIGHT : 0
      )
      const affectedIds = Object.keys(arranged.sizes)
      setArrangeUndo({
        scope: layoutResetKey,
        slots: bento.scopes[layoutResetKey], manual:bento.manual?.[layoutResetKey],
        sizes: Object.fromEntries(affectedIds.map(id => [id, bento.sizes[id]])),
        sort: { mode: effectiveSortMode, direction: effectiveSortDirection, recent: section === 'recent' }
      })
      editBento(prev => {
        const cleared = clearBentoPositions(prev, layoutResetKey)
        return {
          ...cleared,
          sizes: { ...cleared.sizes, ...arranged.sizes },
          scopes: {
            ...cleared.scopes,
            [layoutResetKey]: {
              [arranged.colCount]: arranged.coordinates
            }
          }
        }
      })
      if (effectiveSortMode !== 'custom') {
        selectSortMode('custom')
      }
      setArrangeGeneration(g => g + 1)
      return
    }

    setArrangeUndo({ scope: layoutResetKey, slots: bento.scopes[layoutResetKey], manual:bento.manual?.[layoutResetKey],
      sizes: {},
      sort: mode === 'time' ? { mode: effectiveSortMode, direction: effectiveSortDirection, recent: section === 'recent' } : undefined })
    editBento(prev => clearBentoPositions(prev, layoutResetKey))
    if (mode === 'time') {
      setTimeArrangeGeneration(g => g + 1)
      selectSortMode('date')
      if (section === 'recent') setRecentSortDirection('desc')
      else setSortDirection('desc')
    }
    setArrangeGeneration(g => g + 1)
  }

  useEffect(() => {
    if (!arrangeUndo) return
    const timeout = window.setTimeout(() => setArrangeUndo(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [arrangeUndo])

  const undoGalleryArrange = () => {
    if (!arrangeUndo) return
    const { scope, slots, sizes, sort } = arrangeUndo
    if (sort?.recent) {
      setRecentSortMode(sort.mode)
      setRecentSortDirection(sort.direction)
    } else if (sort) {
      setSortMode(sort.mode)
      setSortDirection(sort.direction)
    }
    editBento(prev => {
      const next:BentoLayouts = { ...prev, sizes: { ...prev.sizes }, scopes: { ...prev.scopes }, manual:{...prev.manual} }
      if (arrangeUndo.manual) next.manual![scope]=arrangeUndo.manual
      else delete next.manual![scope]
      if (slots) next.scopes[scope] = slots
      else delete next.scopes[scope]
      for (const [id, size] of Object.entries(sizes)) {
        if (size === undefined) delete next.sizes[id]
        else next.sizes[id] = size
      }
      return next
    })
    setArrangeUndo(null)
  }

  // Unified Floating Pill Media Player state (shared between Global Audio and Inline Video card playback)
  const pillPlayerState: FloatingPillPlayerState | null = useMemo(() => {
    if (zenMode || viewMode === 'wall3d') return null
    if (inlineVideoAsset) {
      return {
        asset: inlineVideoAsset,
        getMediaElement: () => inlineVideoRef.current,
        playing: false,
        videoPlayback,
        currentTime: inlineVideoTime,
        duration: inlineVideoDuration,
        volume: inlineVideoVolume,
        muted: inlineVideoMuted,
        coverUrl: inlineVideoAsset.thumbUrl,
        onTogglePlay: () => toggleGalleryVideo(inlineVideoAsset),
        onSeekRatio: r => {
          const v = inlineVideoRef.current
          if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return
          v.currentTime = Math.min(1, Math.max(0, r)) * v.duration
          setInlineVideoTime(v.currentTime)
        },
        onSetVolume: setSharedMediaVolume,
        onToggleMute: toggleSharedMediaMute,
        onPrev: () => stepInlineVideo(-1),
        onNext: () => stepInlineVideo(1),
        onPopoutWindow: a => void openAssetInStandaloneWindow(a),
        onStop: () => {
          releaseInlineVideo()
          setInlineVideoAsset(null)
        }
      }
    }
    if (audioTrack && viewer?.kind !== 'audio') {
      const trackInfo = normalizeAudioTrackInfo(audioTrack, audioMetadataMap)
      return {
        asset: audioTrack,
        displayTitle: trackInfo.title,
        displayArtist: trackInfo.artist !== '未知歌手' ? trackInfo.artist : undefined,
        getMediaElement: () => globalAudioElRef.current,
        playing: audioPlaying,
        currentTime: audioCurrentTime,
        duration: audioDuration,
        volume: audioVolume,
        muted: audioMuted,
        loop: audioLoop,
        playMode: audioPlayMode,
        coverUrl: currentAudioCover,
        onTogglePlay: globalAudio.togglePlay,
        onSeekRatio: globalAudio.seekRatio,
        onSetVolume: globalAudio.setVolume,
        onToggleMute: globalAudio.toggleMute,
        onToggleLoop: globalAudio.toggleLoop,
        onCyclePlayMode: cycleSharedAudioPlayMode,
        onOpenMusicStage: () => setMusicStageOpen(true),
        onPrev: globalAudio.playPrev,
        onNext: globalAudio.playNext,
        onPopoutWindow: a => void openAssetInStandaloneWindow(a),
        onStop: () => {
          setMusicStageOpen(false)
          globalAudio.stop()
        }
      }
    }
    return null
  }, [
    zenMode,
    viewMode,
    inlineVideoAsset,
    videoPlayback,
    toggleGalleryVideo,
    releaseInlineVideo,
    inlineVideoTime,
    inlineVideoDuration,
    inlineVideoVolume,
    inlineVideoMuted,
    setSharedMediaVolume,
    toggleSharedMediaMute,
    stepInlineVideo,
    openAssetInStandaloneWindow,
    audioTrack,
    audioMetadataMap,
    viewer?.kind,
    audioPlaying,
    audioCurrentTime,
    audioDuration,
    audioVolume,
    audioMuted,
    audioLoop,
    audioPlayMode,
    cycleSharedAudioPlayMode,
    currentAudioCover,
    globalAudio
  ])

  const quickBarSubfolders = activeSubfolderPath ? currentChildSubfolders : rootSubfoldersForFolder

  // Validate restored startup view against loaded snapshot; smoothly fall back to default view if folder/filter vanished or became empty
  useLayoutEffect(() => {
    if (startupViewValidated || !settingsReady || snapshotState !== 'ready') return
    const pending = pendingRestoreViewRef.current
    pendingRestoreViewRef.current = null
    if (!pending) {
      setStartupViewValidated(true)
      return
    }
    const resolved = resolveRestoredViewContext(pending, {
      folders: data.folders,
      subfolders,
      customFilters,
      categoryAlbums,
      validSections: VALID_INITIAL_SECTIONS,
      hiddenSections
    })
    const applyResolved = (next: {
      section: Section
      folderId?: number
      subfolderPath?: string
      customFilterId?: string
      categoryAlbumId?: string
      mediaFilters: MediaKindFilter[]
      aiOnly: boolean
      dateFilter: { ym: string; label: string } | null
      scrollTop: number
    }) => {
      setSection(next.section)
      setFolderId(next.folderId)
      setActiveSubfolderPath(next.subfolderPath)
      setActiveCustomFilterId(next.customFilterId)
      setActiveCategoryAlbumId(next.categoryAlbumId)
      setMediaFilters(new Set(next.mediaFilters))
      setAiOnly(next.aiOnly)
      setDateFilter(next.dateFilter)
      setHistory([{
        section: next.section,
        folderId: next.folderId,
        subfolderPath: next.subfolderPath,
        customFilterId: next.customFilterId,
        categoryAlbumId: next.categoryAlbumId
      }])
      setHistoryIdx(0)
      lastScrollTopRef.current = next.scrollTop
      setPendingRestoreScrollTop(next.scrollTop > 0 ? next.scrollTop : null)
    }

    if (resolved.fellBack) {
      applyResolved({
        section: resolved.section as Section,
        folderId: resolved.folderId,
        subfolderPath: resolved.subfolderPath,
        customFilterId: resolved.customFilterId,
        categoryAlbumId: resolved.categoryAlbumId,
        mediaFilters: resolved.mediaFilters as MediaKindFilter[],
        aiOnly: resolved.aiOnly,
        dateFilter: resolved.dateFilter,
        scrollTop: resolved.scrollTop
      })
    } else if (
      isLibrarySection &&
      !isPhoneOverview &&
      !activeCategoryAlbumId &&
      section !== 'music' &&
      data.assets.length > 0 &&
      visibleAssets.length === 0 &&
      (folderId != null || activeSubfolderPath != null || activeCustomFilterId != null ||
        mediaFilters.size > 0 || aiOnly || dateFilter != null || section !== 'all')
    ) {
      applyResolved({
        section: 'all',
        folderId: undefined,
        subfolderPath: undefined,
        customFilterId: undefined,
        categoryAlbumId: undefined,
        mediaFilters: [],
        aiOnly: false,
        dateFilter: null,
        scrollTop: 0
      })
    } else if (resolved.subfolderPath && resolved.subfolderPath !== activeSubfolderPath) {
      setActiveSubfolderPath(resolved.subfolderPath)
    }
    setStartupViewValidated(true)
  }, [
    startupViewValidated,
    settingsReady,
    snapshotState,
    data.folders,
    data.assets.length,
    subfolders,
    customFilters,
    categoryAlbums,
    hiddenSections,
    isLibrarySection,
    isPhoneOverview,
    visibleAssets.length,
    folderId,
    activeSubfolderPath,
    activeCustomFilterId,
    activeCategoryAlbumId,
    mediaFilters.size,
    aiOnly,
    dateFilter,
    section
  ])

  // Debounced gallery scroll position persistence
  useEffect(() => {
    const scroller = galleryScrollRef.current
    if (!scroller || !isLibrarySection || viewMode === 'wall3d') return
    const onScroll = () => {
      if (!settingsHydratedRef.current || !startupViewValidated) return
      lastScrollTopRef.current = Math.max(0, Math.round(scroller.scrollTop))
      if (scrollSaveTimerRef.current) window.clearTimeout(scrollSaveTimerRef.current)
      scrollSaveTimerRef.current = window.setTimeout(() => {
        scrollSaveTimerRef.current = null
        persistCurrentLayoutNow(lastScrollTopRef.current)
      }, 320)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (scrollSaveTimerRef.current) {
        window.clearTimeout(scrollSaveTimerRef.current)
        scrollSaveTimerRef.current = null
      }
    }
  }, [isLibrarySection, viewMode, startupPhase, startupViewValidated, persistCurrentLayoutNow])

  useEffect(() => {
    if (startupPhase === 'loading' || startupReported.current) return
    if (startupPhase === 'ready' && !startupViewValidated) return
    if (startupPhase === 'ready' && isLibrarySection && !isPhoneOverview && viewMode !== 'wall3d' &&
        visibleAssets.length > 0 && (!initialGalleryMounted || pendingRestoreScrollTop != null)) return
    startupReported.current = true
    void revealWorkbench(() => invoke('app:ready')).then(() => setWorkbenchVisible(true))
  }, [startupPhase, startupViewValidated, isLibrarySection, isPhoneOverview, viewMode, visibleAssets.length, initialGalleryMounted, pendingRestoreScrollTop])

  // Stable mediaPlayback object for CanvasGallery: strictly decoupled from audioCurrentTime/audioDuration ticks
  const galleryMediaPlayback = useMemo(() => ({
    audio: galleryAudioController,
    audioTime: audioTimeStore,
    videoPlayback,
    onToggleVideo: toggleGalleryVideo
  }), [galleryAudioController, audioTimeStore, videoPlayback, toggleGalleryVideo])

  // Stable callbacks for CanvasGallery so high-frequency playback/toast/drawer updates never pierce React.memo
  const layoutResetKeyRef = useRef(layoutResetKey)
  layoutResetKeyRef.current = layoutResetKey
  const toggleFavoriteRef = useRef(toggleFavorite)
  toggleFavoriteRef.current = toggleFavorite
  const openModalRef = useRef(openModal)
  openModalRef.current = openModal
  const handleCommitSlotMapRef = useRef(handleCommitSlotMap)
  handleCommitSlotMapRef.current = handleCommitSlotMap
  const copyTextWithToastRef = useRef(copyTextWithToast)
  copyTextWithToastRef.current = copyTextWithToast

  const handleGalleryDropOnOrb = useCallback((asset: Asset) => { void toggleFavoriteRef.current(asset) }, [])
  const handleGalleryQuickPlayAudio = useCallback((asset: Asset, ratio?: number) => {
    playGalleryAudioTrack(asset, ratio)
  }, [playGalleryAudioTrack])
  const handleGalleryExternalDragError = useCallback((msg: string) => { showToast(msg) }, [showToast])
  const handleGalleryMultiSelect = useCallback((paths: Set<string>) => {
    setSelectedPaths(paths)
    const first = Array.from(paths)[0]
    if (first) setSelectedPath(first)
  }, [])
  const galleryViewer = useRef(openAssetViewer)
  galleryViewer.current = openTarget === 'standalone' ? openAssetInStandaloneWindow : openAssetViewer
  const handleGalleryOpen = useCallback((a: Asset, rect?: { left: number; top: number; width: number; height: number }) => {
    if (a.kind === 'audio') {
      setSelectedPath(a.path)
      globalAudioRef.current.playTrack(a)
      setMusicStageOpen(true)
      return
    }
    void galleryViewer.current(a, rect)
  }, [])
  const handleGalleryFavorite = useCallback((a: Asset) => { void toggleFavoriteRef.current(a) }, [])
  function revealGalleryFile(target: Asset) {
    void invoke('revealAsset', { assetId: target.id }).catch(err =>
      showToast(ui("定位文件失败：{}", err instanceof Error ? err.message : String(err)))
    )
  }
  function addGalleryAssetToAlbum(target: Asset, albumId?: string) {
    if (albumId) { handleAddToCategory(albumId, [target]); return }
    setModalAnchor(lastAnchorRef.current)
    setCategoryAlbumName('')
    setCategoryAlbumModal({ mode: 'create', addAssetIds: [target.id] })
  }
  const handleGalleryContext = useCallback((x: number, y: number, asset: Asset) => {
    setStageMenu(undefined)
    setFolderMenu(undefined)
    setCustomFilterMenu(undefined)
    setCategoryAlbumMenu(undefined)
    setAssetMenu({ x, y, asset })
  }, [])
  const handleGalleryStageContextMenu = useCallback((x: number, y: number) => {
    setAssetMenu(undefined)
    setFolderMenu(undefined)
    setCustomFilterMenu(undefined)
    setCategoryAlbumMenu(undefined)
    setStageMenu({ x, y })
  }, [])
  const handleGalleryAddFolder = useCallback(() => { openModalRef.current('resource') }, [])
  const handleGalleryCommitSlotMap = useCallback((nextMap: BentoCommit) => {
    handleCommitSlotMapRef.current(layoutResetKeyRef.current, nextMap)
  }, [])
  const handleGalleryExitFocalEdit = useCallback(() => {
    setFocalEditAssetId(null)
    showToast(ui("已保存显示焦点"))
  }, [showToast])
  const handleGalleryCopyColor = useCallback((hex: string, label: string) => {
    void copyTextWithToastRef.current(hex, label)
  }, [])

  const handleGoHome = useCallback(() => navigateTo('all'), [navigateTo])
  const handleToggleTheme = useCallback(() => {
    void handleSetTheme(theme === 'dark' ? 'light' : 'dark')
  }, [handleSetTheme, theme])
  const handleWindowDrag = useCallback(() => invoke('windowDrag'), [])
  const handleWindowMinimize = useCallback(() => invoke('windowMinimize'), [])
  const handleWindowMaximize = useCallback(() => invoke('windowMaximize'), [])
  const handleWindowClose = useCallback(async () => {
    if (await prepareWindowClose()) await invoke('windowClose')
  }, [prepareWindowClose])

  return (
    <div
      ref={canvasStageRef}
      className={`cs-shell ${zenMode ? 'zen-mode' : ''} ${hasBackgroundMedia ? 'has-custom-bg' : ''} ${viewMode === 'wall3d' ? 'wall3d-mode' : ''}`}
      style={stageBgStyle}
    >
      {/* Mellow · Four-Color Ambient Dynamic Gradient Backdrop (yields cleanly to user custom wallpaper) */}
      <MellowGradientBackdrop
        active={geminiSkin === 'mellow'}
        theme={theme}
        hasCustomBg={hasBackgroundMedia}
        windowActive={windowActive && !viewer && !artLayout.active && !zenMode && motionConfig.speed !== 0}
        config={mellowConfig}
      />
      <ThemeAtmosphereLayer
        skin={geminiSkin}
        theme={theme}
        decor={themeDecor}
        windowActive={windowActive}
        hasAssets={isLibrarySection && visibleAssets.length > 0}
        hasCustomBg={hasBackgroundMedia}
        suspended={Boolean(artLayout.active || viewer || zenMode)}
        motionOff={motionConfig.speed === 0}
      />
      {/* Full-viewport custom image / video / preset background layer (auto-sleeps on blur/minimize/lightbox) */}
      <div style={{backgroundColor:solidColor}} data-solid={solidColor} className={`cs-custom-bg-layer ${hasBackgroundMedia ? 'active' : ''}`} aria-hidden="true">
        {isVideoBg && bgConfig.customUrl ? (
          <video
            crossOrigin="anonymous"
            ref={bgVideoRef}
            key={bgConfig.customUrl}
            className="cs-custom-bg-video"
            src={bgConfig.customUrl}
            autoPlay
            loop
            muted
            playsInline
          />
        ) : activeBgImage ? (
          <div ref={bgImgRef} className="cs-custom-bg-img" style={{ backgroundImage: activeBgImage }} />
        ) : null}
        {!solidColor && <div className="cs-custom-bg-scrim" />}
      </div>

      {/* Minimalist top titlebar with interactive clickable breadcrumb trail */}
      {!zenMode && viewMode !== 'wall3d' && (
        <CanvasTitleBar
          breadcrumb={breadcrumb}
          breadcrumbs={breadcrumbItems}
          itemCount={isLibrarySection ? visibleAssets.length : undefined}
          theme={theme}
          onHome={handleGoHome}
          onDrag={handleWindowDrag}
          onMinimize={handleWindowMinimize}
          onMaximize={handleWindowMaximize}
          onClose={handleWindowClose}
          onToggleTheme={handleToggleTheme}
          skin={geminiSkin}
          decorIntensity={themeDecor}
          onChangeDecorIntensity={handleChangeThemeDecor}
          onSelectSkin={handleSelectGeminiSkin}
        />
      )}

      {dedupeSeed !== undefined && <Dedupe key={dedupeSeed} seed={dedupeSeed} onTrashed={syncTrashedPaths} assets={indexedAssetsByPath} excluded={privateAssetIds}
        suspended={viewingLocation||!!(deleteFileTarget||cutout||forge||viewer||categoryAlbumModal||confirmDialog||editorSession||videoStudioState.open||modal!=='none')}
        menuOpen={!!assetMenu?.result} dismissMenu={()=>setAssetMenu(undefined)}
        menu={(x,y,asset)=>setAssetMenu({x,y,asset,result:true})}
        preview={asset=>{setAssetMenu(undefined);handleGalleryOpen(asset)}} toast={toast}
        close={()=>{setDedupeSeed(undefined);setViewingLocation(false);setAssetMenu(undefined)}}/>}
      {viewingLocation&&dedupeSeed!==undefined&&<div className="ir-dd-return">
        <button className="cs-icon-btn" onClick={()=>setViewingLocation(false)}><ReturnToSearch size={14}/>{ui('返回结果')}</button>
        <button className="cs-icon-btn" aria-label={ui('关闭')} onClick={()=>{setDedupeSeed(undefined);setViewingLocation(false)}}><DismissSearch size={14}/></button>
      </div>}
      {cutout&&<CutoutDialog asset={cutout} onClose={()=>setCutout(undefined)}/>}
      {/* Main 3-column elastic workspace */}
      <div
        className={artLayout.active ? 'cs-workspace is-art-workspace' : 'cs-workspace'}
        style={artLayout.active ? ({ '--size-sidebar': `${artLayout.leftWidth}px`, '--size-inspector': `${artLayout.rightWidth}px` } as CSSProperties) : undefined}
      >
        <DrawerShell side="left" open={effectiveSidebarOpen}>
        <SidebarDrawer
          skin={geminiSkin}
          themeDecor={themeDecor}
          windowActive={windowActive}
          motionOff={motionConfig.speed === 0}
          open={effectiveSidebarOpen}
          artMode={artLayout.active}
          backdropImage={activeBgImage}
          nav={navItems}
          hiddenSections={hiddenSections}
          customFilters={customFilters}
          activeCustomFilterId={activeCustomFilterId}
          categoryAlbums={categoryAlbums}
          categoryAlbumCounts={categoryAlbumCounts}
          activeCategoryAlbumId={activeCategoryAlbumId}
          section={section}
          folderId={folderId}
          activeSubfolderPath={activeSubfolderPath}
          folders={adjustedFolders}
          phoneFolderIds={phoneFolderIds}
          onPhoneImport={() => setPhoneImportOpen(true)}
          subfolders={subfolders}
          mutedFolderPaths={mutedFolderPaths}
          appMenuOpen={appMenuOpen}
          onToggleAppMenu={() => setAppMenuOpen(o => !o)}
          onCloseAppMenu={() => setAppMenuOpen(false)}
          onNavigate={requestSidebarNavigation}
          onSelectFolder={(id, subPath) => {
            if (subPath?.startsWith('phone:') && viewMode !== 'masonry') handleSetViewMode('masonry')
            const linked = folderIndex.byId.get(id)?.linkedFolderId
            navigateTo(linked != null && phoneFolderIds.has(linked) ? 'phone' : 'all', id, subPath, undefined, undefined)
          }}
          onToggleMuteFolderPath={toggleMuteFolderPath}
          onFolderContext={(x, y, node) => {
            setAssetMenu(undefined)
            setCustomFilterMenu(undefined)
            setCategoryAlbumMenu(undefined)
            setFolderMenu({ x, y, node })
          }}
          onToggleHideSection={key => {
            if (key === 'all') return
            if (key === 'private' && !hiddenSections.has(key)) {
              if (section === 'private') navigateTo('all')
              setFolderPrivateExpanded(false)
              setBannerPopover(null)
            }
            setHiddenSections(prev => {
              const next = new Set(prev)
              if (next.has(key)) next.delete(key)
              else next.add(key)
              return next
            })
          }}
          onResetDefaultSections={group => {
            const keys = group === 'library' ? LIBRARY_SECTION_KEYS : AI_SECTION_KEYS
            setHiddenSections(prev => {
              const next = new Set(prev)
              keys.forEach(k => next.delete(k))
              return next
            })
            showToast(group === 'library' ? ui("已恢复资源库默认分组") : ui("已恢复 AI 创作库默认分组"))
          }}
          onAddCustomFilter={group => {
            setModalAnchor(lastAnchorRef.current)
            setCfName('')
            setCfTagQuery('')
            setCfKinds(new Set())
            setCfAiOnly(group === 'ai')
            setCustomFilterModal({ mode: 'create', group })
          }}
          onSelectCustomFilter={f => navigateTo('all', undefined, undefined, f.id, undefined)}
          onCustomFilterContext={(x, y, filter) => {
            setAssetMenu(undefined)
            setFolderMenu(undefined)
            setCategoryAlbumMenu(undefined)
            setCustomFilterMenu({ x, y, filter })
          }}
          onAddCategoryAlbum={openAlbumCreator}
          onSmartMusic={() => { navigateTo('music'); setSmartOpen(true) }}
          smartMusic={smartMusic}
          onAddMusicGroup={openMusicGroupCreator}
          onAddMediaCategory={openCategoryCreator}
          collapsedCategoryIds={collapsedCategoryIds}
          onToggleCategoryCollapsed={toggleCategoryCollapsed}
          onSelectCategoryAlbum={selectCategory}
          onCategoryAlbumContext={(x, y, album) => {
            setAssetMenu(undefined)
            setFolderMenu(undefined)
            setCustomFilterMenu(undefined)
            setCategoryAlbumMenu({ x, y, album })
          }}
          onAddResource={handleAddResourceClick}
          onAddCollection={() => openModal('collection')}
          onSnap={()=>void invoke('snapAction',{action:'home'}).catch(e=>showToast(e.message))}
          onForge={forge?undefined:()=>setForge({assets:[],compress:false})}
          onOpenCutout={()=>{
            const asset=selectedAssetList.find(a => !privateAssetIds.has(a.id) && galleryEditors.openPrism(a))
            if(asset)setCutout(asset)
            else void invoke<Asset|null>('imageEditorPickLocalFile').then(a=>{if(a)setCutout(a)}).catch(e=>showToast(String(e)))
          }}
          onOpenImageStudio={() => openInPrism(editorCandidate('openPrism', selectedAssetList, visibleAssets, privateAssetIds))}
          onOpenVideoStudio={() => openInCut(editorCandidate('openCut', selectedAssetList, visibleAssets, privateAssetIds))}
          onOpenSettings={() => openModal('settings')}
          onDedupe={() => {setViewingLocation(false);setDedupeSeed(0)}}
          onOpenAbout={() => openModal('about')}
          onRandomBrowse={() => {
            if (!visibleAssets.length) return
            const pick = visibleAssets[Math.floor(Math.random() * visibleAssets.length)]
            selectAsset(pick)
            showToast(ui("随机漫游到「{}」", pick.name))
          }}
          onClose={() => (artLayout.active ? setArtLeftOpen(false) : setSidebarOpen(false))}
        />
        </DrawerShell>

        {/* Left Drawer Edge Wake Handle (minimalist amber vertical pill) */}
        {!effectiveSidebarOpen && !zenMode && !artLayout.immersed && viewMode !== 'wall3d' && (
          <div
            className="cs-edge-wake left"
            role="button"
            tabIndex={0}
            aria-label={artLayout.active ? ui("展开左侧画页抽屉") : ui("展开左侧导航")}
            title={artLayout.active ? ui("展开左侧画页抽屉 ([)") : ui("展开左侧导航 ([)")}
            onClick={() => (artLayout.active ? setArtLeftOpen(true) : setSidebarOpen(true))}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') (artLayout.active ? setArtLeftOpen(true) : setSidebarOpen(true)) }}
          >
            <span className="cs-edge-wake-pill" aria-hidden="true" />
          </div>
        )}

        {/* Center Adaptive Canvas Stage */}
        <main className="cs-stage">
          {!smartMusic && !zenMode && viewMode !== 'wall3d' && section !== 'notebook' && (
            <FloatingToolbar
              searchRef={searchRef}
              orbRef={orbRef}
              orbDropActive={orbDropActive}
              collapsed={toolbarCollapsed}
              toolbarPosition={toolbarPosition} onBarMove={setToolbarPosition}
              onSetCollapsed={setToolbarCollapsed}
              search={search}
              previousDisabled={historyIdx <= 0}
              nextDisabled={historyIdx >= history.length - 1}
              showLibraryControls={isLibrarySection && !isPhoneOverview}
              phoneOverview={isPhoneOverview}
              aiOnly={aiOnly}
              mediaFilters={mediaFilters}
              sortMode={effectiveSortMode}
              sortDirection={effectiveSortDirection}
              sortLabel={SORT_LABELS[effectiveSortMode]}
              viewMode={viewMode}
              showCaptions={showCaptions}
              scale={scale}
              rescanning={rescanning}
              inspectorOpen={effectiveInspectorOpen}
              sidebarOpen={effectiveSidebarOpen}
              canArrange={isLibrarySection && !isPhoneOverview && viewMode === 'masonry' && visibleAssets.length > 0}
              onArrange={arrangeGallery}
              extraBadges={
                isLibrarySection && (
                  Boolean(dateFilter) ||
                  (folderId != null && (rootSubfoldersForFolder.length > 0 || Boolean(activeSubfolderPath))) ||
                  folderPrivateAssets.length > 0
                ) ? (
                  <div className="cs-toolbar-badges" onClick={e => e.stopPropagation()}>
                    {dateFilter && (
                      <button
                        type="button"
                        className="cs-toolbar-badge-btn active cs-date-filter-chip"
                        data-tip={ui("点击取消时间段筛选")}
                        onClick={() => setDateFilter(null)}
                      >
                        <Calendar size={12} />
                        <span className="cs-num">{dateFilter.label}</span>
                        <X size={11} />
                      </button>
                    )}
                    {folderId != null && (rootSubfoldersForFolder.length > 0 || activeSubfolderPath) && (
                      <button
                        type="button"
                        className={`cs-toolbar-badge-btn ${bannerPopover === 'subfolders' || Boolean(activeSubfolderPath) ? 'active' : ''}`}
                        data-tip={ui("子目录快速切换")}
                        aria-expanded={bannerPopover === 'subfolders'}
                        onClick={e => {
                          bannerAnchor.current = e.currentTarget
                          setBannerPopover(curr => curr === 'subfolders' ? null : 'subfolders')
                        }}
                      >
                        <FolderOpen size={13} />
                        <span className="cs-num">{rootSubfoldersForFolder.length}</span>
                      </button>
                    )}
                    {folderPrivateAssets.length > 0 && (
                      <button
                        type="button"
                        className={`cs-toolbar-badge-btn ${bannerPopover === 'private' ? 'active' : ''}`}
                        data-tip={ui("私密相册")} aria-label={ui("私密相册")}
                        aria-expanded={bannerPopover === 'private'}
                        onClick={e => {
                          bannerAnchor.current = e.currentTarget
                          if (bannerPopover === 'private') setBannerPopover(null)
                          else confirmPrivate(() => setBannerPopover('private'))
                        }}
                      >
                        <EyeOff size={13} />
                      </button>
                    )}
                  </div>
                ) : null
              }
              onToggleSidebar={() => setSidebarOpen(o => !o)}
              onPrevious={goBack}
              onNext={goForward}
              onSearchChange={setSearch}
              onToggleAiOnly={() => setAiOnly(v => !v)}
              onToggleMediaFilter={toggleMediaFilter}
              onSelectSortMode={selectSortMode}
              onSelectSortDirection={selectSortDirection}
              onSetViewMode={handleSetViewMode}
              onToggleCaptions={() => setShowCaptions(v => !v)}
              onScaleChange={handleScaleChange}
              onRescan={() => void handleRescan()}
              onRefresh={() => void reload(false, true).then(ok => { if (ok) showToast(ui("已刷新素材库")) })}
              onToggleInspector={() => setInspectorOpen(o => !o)}
              onAddResource={handleAddResourceClick}
            />
          )}

          {/* Floating Popover for Compact Subfolder Switcher / Private Hidden Notice (zero layout space consumed) */}
          {!zenMode && viewMode !== 'wall3d' && bannerPopover === 'subfolders' && isLibrarySection && folderId != null && (
            <BannerPopover anchor={bannerAnchor.current} onDismiss={dismissBannerPopover}>
              <div className="cs-banner-popover-head">
                <span>{ui("子目录快速切换")}</span>
                <button
                  type="button"
                  className="cs-mini-action"
                  onClick={() => {
                    setTopBannersCollapsed(c => !c)
                    setBannerPopover(null)
                  }}
                >
                  {topBannersCollapsed ? ui("展开固定到顶部") : ui("收起为顶栏徽标")}
                </button>
              </div>
              <div className="cs-banner-popover-pills">
                <button
                  type="button"
                  className={`cs-subfolder-pill ${!activeSubfolderPath ? 'active' : ''}`}
                  onClick={() => {
                    navigateTo('all', folderId, undefined, undefined)
                    setBannerPopover(null)
                  }}
                >
                  {ui("全部 (")}{activeFolderNode?.name ?? ui("当前目录")})
                </button>
                {quickBarSubfolders.map(sub => {
                  const key = normalizePath(sub.path)
                  const isActive = activeSubfolderPath ? normalizePath(activeSubfolderPath) === key : false
                  const isMuted = mutedFolderPaths.has(key)
                  return (
                    <div
                      key={sub.id}
                      className={`cs-subfolder-pill ${isActive ? 'active' : ''} ${isMuted ? 'muted' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        navigateTo('all', folderId, sub.path, undefined)
                        setBannerPopover(null)
                      }}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { navigateTo('all', folderId, sub.path, undefined); setBannerPopover(null) } }}
                    >
                      <span>{sub.name}</span>
                      <span style={{ opacity: 0.68 }}>{sub.totalCount}</span>
                      <button
                        type="button"
                        className="cs-subfolder-pill-eye"
                        data-tip={isMuted ? ui("恢复在父级汇总显示") : ui("从父级汇总静默隐藏")}
                        onClick={e => {
                          e.stopPropagation()
                          toggleMuteFolderPath(sub.path)
                        }}
                      >
                        {isMuted ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                    </div>
                  )
                })}
              </div>
            </BannerPopover>
          )}

          {!zenMode && viewMode !== 'wall3d' && bannerPopover === 'private' && isLibrarySection && folderPrivateAssets.length > 0 && (
            <BannerPopover anchor={bannerAnchor.current} onDismiss={dismissBannerPopover}>
              <div className="cs-banner-popover-head">
                <span>{ui("已隐藏")} {folderPrivateAssets.length} {ui("项到私密相册")}</span>
                <button
                  type="button"
                  className="cs-mini-action"
                  onClick={() => {
                    setTopBannersCollapsed(c => !c)
                    setBannerPopover(null)
                  }}
                >
                  {topBannersCollapsed ? ui("展开固定到顶部") : ui("收起为顶栏徽标")}
                </button>
              </div>
              <div className="cs-private-inline-list" style={{ borderTop: 0, padding: '4px 0 0' }}>
                {privatePreviews.map(({ item, src }) => (
                  <div key={item.id} className="cs-private-inline-item">
                    {src && <img src={src} alt={item.name} />}
                    <span style={{ cursor: 'pointer' }} onClick={() => { setBannerPopover(null); void openAssetViewer(item) }}>
                      {item.name}
                    </span>
                    <button
                      type="button"
                      className="cs-mini-action"
                      data-tip={ui("取消隐藏并恢复到此文件夹")}
                      onClick={() => togglePrivateAsset(item)}
                    >
                      <Eye size={11} />{ui("恢复")}
                    </button>
                  </div>
                ))}
              </div>
            </BannerPopover>
          )}

          {/* Content Area */}
          {startupPhase !== 'ready' ? (
            <div className="cs-state-box" role={startupPhase === 'error' ? 'alert' : 'status'}>
              {startupPhase === 'loading' && (
                <div className="cs-startup-emblem" aria-hidden="true">
                  <svg className="cs-startup-icon" viewBox="0 0 36 36" fill="none">
                    <rect
                      className="cs-startup-frame-outer"
                      x="4.5" y="4.5" width="27" height="27" rx="7.5"
                      stroke="currentColor" strokeWidth="1.45"
                    />
                    <circle className="cs-startup-core-dot" cx="23.5" cy="23.5" r="3.1" />
                  </svg>
                </div>
              )}
              <h2>{startupPhase === 'loading' ? ui("正在加载素材库…") : ui("素材库加载失败")}</h2>
              {startupPhase === 'error' && (
                <button type="button" className="cs-primary-btn" onClick={() => {
                  setSnapshotState('loading')
                  void reload()
                }}>{ui("重试")}</button>
              )}
            </div>
          ) : isPhoneOverview ? (
            <div className={`cs-canvas-scroll ${toolbarCollapsed ? 'toolbar-collapsed' : ''} ${effectiveInspectorOpen && inspectorPinned ? 'inspector-docked' : ''}`} ref={galleryScrollRef}>
              <PhoneAlbumWall
                albums={phoneAlbums}
                muted={mutedFolderPaths}
                onToggle={toggleMuteFolderPath}
                assets={visibleAssets}
                scale={scale}
                listView={viewMode === 'list'}
                order={phoneAlbumOrder}
                onReorder={ids => {
                  const order = { ids }
                  setPhoneAlbumOrder(ids)
                  safeSetJson(PHONE_ALBUM_ORDER_STORAGE_KEY, order)
                  saveHostUiSettings({ phoneAlbumOrderV1: order })
                  void flushHostUiSettings().catch(() => showToast(ui("相册顺序保存失败，请重试。")))
                }}
                onImport={() => setPhoneImportOpen(true)}
                onOpen={album => {
                  if (viewMode !== 'masonry') handleSetViewMode('masonry')
                  navigateTo('phone', album.workspaceNodeId, album.path)
                }}
                onContext={(x, y, album) => setPhoneAlbumMenu({ x, y, album })}
              />
            </div>
          ) : section === 'notebook' ? (
            <NotebookWorkspace
              imageAssets={notebookImageAssets}
              folders={adjustedFolders}
              subfolders={data.subfolders}
              categoryAlbums={categoryAlbums}
              recentAssetPaths={notebookRecentPathSet}
              assetNotes={assetNotes}
              selectedGalleryAsset={effectiveSelectedDetail}
              onPreviewAsset={a => void openAssetViewer(a)}
              onShowToast={showToast}
            />
          ) : !smartMusic && isLibrarySection && viewMode === 'wall3d' && !activePhoneAlbum ? (
            <PhotoWall3D
              wallControlsExpanded={wallControlsExpanded}
              onWallControlsExpandedChange={changeWallControls}
              wallEffects={wallEffects}
              onWallEffectsChange={changeWallEffects}
              audioCovers={playbackCovers}
              audioMetadata={audioMetadataMap}
              requestMetadata={requestTrackMetadata}
              onContext={handleGalleryContext}
              motionOff={motionConfig.speed === 0}
              viewerActive={standaloneViewerOpen || !!viewer}
              blocked={!!(assetMenu || viewer || standaloneViewerOpen || editorSession || modal !== 'none' || confirmDialog || deleteFileTarget || dedupeSeed !== undefined)}
              background={{image:activeBgImage, color:solidColor, video:isVideoBg ? bgConfig.customUrl : undefined, dark:theme==='dark'}}
              assets={visibleAssets}
              breadcrumb={breadcrumb}
              sections={WALL_SECTIONS}
              folders={adjustedFolders}
              activeSection={section}
              activeFolderId={folderId}
              cardSizes={cardSizes}
              mediaDims={mediaDims}
              onUpdateCardSize={handleUpdateCardSize}
              onSelectSection={s => navigateTo(s, undefined, undefined, undefined)}
              onSelectFolder={id => navigateTo('all', id, undefined, undefined)}
              onExitWall={() => handleSetViewMode('masonry')}
              onToggleFavorite={a => void toggleFavorite(a)}
              onInspectAsset={a => {
                selectAsset(a)
                handleSetViewMode('masonry')
                setInspectorOpen(true)
              }}
              onOpenViewer={handleGalleryOpen}
              onOpenPrism={openInPrism}
              canOpenPrism={galleryEditors.openPrism}
              onRevealAsset={a => void invoke('revealAsset', { assetId: a.id }).catch(() => {})}
              onSetBackground={a => setAssetAsBackground(a)}
            />
          ) : (
            <div
              ref={galleryScrollRef}
              data-import-zone={section!=='trash'&&section!=='private'}
              onPointerMoveCapture={hotkeys.bindings.radial && hotkeys.radial?.enabled !== false ? event => {
                radialCursor.current.x = event.clientX
                radialCursor.current.y = event.clientY
              } : undefined}
              onPointerLeave={() => { radialCursor.current.x = -1 }}
              onPointerDownCapture={event => { if (event.button === 1) radialRef.current?.press(event) }}
              onAuxClickCapture={event => { if (event.button === 1) radialRef.current?.aux(event) }}
              className={`cs-canvas-scroll ${toolbarCollapsed ? 'toolbar-collapsed' : ''} ${effectiveInspectorOpen && inspectorPinned ? 'inspector-docked' : ''}`}
              onClick={e => {
                if (e.target === e.currentTarget && selectedPaths.size > 1) {
                  setSelectedPaths(new Set())
                }
              }}
            >
              {section === 'phone' && folderId != null && (
                <div className="cs-phone-breadcrumb">
                  <button className="cs-ghost-btn" onClick={() => navigateTo('phone')}>← Phone</button>
                  {activePhoneAlbum && <span title={activePhoneAlbum.remotePath}>/ {activePhoneAlbum.name}</span>}
                </div>
              )}
              {/* Subfolder quick-switch frosted pill strip (completely removed from flow when collapsed) */}
              {!activePhoneAlbum && !topBannersCollapsed && isLibrarySection && folderId != null && (rootSubfoldersForFolder.length > 0 || activeSubfolderPath) && (
                <div className="cs-subfolder-bar">
                  <button
                    type="button"
                    className="cs-icon-btn"
                    style={{ width: 22, height: 22 }}
                    data-tip={subfolderBarOpen ? ui("折叠子目录项") : ui("展开子目录项")}
                    onClick={() => setSubfolderBarOpen(o => !o)}
                  >
                    {subfolderBarOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                  <button
                    type="button"
                    className={`cs-subfolder-pill ${!activeSubfolderPath ? 'active' : ''}`}
                    onClick={() => navigateTo('all', folderId, undefined, undefined)}
                  >
                    {ui("全部 (")}{activeFolderNode?.name ?? ui("当前目录")})
                  </button>
                  {subfolderBarOpen && quickBarSubfolders.map(sub => {
                    const key = normalizePath(sub.path)
                    const isActive = activeSubfolderPath ? normalizePath(activeSubfolderPath) === key : false
                    const isMuted = mutedFolderPaths.has(key)
                    return (
                      <div
                        key={sub.id}
                        className={`cs-subfolder-pill ${isActive ? 'active' : ''} ${isMuted ? 'muted' : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigateTo('all', folderId, sub.path, undefined)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') navigateTo('all', folderId, sub.path, undefined) }}
                      >
                        <span>{sub.name}</span>
                        <span style={{ opacity: 0.68 }}>{sub.totalCount}</span>
                        <button
                          type="button"
                          className="cs-subfolder-pill-eye"
                          data-tip={isMuted ? ui("恢复在父级汇总显示") : ui("从父级汇总静默隐藏")}
                          onClick={e => {
                            e.stopPropagation()
                            toggleMuteFolderPath(sub.path)
                          }}
                        >
                          {isMuted ? <EyeOff size={11} /> : <Eye size={11} />}
                        </button>
                      </div>
                    )
                  })}
                  <button
                    type="button"
                    className="cs-mini-action"
                    style={{ marginLeft: 'auto' }}
                    data-tip={ui("收起横栏以释放画廊空间")}
                    onClick={() => setTopBannersCollapsed(true)}
                  >
                    <X size={11} />{ui("收起")}
                  </button>
                </div>
              )}

              {/* Collapsible private-hidden assets notice inside folder view (completely removed from flow when collapsed) */}
              {!topBannersCollapsed && isLibrarySection && folderPrivateAssets.length > 0 && (
                <div className="cs-private-banner">
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="cs-private-banner-head"
                      onClick={() => folderPrivateExpanded ? setFolderPrivateExpanded(false) : confirmPrivate(() => setFolderPrivateExpanded(true))}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <EyeOff size={13} />
                        {ui("私密相册")} · {folderPrivateExpanded ? ui("点击折叠") : ui("点击展开查看")}
                      </span>
                      {folderPrivateExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                    <button
                      type="button"
                      className="cs-mini-action"
                      style={{ marginRight: 8, flexShrink: 0 }}
                      data-tip={ui("收起横栏至顶栏小图标")}
                      onClick={() => setTopBannersCollapsed(true)}
                    >
                      <X size={11} />{ui("收起")}
                    </button>
                  </div>
                  {folderPrivateExpanded && (
                    <div className="cs-private-inline-list">
                      {privatePreviews.map(({ item, src }) => (
                        <div key={item.id} className="cs-private-inline-item">
                          {src && <img src={src} alt={item.name} />}
                          <span style={{ cursor: 'pointer' }} onClick={() => void openAssetViewer(item)}>
                            {item.name}
                          </span>
                          <button
                            type="button"
                            className="cs-mini-action"
                            data-tip={ui("取消隐藏并恢复到此文件夹")}
                            onClick={() => togglePrivateAsset(item)}
                          >
                            <Eye size={11} />{ui("恢复")}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {smartMusic ? (
                <MusicCollections assets={musicAssets} meta={audioMetadataMap} covers={audioCovers}
                  groups={categoryAlbums} library={coverLibrary} onSave={handleUpdateAudioMetadata}
                  onPlay={(queue,track,expand) => {
                    setCustomAudioQueue(queue)
                    if (!expand || !audioTrack || !queue.some(a=>a.id===audioTrack.id)) playAudioTrack(track,0)
                    if (expand) setMusicStageOpen(true)
                  }}/>
              ) : isLibrarySection ? (
                <CanvasGallery
                  sortMode={effectiveSortMode}
                  sortDirection={effectiveSortDirection}
                  onSelectSortMode={selectSortMode}
                  onSelectSortDirection={selectSortDirection}
                  geminiSkin={geminiSkin}
                  theme={theme}
                  themeDecor={themeDecor}
                  motionOff={!windowActive || motionConfig.speed === 0}
                  assets={visibleAssets}
                  viewKey={viewKey}
                  layoutResetKey={layoutResetKey}
                  selectedPath={selectedPath}
                  selectedPaths={selectedPaths}
                  listView={viewMode === 'list'}
                  showCaptions={showCaptions}
                  cardDisplay={cardDisplay}
                  scale={scale}
                  section={section}
                  allowInternalReorder={effectiveSortMode === 'custom'}
                  manualSlots={bento.manual?.[layoutResetKey]}
                  zenMode={zenMode}
                  cardSizes={legacyCardSizes}
                  savedSlotMap={slotMapsByScope[layoutResetKey]}
                  bentoSizes={bento.sizes}
                  bentoScope={bento.scopes[layoutResetKey]}
                  sizeEdit={sizeEdit}
                  mediaDims={mediaDims}
                  audioCovers={playbackCovers}
                  audioMetadata={audioMetadataMap}
                  onRequestAudioMetadata={requestTrackMetadata}
                  playingAudioPath={audioTrack?.path}
                  audioPlaying={audioPlaying}
                  mediaPlayback={galleryMediaPlayback}
                  inlineVideoPath={inlineVideoAsset?.path ?? null}
                  inlineVideoPlaying={inlineVideoPlaying}
                  userPausedVideos={userPausedVideos}
                  onBindInlineVideoMount={bindInlineVideoMount}
                  scrollContainerRef={galleryScrollRef}
                  orbRef={orbRef}
                  toolbarCollapsed={toolbarCollapsed}
                  onOrbDropActiveChange={setOrbDropActive}
                  onDropOnOrb={handleGalleryDropOnOrb}
                  onDropImageOnAudio={handleDropImageOnAudio}
                  onQuickPlayAudio={handleGalleryQuickPlayAudio}
                  onPlayInlineVideo={playInlineVideo}
                  onReportMediaDims={handleReportMediaDims}
                  onExternalDragError={handleGalleryExternalDragError}
                  onSelect={selectAsset}
                  onMultiSelect={handleGalleryMultiSelect}
                  onOpen={handleGalleryOpen}
                  onMiddleClickOpen={openAssetWithSystemDefault}
                  onFavorite={handleGalleryFavorite}
                  onContext={handleGalleryContext}
                  onStageContextMenu={handleGalleryStageContextMenu}
                  arrangeGeneration={arrangeGeneration}
                  refreshGeneration={refreshGeneration}
                  sidebarOpen={effectiveSidebarOpen}
                  inspectorDocked={effectiveInspectorOpen && inspectorPinned}
                  inspectorOpen={effectiveInspectorOpen}
                  onInitialCardsMounted={markInitialGalleryMounted}
                  initialScrollTop={pendingRestoreScrollTop}
                  onInitialScrollRestored={handleInitialScrollRestored}
                  onAddFolder={handleGalleryAddFolder}
                  onCommitSlotMap={handleGalleryCommitSlotMap}
                  focalPoints={focalPoints}
                  focalEditAssetId={focalEditAssetId}
                  onUpdateFocalPoint={handleUpdateFocalPoint}
                  onExitFocalEdit={handleGalleryExitFocalEdit}
                  assetNotes={assetNotes}
                  onUpdateAssetNote={handleUpdateAssetNote}
                  onCopyColor={handleGalleryCopyColor}
                  cardFitModes={cardFitModes}
                  onGridChange={galleryGridSource.publish}
                  viewportAssetReader={viewportAssetReader}
                  locateRequest={locateRequest}
                  onLocateHandled={handleLocateHandled}
                />
              ) : section === 'prompt' ? (
                <PromptLibraryView
                  prompts={data.prompts}
                  groups={data.promptGroups}
                  activeGroupId={promptGroupId}
                  onSelectGroup={setPromptGroupId}
                  onCreateGroup={() => openModal('promptGroup')}
                  onCreatePrompt={() => openModal('prompt')}
                  onCopy={p => void copyTextWithToast(p.prompt, ui("提示词「{}」", p.title))}
                  onEdit={p => openModal('prompt', p)}
                  onDelete={p => {
                    setModalAnchor(lastAnchorRef.current)
                    setConfirmDialog({
                      title: ui("删除提示词「{}」？", p.title),
                      description: ui("该提示词将从提示词库中永久移除。"),
                      confirmLabel: ui("确认删除"),
                      danger: true,
                      onConfirm: async () => {
                        await invoke('deletePrompt', { id: p.id })
                        await reload(true)
                        showToast(ui("已删除提示词「{}」", p.title))
                      }
                    })
                  }}
                />
              ) : section === 'workflow' ? (
                <AssetCatalogView
                  title={ui("工作流库")}
                  subtitle={ui("集中管理导入与从成图反解的 ComfyUI 工作流 JSON。")}
                  icon={<FileCode2 size={28} />}
                  items={data.workflows.map(w => ({
                    title: w.name,
                    sub: ui("{} 字符", w.json.length.toLocaleString()),
                    badge: 'JSON'
                  }))}
                />
              ) : section === 'lora' ? (
                <AssetCatalogView
                  title={ui("LoRA 模型库")}
                  subtitle={ui("已索引的本地 LoRA 权重文件，支持从 Inspector 参数反查。")}
                  icon={<Sliders size={28} />}
                  items={loraModels.map(m => ({
                    title: m.name,
                    sub: [formatBytes(m.sizeBytes), m.baseModel, m.category].filter(Boolean).join(' · '),
                    badge: (m.kind || 'LORA').toUpperCase()
                  }))}
                />
              ) : (
                <AssetCatalogView
                  title={ui("基础模型库")}
                  subtitle={ui("已索引的 Checkpoint、UNET、CLIP 与 VAE 模型资产。")}
                  icon={<Box size={28} />}
                  items={baseModels.map(m => ({
                    title: m.name,
                    sub: [formatBytes(m.sizeBytes), m.baseModel, m.category].filter(Boolean).join(' · '),
                    badge: (m.kind || 'MODEL').toUpperCase()
                  }))}
                />
              )}
            </div>
          )}

          {/* Inset floating custom scrollbar (clear of 5 DIP window edge & drawer wake zone) + floating date bubble */}
          {startupPhase === 'ready' && section !== 'notebook' && !(isLibrarySection && viewMode === 'wall3d' && !activePhoneAlbum) && (
            <GalleryScrollOverlay
              scrollContainerRef={galleryScrollRef}
              viewportAssetReader={viewportAssetReader}
              toolbarCollapsed={toolbarCollapsed}
              zenMode={zenMode}
              rightDrawerDocked={effectiveInspectorOpen && inspectorPinned}
              showDateBubble={!smartMusic && isLibrarySection && !isPhoneOverview}
              contentKey={`${viewKey}:${isPhoneOverview ? 'phone-wall' : viewMode}:${visibleAssets.length}`}
            />
          )}

          {/* NetEase-style minimalist frosted glass FAB: locate currently inspected asset */}
          {!smartMusic && startupPhase === 'ready' && isLibrarySection && viewMode !== 'wall3d' && !zenMode && (
            <button
              type="button"
              className={`cs-locate-fab ${effectiveSelectedDetail ? 'visible' : ''} ${effectiveInspectorOpen && inspectorPinned ? 'docked' : 'undocked'} ${effectiveInspectorOpen && !inspectorPinned ? 'avoid-overlay-inspector' : ''}`}
              data-locate-fab="true"
              title={ui("定位当前检视素材")}
              aria-label={ui("定位当前检视素材")}
              data-tip={ui("定位当前检视素材")}
              disabled={!effectiveSelectedDetail}
              tabIndex={effectiveSelectedDetail ? 0 : -1}
              onClick={handleLocateSelectedAsset}
            >
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
                <circle cx="10" cy="10" r="5.5" stroke="currentColor" strokeWidth="1.45" />
                <circle cx="10" cy="10" r="1.65" fill="var(--accent)" />
                <path d="M10 2.2V4.5M10 15.5V17.8M2.2 10H4.5M15.5 10H17.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
              </svg>
            </button>
          )}

          {/* Multi-selection floating batch action bar */}
          {isLibrarySection && viewMode !== 'wall3d' && (
            <div className={`cs-batch-bar ${selectedPaths.size > 1 ? 'visible' : ''}`}>
              <span className="cs-batch-count">{ui("已选中")} {selectedPaths.size} {ui("项")}</span>
              <button className="cs-ghost-btn" onClick={() => void handleBatchFavorite()}>
                <Heart size={13} />{ui("批量收藏")}
              </button>
              <button
                className="cs-ghost-btn"
                onClick={() => {
                  setModalAnchor(lastAnchorRef.current)
                  setBatchTagText('')
                  setBatchTagOpen(true)
                }}
              >
                <Tag size={13} />{ui("批量标签")}
              </button>
              <button
                className="cs-ghost-btn"
                onClick={e => {
                  e.stopPropagation()
                  const rect = e.currentTarget.getBoundingClientRect()
                  const firstAsset = selectedAssetList[0]
                  if (firstAsset) setAssetMenu({ x: rect.left, y: rect.top - 8, asset: firstAsset })
                }}
              >
                <FolderHeart size={13} />{ui("添加到分类相册")}
              </button>
              <button className="cs-ghost-btn" style={{ color: 'var(--semantic-danger)' }} onClick={handleBatchTrash}>
                <Trash2 size={13} />{ui("批量移至回收站")}
              </button>
              <button className="cs-ghost-btn" style={{ color: 'var(--semantic-danger)' }} onClick={handleBatchDeleteFiles}>
                <Trash2 size={13} />{ui("彻底删除本地文件")}
              </button>
              <button className="cs-icon-btn" title={ui("取消多选 (Esc)")} onClick={() => setSelectedPaths(new Set())}>
                <X size={14} />
              </button>
            </div>
          )}

          {/* Centered Compact Floating Pill Media Player (Dynamic-Island aesthetic) */}
          <FloatingPillMediaPlayer
            state={pillPlayerState}
            boundsRef={galleryScrollRef}
            windowActive={windowActive && !musicStageOpen}
            layout={floatingPillLayout}
            onLayoutChange={setFloatingPillLayout}
          />

          {arrangeUndo && (
            <div className="cs-gallery-arrange-toast" role="status">
              <span>{ui("已整理画廊")}</span>
              <button className="cs-ghost-btn" type="button" onClick={undoGalleryArrange}>{ui("撤销")}</button>
            </div>
          )}

          {zenMode && <ZenControls onExit={() => setZenMode(false)} onDrag={handleWindowDrag} />}
        </main>

        {/* Right Inspector Edge Wake Handle */}
        {!effectiveInspectorOpen && !zenMode && !artLayout.immersed && viewMode !== 'wall3d' && (
          <div
            className="cs-edge-wake right"
            role="button"
            tabIndex={0}
            aria-label={artLayout.active ? ui("展开右侧绘画抽屉") : ui("展开右侧检视器")}
            title={artLayout.active ? ui("展开右侧绘画抽屉 (])") : ui("展开右侧检视器 (])")}
            onClick={() => (artLayout.active ? setArtRightOpen(true) : setInspectorOpen(true))}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') (artLayout.active ? setArtRightOpen(true) : setInspectorOpen(true)) }}
          >
            <span className="cs-edge-wake-pill" aria-hidden="true" />
          </div>
        )}

        {/* Right Inspector Drawer */}
        <DrawerShell side="right" overlay={!effectiveInspectorPinned} open={effectiveInspectorOpen}>
        <InspectorDrawer
          imageActions={imageActions}
          preparePreview={workbenchVisible && initialGalleryMounted && isLibrarySection && !zenMode && viewMode !== 'wall3d'}
          open={effectiveInspectorOpen}
          artMode={artLayout.active}
          backdropImage={activeBgImage}
          detail={effectiveSelectedDetail}
          analysis={selectedAnalysis}
          analysisLoading={analysisLoading}
          analysisError={analysisError}
          pinned={effectiveInspectorPinned}
          pauseMedia={Boolean(viewer) || standaloneViewerOpen || viewMode === 'wall3d'}
          selectedColor={selectedColor}
          cardSize={effectiveSelectedDetail ? cardSizes[String(effectiveSelectedDetail.id)] : undefined}
          focalPoint={effectiveSelectedDetail && effectiveSelectedDetail.kind === 'image' ? focalPoints[String(effectiveSelectedDetail.id)] : undefined}
          annotations={{
            save:annotationState,
            retry:()=>setAssetNotes(current=>({...current})),
            rows:effectiveSelectedDetail&&characterReady?people[effectiveSelectedDetail.id]??[]:undefined,
            onRows:rows=>{
              if(!effectiveSelectedDetail||!characterReady)return
              const id=effectiveSelectedDetail.id
              annotationDirty.current=true
              setPeople(prev=>changeCharacters(prev,[{id,rows}]).next)
            }
          }}
          note={effectiveSelectedDetail ? readAssetNote(assetNotes, effectiveSelectedDetail) : ''}
          activeDateFilter={dateFilter?.ym ?? null}
          audio={globalAudio}
          audioMeta={effectiveSelectedDetail?.kind === 'audio' ? audioMetadataMap[String(effectiveSelectedDetail.id)] : undefined}
          customCoverUrl={effectiveSelectedDetail ? playbackCovers[String(effectiveSelectedDetail.id)] : undefined}
          onTogglePin={() => (artLayout.active ? toggleArtRightPinned() : setInspectorPinned(p => !p))}
          onClose={() => (artLayout.active ? setArtRightOpen(false) : setInspectorOpen(false))}
          onOpenViewer={() => {
            if (effectiveSelectedDetail) void openAssetViewer(effectiveSelectedDetail)
          }}
          onReveal={
            effectiveSelectedDetail
              ? () => {
                  void invoke('revealAsset', { assetId: effectiveSelectedDetail.id }).catch(err =>
                    showToast(ui("定位文件失败：{}", err instanceof Error ? err.message : String(err)))
                  )
                }
              : undefined
          }
          onFavorite={() => {
            const found = effectiveSelectedDetail && indexedAssetsByPath.get(effectiveSelectedDetail.path)
            if (found) void toggleFavorite(found)
          }}
          onColor={handleSelectColor}
          onCopy={(val, label) => void copyTextWithToast(val, label)}
          onEditTags={() => openModal('tag')}
          onUpdateNote={
            effectiveSelectedDetail
              ? text => handleUpdateAssetNote(effectiveSelectedDetail.id, text)
              : undefined
          }
          onFilterByDate={handleToggleDateFilter}
          onSaveWorkflow={() => {
            if (!effectiveSelectedDetail) return
            void invoke('saveSelectedWorkflow', { path: effectiveSelectedDetail.path })
              .then(() => reload(true))
              .then(() => showToast(ui("已保存工作流到工作流库")))
              .catch(err => showToast(ui("保存工作流失败：{}", err instanceof Error ? err.message : String(err))))
          }}
          onSetBackground={() => {
            if (effectiveSelectedDetail) setAssetAsBackground(effectiveSelectedDetail)
          }}
          onFilterLora={loraName => {
            setSearch(loraName)
            navigateTo('all')
            showToast(ui("正在反查使用 LoRA「{}」的素材", loraName))
          }}
          onUpdateFocalPoint={
            effectiveSelectedDetail && effectiveSelectedDetail.kind === 'image'
              ? fp => {
                  handleUpdateFocalPoint(effectiveSelectedDetail.id, fp)
                  if (!fp) showToast(ui("已恢复默认构图"))
                }
              : undefined
          }
          onPickAudioCover={detail => void handlePickAudioCover(detail)}
          onSetAudioCoverDataUrl={handleSetAudioCoverDataUrl}
          onResetAudioCover={handleResetAudioCover}
          onUpdateAudioMetadata={handleUpdateAudioMetadata}
        />
        </DrawerShell>
      </div>

      {/* Global Single Real Audio Element (no native controls) */}
      <audio
        crossOrigin="anonymous"
        ref={globalAudioElRef}
        preload="metadata"
        onLoadedMetadata={e => {
          const dur = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0
          setAudioDuration(dur)
          if (dur > 0 && audioTrack && e.currentTarget.currentSrc === globalAudioSrc) {
            const id = String(audioTrack.id)
            setAudioMetadataMap(prev => prev[id]?.durationSec === dur ? prev :
              { ...prev, [id]: { ...prev[id], durationSec: dur, playbackDuration: dur } })
          }
          if (pendingAudioStartRatioRef.current !== null && dur > 0) {
            e.currentTarget.currentTime = pendingAudioStartRatioRef.current * dur
            setAudioCurrentTime(e.currentTarget.currentTime)
            pendingAudioStartRatioRef.current = null
          }
          // Publish the new track (including any pending seek) before its first timeupdate.
          audioTimeStore.publish(e.currentTarget.currentTime)
        }}
        onTimeUpdate={e => {
          if (document.documentElement.hasAttribute('data-ir-background')) return
          const t = e.currentTarget.currentTime
          audioTimeStore.publish(t)
          setAudioCurrentTime(t)
        }}
        onPlay={e => {setAudioPlaying(!e.currentTarget.paused)}}
        onPause={() => setAudioPlaying(false)}
        onEnded={() => {
          if (!audioLoop) stepAudioTrack(1)
        }}
        style={{ display: 'none' }}
      />

      {/* Immersive 3D Vinyl Music Stage Overlay (audio element stays mounted above — zero playback interruption) */}
      <VinylMusicStage
        library={coverLibrary}
        onWindowClose={handleWindowClose}
        hotkeys={hotkeys}
        open={musicStageOpen && Boolean(audioTrack)}
        track={audioTrack}
        playing={audioPlaying}
        duration={audioDuration}
        volume={audioVolume}
        muted={audioMuted}
        playMode={audioPlayMode}
        playlist={audioPlaylist}
        audioCovers={playbackCovers}
        audioMetadata={audioMetadataMap}
        onRequestAudioMetadata={requestTrackMetadata}
        lyrics={audioLyrics}
        onMatchLyrics={keywords => {
          if (!audioTrack) return
          if (privateAssetIds.has(audioTrack.id)) {
            showToast(ui("私密素材仅使用本地歌词"))
            return
          }
          setConfirmDialog({
            title: ui("联网匹配这首歌的歌词？"),
            description: ui("仅本次查询。可能向 LRCLIB 和网易云发送歌名、歌手、专辑及搜索词。没有歌名时可能使用文件名，不发送音频。"),
            confirmLabel: ui("允许本次查询"),
            onConfirm: () => refreshAudioLyrics(keywords, true)
          })
        }}
        onSaveLyrics={saveAudioCustomLyrics}
        onClearCustomLyrics={clearAudioCustomLyrics}
        onToast={showToast}
        audioTime={audioTimeStore}
        theme={theme}
        onClose={() => setMusicStageOpen(false)}
        onTogglePlay={globalAudio.togglePlay}
        onPrev={globalAudio.playPrev}
        onNext={globalAudio.playNext}
        onSeekTo={globalAudio.seekTo}
        onSeekRatio={globalAudio.seekRatio}
        onSetVolume={globalAudio.setVolume}
        onToggleMute={globalAudio.toggleMute}
        onCyclePlayMode={cycleSharedAudioPlayMode}
        onPlayTrack={asset => {if(!('service' in asset))playAudioTrack(asset)}}
        onUpdateAudioMetadata={handleUpdateAudioMetadata}
      />

      {/* Top-layer Portal Notebook Alarm Reminder Toast (zero gallery re-renders) */}
      <DiagnosticsNotice/>
      <ReleaseUpdates background prepare={prepareWindowClose}/>
      {widgetsEnabled&&settingsReady&&startupPhase==='ready'&&<WidgetRuntime mellow={mellowConfig} library={()=>({imageAssets:publicNotebookImages(),folders:adjustedFolders,subfolders:data.subfolders,categoryAlbums,
        assetNotes,recentAssetPaths:[...recentOrderMap].filter(([,rank])=>rank<200).map(([p])=>normalizePath(p))})} navigate={()=>navigateTo('notebook')} toast={showToast} dark={theme==='dark'}/>}
      <NotebookAlarmToast onNavigateNotebook={day => { if(day)openJournal(day);else openShelf(false); navigateTo('notebook') }} />

      {/* The in-workspace and desktop views use the same visual media session.
          Keep the lightweight legacy fallback for browser previews and audio. */}
      {viewer&&isDesktopHost()&&(viewer.kind==='image'||viewer.kind==='video')?
        <EmbeddedViewer hotkeys={hotkeys} initial={{
          asset:viewer,analysis:viewerAnalysis,hasPrev:viewerIndex>0,hasNext:viewerIndex>=0&&viewerIndex<viewerMediaAssets.length-1,
          episodeQueue:viewerEpisodeQueue,mediaPlayer:{volume:audioVolume,muted:audioMuted}
        }} actions={{
          close:()=>setViewer(undefined),detach:()=>void openAssetInStandaloneWindow(viewer,undefined,true),
          move:delta=>void navigateViewer(delta),episode:path=>void selectViewerEpisode(path),
          sync:syncSharedMediaPlayer,exported:handleExportedVideoAsset,background:()=>setAssetAsBackground(viewer),
          filter:name=>{setViewer(undefined);setSearch(name);navigateTo('all')}
        }}/>:
      <ViewerLightbox
        hotkeys={hotkeys}
        viewer={viewer}
        analysis={viewerAnalysis}
        analysisLoading={analysisLoading}
        analysisError={analysisError}
        hasPrev={viewerIndex > 0}
        hasNext={viewerIndex >= 0 && viewerIndex < viewerMediaAssets.length - 1}
        episodeQueue={viewerEpisodeQueue}
        audio={globalAudio}
        customCoverUrl={viewer?.kind === 'audio' ? audioCoverUrl(viewer.thumbUrl, audioMetadataMap[viewer.id], playbackCovers[viewer.id]) : undefined}
        onPrev={() => void navigateViewer(-1)}
        onNext={() => void navigateViewer(1)}
        onSelectEpisode={path => void selectViewerEpisode(path)}
        onSyncMediaPlayer={syncSharedMediaPlayer}
        onExportedAsset={handleExportedVideoAsset}
        onClose={() => setViewer(undefined)}
        onPopoutStandalone={asset => void openAssetInStandaloneWindow(asset)}
        onOpenDefault={openAssetWithSystemDefault}
        onPickAudioCover={asset => void handlePickAudioCover(asset)}
        onCopy={(val, label) => void copyTextWithToast(val, label)}
        onSetBackground={() => { if (viewer) setAssetAsBackground(viewer) }}
        onFilterLora={loraName => {
          setSearch(loraName)
          navigateTo('all')
          showToast(ui("正在反查使用 LoRA「{}」的素材", loraName))
        }}
        onOpenInPrism={(asset, handoff) => openInPrism(asset, handoff)}
        onToast={showToast}
      />}

      {/* Asset Context Menu */}
      {forge && <Forge {...forge} close={()=>setForge(undefined)}/>}
      {assetMenu && !assetMenu.result && selectedAssetList.length > 1 && selectedPaths.has(assetMenu.asset.path) && (
        <BatchAssetContextMenu
          onEditVideo={isDesktopHost() && selectedAssetList.every(a=>canSendToCut(a,privateAssetIds))?()=>{
            setAssetMenu(undefined)
            const paths=resolveCutPaths(data.assets,privateAssetIds,selectedAssetList.map(a=>a.id))
            if(paths.length)void invoke('openCutWindow',{paths}).catch(e=>showToast(String(e)))
          }:undefined}
          imageActions={selectedAssetList.every(a=>a.kind==="image")} onForge={!forge&&selectedAssetList.some(a=>['image','audio','video'].includes(a.kind))?compress=>{setForge({assets:selectedAssetList,compress});setAssetMenu(undefined)}:undefined}
          x={assetMenu.x}
          y={assetMenu.y}
          categoryAlbumCounts={categoryAlbumCounts}
          selectedCount={selectedAssetList.length}
          selectedMediaTypes={selectedAssetList.map(asset => asset.kind).filter((kind): kind is CategoryMediaType => kind === 'image' || kind === 'video' || kind === 'audio')}
          categoryAlbums={categoryAlbums}
          activeCategoryAlbumId={activeCategoryAlbumId}
          onAddToCategoryAlbum={albumId => {
            setAssetMenu(undefined)
            handleAddToCategory(albumId, selectedAssetList)
          }}
          inMusic={section === 'music'}
          onAddToMusic={section !== 'music' && section !== 'trash' && section !== 'private' ? () => {
            setAssetMenu(undefined)
            handleChangeMusic(selectedAssetList, 'add')
          } : undefined}
          onRemoveFromCategoryAlbum={activeCategoryAlbumId || section === 'music' ? () => {
            setAssetMenu(undefined)
            handleRemoveAssetsFromActiveAlbum(selectedAssetList)
          } : undefined}
          onCreateCategoryAlbumAndAdd={() => {
            const ids = selectedAssetList.map(a => a.id)
            setAssetMenu(undefined)
            setModalAnchor(lastAnchorRef.current)
            setCategoryAlbumName('')
            setCategoryAlbumModal({ mode: 'create', addAssetIds: ids })
          }}
          onAddToNotebookRef={noteId => {
            const targets = selectedAssetList
            setAssetMenu(undefined)
            handleAddAssetsToNotebookRef(noteId, targets)
          }}
          onTrash={() => { setAssetMenu(undefined); handleBatchTrash() }}
          onDelete={handleBatchDeleteFiles}
        />
      )}
      {editorSession && ImageEditor && (
        <ImageEditor
          key={`${editorSession.asset.id}:${editorSession.seq}`}
          asset={editorSession.asset}
          initialHandoff={editorSession.handoff}
          onClose={() => setEditorSession(undefined)}
        />
      )}
      {videoStudioState.open && VideoStudio && (
        <VideoStudio
          key={videoStudioState.asset?.id ?? 'video-studio-empty'}
          initialAsset={videoStudioState.asset}
          onClose={() => setVideoStudioState({ open: false })}
        />
      )}
      {assetMenu && (assetMenu.result || !(selectedAssetList.length > 1 && selectedPaths.has(assetMenu.asset.path))) && (
        <AssetContextMenu
          onSnap={action=>{
            const assetId=assetMenu.asset.id
            setAssetMenu(undefined)
            void invoke('snapAction',{action,assetId}).catch(e=>showToast(e.message))
          }}
          imageActions={assetMenu.asset.kind==="image"} onForge={!forge&&['image','audio','video'].includes(assetMenu.asset.kind)?compress=>{setForge({assets:[assetMenu.asset],compress});setAssetMenu(undefined)}:undefined}
          x={assetMenu.x}
          y={assetMenu.y}
          asset={assetMenu.asset}
          {...galleryEditorMenu(assetMenu.asset, indexedAssetsByPath, privateAssetIds, () => setAssetMenu(undefined), {
            openPrism: openInPrism, openCut: openInCut, cutout: setCutout,
          })}
          onLocate={assetMenu.result?()=>{
            setAssetMenu(undefined);setViewingLocation(true)
            locateAsset(assetMenu.asset)
          }:undefined}
          onQueue={assetMenu.asset.kind==='audio'&&!assetMenu.asset.hidden&&!privateAssetIds.has(assetMenu.asset.id)?next=>{
            const clip=assetMenu.asset
            setAssetMenu(undefined)
            if(audioTrack?.id===clip.id){showToast(ui('正在播放'));return}
            const queue=audioPlaylist.filter(a=>a.id!==clip.id)
            const ix=queue.findIndex(a=>a.id===audioTrack?.id)
            if(audioTrack&&ix<0)queue.unshift(audioTrack)
            queue.splice(next?(ix<0?Number(!!audioTrack):ix+1):queue.length,0,clip)
            setCustomAudioQueue(queue);showToast(next?ui('下一首播放'):ui('已加入播放队列'))
          }:undefined}
          isPrivate={privateAssetIds.has(assetMenu.asset.id)}
          categoryAlbumCounts={categoryAlbumCounts}
          categoryAlbums={categoryAlbums}
          activeCategoryAlbumId={assetMenu.result?undefined:activeCategoryAlbumId}
          onAddToCategoryAlbum={albumId => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            handleAddToCategory(albumId, [target])
          }}
          inMusic={section === 'music'&&!assetMenu.result}
          onAddToMusic={section !== 'music' && section !== 'trash' && section !== 'private' ? () => {
            setAssetMenu(undefined)
            handleChangeMusic([assetMenu.asset], 'add')
          } : undefined}
          onRemoveFromCategoryAlbum={activeCategoryAlbumId || section === 'music' ? () => {
            setAssetMenu(undefined)
            handleRemoveAssetsFromActiveAlbum([assetMenu.asset])
          } : undefined}
          onCreateCategoryAlbumAndAdd={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            addGalleryAssetToAlbum(target)
          }}
          onAddToNotebookRef={noteId => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            handleAddAssetsToNotebookRef(noteId, [target])
          }}
          onOpen={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            handleGalleryOpen(target)
          }}
          onOpenEmbedded={() => {
            setAssetMenu(undefined)
            void openAssetViewer(assetMenu.asset)
          }}
          onOpenStandalone={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void openAssetInStandaloneWindow(target)
          }}
          onSimilar={assetMenu.result || assetMenu.asset.hidden || privateAssetIds.has(assetMenu.asset.id) ? undefined : () => {
            setViewingLocation(false);setDedupeSeed(assetMenu.asset.id)
            setAssetMenu(undefined)
          }}
          onCopyImage={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void handleCopyAssetImage(target)
          }}
          onOpenWith={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void invoke('openAssetWith', { assetId: target.id }).catch(err =>
              showToast(ui("打开方式失败：{}", err instanceof Error ? err.message : String(err)))
            )
          }}
          onReveal={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            revealGalleryFile(target)
          }}
          onFavorite={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void toggleFavorite(target)
          }}
          onTogglePrivate={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            togglePrivateAsset(target)
          }}
          onSetBackground={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            setAssetAsBackground(target)
          }}
          onPickAudioCover={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void handlePickAudioCover(target)
          }}
          onRestore={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void trashOrRestoreAsset(target, true)
          }}
          onTrash={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            void trashOrRestoreAsset(target, false)
          }}
          onDeleteFile={() => {
            const target = assetMenu.asset
            setAssetMenu(undefined)
            setModalAnchor(lastAnchorRef.current)
            setDeletePermanent(false)
            setDeleteFileTarget(target)
          }}
        />
      )}

      {isLibrarySection && !activePhoneAlbum && !smartMusic && !artLayout.active &&
        viewMode !== 'wall3d' && section !== 'trash' && section !== 'private' &&
        <RadialMenu ref={radialRef} hotkeys={hotkeys} motionOff={motionConfig.speed === 0}
          blocked={!!(viewer || standaloneViewerOpen || editorSession || videoStudioState.open || musicStageOpen ||
            forge || cutout || dedupeSeed !== undefined || focalEditAssetId !== null || modal !== 'none' ||
            categoryAlbumModal || customFilterModal || renameNode || batchTagOpen || confirmDialog || deleteFileTarget ||
            assetMenu || stageMenu || folderMenu || categoryAlbumMenu || customFilterMenu || phoneAlbumMenu || appMenuOpen)}
          selected={selectedPath && selectedPaths.has(selectedPath) ? selectedPath : selectedAssetList[0]?.path}
          resolve={path => {
            const asset = indexedAssetsByPath.get(path)
            return asset && !asset.hidden && visibleSelection.get(path)?.id === asset.id ? asset : undefined
          }}
          albums={categoryAlbums} counts={categoryAlbumCounts} addToAlbum={addGalleryAssetToAlbum}
          commands={asset => ({
            favorite: () => handleGalleryFavorite(asset),
            prism: galleryEditors.openPrism(asset) ? () => openInPrism(asset) : undefined,
            similar: asset.kind === 'image' && !privateAssetIds.has(asset.id)
              ? () => { setViewingLocation(false); setDedupeSeed(asset.id) } : undefined,
            locate: () => revealGalleryFile(asset),
            viewer: () => { void galleryViewer.current(asset) }
          })}
          blank={{
            add: handleAddResourceClick,
            wall: () => handleSetViewMode('wall3d'),
            dedupe: () => { setViewingLocation(false); setDedupeSeed(0) },
            note: () => {
              openShelf(false)
              notebookStore.selectCategory(DEFAULT_NOTEBOOK_CATEGORY_ID)
              navigateTo('notebook')
            },
            snap: isDesktopHost() ? () => {
              void invoke('snapRun', { action: 'capture' }).catch(err =>
                showToast(err instanceof Error ? err.message : ui("启动截图失败")))
            } : undefined,
            settings: () => openModal('settings')
          }} />}
      {/* Gallery Blank-Area Context Menu (Quick Arrange) */}
      {stageMenu && (
        <GalleryStageContextMenu
          x={stageMenu.x}
          y={stageMenu.y}
          onCompact={() => {
            setStageMenu(undefined)
            arrangeGallery('compact')
          }}
          onSmartArrange={() => {
            setStageMenu(undefined)
            arrangeGallery('smart')
          }}
          onTimeArrange={() => {
            setStageMenu(undefined)
            arrangeGallery('time')
          }}
          onRefresh={() => {
            setStageMenu(undefined)
            void reload()
          }}
        />
      )}

      {phoneAlbumMenu && <PhoneAlbumMenu x={phoneAlbumMenu.x} y={phoneAlbumMenu.y} onRemove={() => {
        const album = phoneAlbumMenu.album
        setPhoneAlbumMenu(undefined)
        setModalAnchor(null)
        setConfirmCheckbox(false)
        setConfirmDialog({
          title: ui("删除相册「{}」？", album.name),
          description: ui("{} 将从 Phone 中移除。下次扫描手机即可重新导入。", album.remotePath),
          checkboxLabel: ui("同时删除电脑本地副本"),
          confirmLabel: ui("删除该相册"),
          danger: true,
          onConfirm: async deleteCopies => {
            const result = await invoke<{ removed: number; deletedCopies: number; keptCopies: number }>(
              'phoneRemoveAlbum', { key: album.id, deleteCopies }
            )
            if (activePhoneAlbum?.id === album.id) {
              setSelectedPath(undefined)
              navigateTo('phone')
            }
            await reload(true)
            showToast(deleteCopies
              ? ui("已移除 {} 条索引，删除 {} 个副本{}", result.removed, result.deletedCopies, result.keptCopies ? ui('，保留 {} 个已修改或无法核验的副本', result.keptCopies) : '')
              : ui("已移除 {} 条索引，保留本地副本", result.removed))
          }
        })
      }} />}
      {/* Folder / Collection Context Menu */}
      {folderMenu && (
        <FolderContextMenu
          x={folderMenu.x}
          y={folderMenu.y}
          node={folderMenu.node}
          isMuted={Boolean(folderMenu.node.rootPath && mutedFolderPaths.has(normalizePath(folderMenu.node.rootPath)))}
          onOpenInExplorer={() => {
            const node = folderMenu.node
            setFolderMenu(undefined)
            void invoke('openRegisteredFolder', { workspaceNodeId: node.id }).catch(err =>
              showToast(ui("打开目录失败：{}", err instanceof Error ? err.message : String(err)))
            )
          }}
          onRename={() => {
            const node = folderMenu.node
            setFolderMenu(undefined)
            setModalAnchor(lastAnchorRef.current)
            setRenameText(node.name)
            setRenameNode(node)
          }}
          onToggleMute={
            folderMenu.node.rootPath
              ? () => {
                  const rp = folderMenu.node.rootPath!
                  setFolderMenu(undefined)
                  toggleMuteFolderPath(rp)
                }
              : undefined
          }
          onRemoveFolder={() => {
            const node = folderMenu.node
            setFolderMenu(undefined)
            if (node.linkedFolderId == null) return
            setModalAnchor(lastAnchorRef.current)
            setConfirmDialog({
              title: ui("从 IR 移除「{}」？", node.name),
              description: ui("仅取消该目录在 IR 中的登记与索引，绝不会删除磁盘上的任何本地文件。"),
              confirmLabel: ui("确认移除"),
              danger: true,
              onConfirm: async () => {
                await invoke('removeLibraryFolder', { workspaceNodeId: node.id })
                if (folderId === node.id) navigateTo('all')
                await reload(true)
                showToast(ui("已从 IR 移除「{}」", node.name))
              }
            })
          }}
          onDeleteCollection={() => {
            const node = folderMenu.node
            setFolderMenu(undefined)
            const hasChildren = data.folders.some(f => f.parentId === node.id)
            if (hasChildren) {
              showToast(ui("该虚拟集合下仍有子集合，请先清空后再删除"))
              return
            }
            setModalAnchor(lastAnchorRef.current)
            setConfirmDialog({
              title: ui("删除虚拟集合「{}」？", node.name),
              description: ui("仅删除该虚拟分类节点，不会影响任何本地素材文件。"),
              confirmLabel: ui("确认删除"),
              danger: true,
              onConfirm: async () => {
                await invoke('deleteWorkspaceCollection', { workspaceNodeId: node.id })
                if (folderId === node.id) navigateTo('all')
                await reload(true)
                showToast(ui("已删除虚拟集合「{}」", node.name))
              }
            })
          }}
        />
      )}

      {/* Category Album Context Menu */}
      {categoryAlbumMenu && (
        <CategoryAlbumContextMenu
          x={categoryAlbumMenu.x}
          y={categoryAlbumMenu.y}
          album={categoryAlbumMenu.album}
          onRename={() => {
            const target = categoryAlbumMenu.album
            setCategoryAlbumMenu(undefined)
            setModalAnchor(lastAnchorRef.current)
            setCategoryAlbumName(target.name)
            setCategoryAlbumModal({ mode: 'rename', editing: target })
          }}
          onDelete={() => {
            const target = categoryAlbumMenu.album
            setCategoryAlbumMenu(undefined)
            handleDeleteCategoryAlbum(target)
          }}
        />
      )}

      {/* Custom Sidebar Filter Context Menu */}
      {customFilterMenu && (
        <CustomFilterContextMenu
          x={customFilterMenu.x}
          y={customFilterMenu.y}
          filter={customFilterMenu.filter}
          onRename={() => {
            const target = customFilterMenu.filter
            setCustomFilterMenu(undefined)
            setModalAnchor(lastAnchorRef.current)
            setCfName(target.name)
            setCustomFilterModal({ mode: 'rename', group: target.group, editing: target })
          }}
          onDelete={() => {
            const target = customFilterMenu.filter
            setCustomFilterMenu(undefined)
            setCustomFilters(prev => prev.filter(f => f.id !== target.id))
            if (activeCustomFilterId === target.id) navigateTo('all')
            showToast(ui("已删除快捷视图「{}」", target.name))
          }}
        />
      )}

      {phoneImportOpen && <PhoneImportDialog onClose={() => setPhoneImportOpen(false)} onImported={refreshAfterPhoneImport} />}

      {/* Unified Anchored Modals */}
      <FolderImport ref={importRef} onReturn={()=>openModal('resource')}
        pickerView={pickerView} onPickerViewChange={handlePickerViewChange}
        destination={{favorite:section==='favorite',album:activeCategoryAlbumId,
          name:categoryAlbums.find(a=>a.id===activeCategoryAlbumId)?.name??(section==='favorite'?ui('收藏夹'):ui('素材库'))}}
        addToAlbum={(album,ids)=>{
          const selected=new Set(ids)
          const items=latestImportAssets.current.filter(a=>selected.has(a.id)&&!a.hidden&&!privateAssetIds.has(a.id))
          if(album!=='@queue'){handleAddToCategory(album,items);return}
          const audio=items.filter(a=>a.kind==='audio')
          if(audio.length){
            const queue=new Map(audioPlaylist.map(a=>[a.id,a]))
            for(const clip of audio)queue.set(clip.id,clip)
            setCustomAudioQueue([...queue.values()])
            showToast(ui('已加入播放队列'))
          }
        }}
        accepted={() => setModal(current => current === 'resource' || current === 'settings' ? 'none' : current)}
        refresh={async () => {
          const ok = await reload(true)
          const path = currentSelection.current
          if (path) await refreshSelectedDetail(path, () => currentSelection.current === path)
          return ok
        }}
        view={id => {
          const node = data.folders.find(f => f.linkedFolderId === id)
          if (node) navigateTo('all', node.id)
        }}
      />
      <CanvasModals
        prepareUpdate={prepareWindowClose}
        themeDecor={themeDecor}
        onChangeThemeDecor={handleChangeThemeDecor}
        onBrowse={()=>importRef.current?.browse()}
        onAddFiles={()=>importRef.current?.startFiles()}
        onAddFolder={addFolder}
        hotkeys={hotkeys}
        globalHotkeyStatus={globalHotkeyStatus}
        onChangeHotkeys={updateHotkeys}
        type={modal}
        anchor={modalAnchor}
        data={data}
        selected={selectedDetail}
        editingPrompt={editingPrompt}
        theme={theme}
        accentTheme={accentTheme}
        bgConfig={bgConfig}
        typography={typography}
        motionConfig={motionConfig}
        openTarget={openTarget}
        onOpenTarget={target => {
          setOpenTarget(target)
          safeSetJson('ir-viewer-target', target)
          saveHostUiSettings({ viewerPreferences: { target } })
        }}
        cardDisplay={cardDisplay}
        onClose={() => setModal('none')}
        onDone={async message => {
          setModal('none')
          await reload(true)
          if (selectedPath) await refreshSelectedDetail(selectedPath)
          showToast(message)
        }}
        mode={mode}
        onSetTheme={next => void handleSetTheme(next)}
        geminiSkin={geminiSkin}
        mellowConfig={mellowConfig}
        onSelectGeminiSkin={handleSelectGeminiSkin}
        onUpdateMellowConfig={handleUpdateMellowConfig}
        onUpdateAccentTheme={updateAccentTheme}
        onUpdateBgConfig={patch => {
          setBgConfig(prev => changeBackground(prev, patch))
          if (geminiSkin === 'mellow' && (patch.panelOpacity !== undefined || patch.panelBlur !== undefined)) {
            setMellowConfig(prev => {
              const isDark = theme === 'dark'
              const cur = isDark ? prev.darkSurface : prev.lightSurface
              const defs = isDark ? DEFAULT_MELLOW_DARK_SURFACE : DEFAULT_MELLOW_LIGHT_SURFACE
              let nextSurface = cur
              if (patch.panelOpacity !== undefined) {
                nextSurface = applyMellowMasterOpacity(nextSurface, patch.panelOpacity, defs)
              }
              if (patch.panelBlur !== undefined) {
                nextSurface = { ...nextSurface, blur: Math.max(0, Math.min(32, Math.round(patch.panelBlur))) }
              }
              const clean = writeCachedMellowConfig(isDark ? { ...prev, darkSurface: nextSurface } : { ...prev, lightSurface: nextSurface })
              saveHostUiSettings({ mellowConfigV1: clean })
              return clean
            })
          }
        }}
        onUpdateTypography={patch => setTypography(prev => ({ ...prev, ...patch }))}
        onUpdateMotionConfig={patch => setMotionConfig(prev => ({ ...prev, ...patch }))}
        onUpdateCardDisplay={patch => setCardDisplay(prev => ({ ...prev, ...patch }))}
        addFlowMode={addFlowMode}
        onChangeAddFlowMode={handleChangeAddFlowMode}
        onError={msg => showToast(msg)}
      />

      {/* Delete Local File Confirmation Anchored Modal */}
      <AnchoredModal
        open={Boolean(deleteFileTarget)}
        anchor={modalAnchor}
        sizeClass="medium"
        onClose={() => { if (!deleteFileBusy) setDeleteFileTarget(null) }}
      >
        {deleteFileTarget && (
          <>
            <div className="cs-modal-head">
              <h2>{ui("删除本地文件")}</h2>
              <CloseButton label={ui("关闭删除确认")} disabled={deleteFileBusy} onClick={() => setDeleteFileTarget(null)} />
            </div>
            <div className="cs-modal-body">
              <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {ui("即将删除磁盘文件")} <strong style={{ color: 'var(--text-primary)' }}>{deleteFileTarget.name}</strong> {ui("并同步移除 IR 索引记录：")}
              </p>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                {deleteFileTarget.path}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={deletePermanent}
                  onChange={e => setDeletePermanent(e.target.checked)}
                />
                <span>{ui("永久彻底删除（不经过 Windows 系统回收站，不可恢复）")}</span>
              </label>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" disabled={deleteFileBusy} onClick={() => setDeleteFileTarget(null)}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  style={{ background: 'var(--semantic-danger)' }}
                  disabled={deleteFileBusy}
                  onClick={() => void handleConfirmDeleteFile()}
                >
                  {deleteFileBusy
                    ? ui("正在删除…")
                    : deletePermanent
                      ? ui("永久删除文件")
                      : ui("移入系统回收站")}
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredModal>

      {/* Create / Rename Category Album Anchored Modal */}
      <AnchoredModal
        open={Boolean(categoryAlbumModal)}
        anchor={modalAnchor}
        sizeClass="compact"
        onClose={() => setCategoryAlbumModal(null)}
      >
        {categoryAlbumModal && (
          <>
            <div className="cs-modal-head">
              <h2>
                {modalMusicLabel
                  ? ui(categoryAlbumModal.mode === 'rename' ? '重命名{}' : '新建{}', modalMusicLabel)
                  : categoryAlbumModal.mode === 'rename'
                    ? (categoryAlbumModal.editing?.mediaType ? ui("重命名子分类") : ui("重命名分类相册"))
                  : categoryAlbumModal.addAssetIds?.length
                    ? ui("新建分类相册并添加 {} 项", categoryAlbumModal.addAssetIds.length)
                    : categoryAlbumModal.mediaType ? ui("新建子分类") : ui("新建分类相册")}
              </h2>
              <CloseButton label={ui("关闭分类相册窗口")} onClick={() => setCategoryAlbumModal(null)} />
            </div>
            <div className="cs-modal-body">
              <div className="cs-field">
                <label htmlFor="ir-category-name">{modalMusicLabel ? ui("{}名称", modalMusicLabel) : categoryAlbumModal.mediaType || categoryAlbumModal.editing?.mediaType ? ui("分类名称") : ui("相册名称")}</label>
                <input
                  id="ir-category-name"
                  value={categoryAlbumName}
                  onChange={e => setCategoryAlbumName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveCategoryAlbum() }}
                  placeholder={modalMusicLabel ? undefined : ui("例如：角色参考、光影灵感、精选镜头")}
                  autoFocus
                />
              </div>
              <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                {modalMusicLabel ? ui("分组只保存曲目引用。") : ui("分类相册为虚拟归类，归入或删除均不会移动或删除硬盘上的原始文件。")}
              </p>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={() => setCategoryAlbumModal(null)}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={!categoryAlbumName.trim()}
                  onClick={handleSaveCategoryAlbum}
                >
                  {categoryAlbumModal.mode === 'rename' ? ui("保存名称") : modalMusicLabel ? ui("创建{}", modalMusicLabel) : categoryAlbumModal.mediaType ? ui("创建分类") : ui("创建相册")}
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredModal>

      {/* Create / Rename Custom Sidebar Filter Modal */}
      <AnchoredModal
        open={Boolean(customFilterModal)}
        anchor={modalAnchor}
        sizeClass={customFilterModal?.mode === 'rename' ? 'compact' : 'medium'}
        onClose={() => setCustomFilterModal(null)}
      >
        {customFilterModal && (
          <>
            <div className="cs-modal-head">
              <h2>{customFilterModal.mode === 'rename' ? ui("重命名快捷视图") : ui("新建自定义快捷筛选视图")}</h2>
              <CloseButton label={ui("关闭快捷筛选窗口")} onClick={() => setCustomFilterModal(null)} />
            </div>
            <div className="cs-modal-body">
              <div className="cs-field">
                <label>{ui("视图名称")}</label>
                <input
                  value={cfName}
                  onChange={e => setCfName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveCustomFilter() }}
                  placeholder={ui("例如：动态参考视频、角色设定图")}
                  autoFocus
                />
              </div>
              {customFilterModal.mode === 'create' && (
                <>
                  <div className="cs-field">
                    <label>{ui("限定媒体类型（留空为全部）")}</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(['image', 'video', 'audio'] as MediaKindFilter[]).map(k => (
                        <button
                          key={k}
                          type="button"
                          className={`cs-ghost-btn ${cfKinds.has(k) ? 'active' : ''}`}
                          onClick={() => setCfKinds(prev => {
                            const next = new Set(prev)
                            if (next.has(k)) next.delete(k)
                            else next.add(k)
                            return next
                          })}
                        >
                          {k === 'image' ? ui("图片") : k === 'video' ? ui("视频") : ui("音频")}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="cs-field">
                    <label>{ui("路径 / 名称关键词（可选）")}</label>
                    <input
                      value={cfTagQuery}
                      onChange={e => setCfTagQuery(e.target.value)}
                      placeholder={ui("例如：pixiv、LoRA、角色")}
                    />
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={cfAiOnly} onChange={e => setCfAiOnly(e.target.checked)} />
                    <span>{ui("仅包含带 AI 生成参数的素材")}</span>
                  </label>
                </>
              )}
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={() => setCustomFilterModal(null)}>{ui("取消")}</button>
                <button className="cs-primary-btn" disabled={!cfName.trim()} onClick={handleSaveCustomFilter}>
                  {ui("保存")}
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredModal>

      {/* Rename Folder / Collection Anchored Modal */}
      <AnchoredModal
        open={Boolean(renameNode)}
        anchor={modalAnchor}
        sizeClass="compact"
        onClose={() => setRenameNode(null)}
      >
        {renameNode && (
          <>
            <div className="cs-modal-head">
              <h2>{renameNode.linkedFolderId != null ? ui("重命名文件夹") : ui("重命名虚拟集合")}</h2>
              <CloseButton label={ui("关闭重命名窗口")} onClick={() => setRenameNode(null)} />
            </div>
            <div className="cs-modal-body">
              <div className="cs-field">
                <label>{ui("新名称")}</label>
                <input
                  value={renameText}
                  onChange={e => setRenameText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void handleRenameSubmit() }}
                  placeholder={ui("请输入名称")}
                  autoFocus
                />
              </div>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={() => setRenameNode(null)}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={renameBusy || !renameText.trim()}
                  onClick={() => void handleRenameSubmit()}
                >
                  {renameBusy ? ui("正在保存…") : ui("确认重命名")}
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredModal>

      {/* Batch Tag Anchored Modal */}
      <AnchoredModal
        open={batchTagOpen}
        anchor={modalAnchor}
        sizeClass="compact"
        onClose={() => setBatchTagOpen(false)}
      >
        <div className="cs-modal-head">
          <h2>{ui("为")} {selectedAssetList.length} {ui("项素材追加标签")}</h2>
          <CloseButton label={ui("关闭批量标签窗口")} onClick={() => setBatchTagOpen(false)} />
        </div>
        <div className="cs-modal-body">
          <div className="cs-field">
            <label>{ui("输入标签（用英文或中文逗号分隔）")}</label>
            <input
              value={batchTagText}
              onChange={e => setBatchTagText(e.target.value)}
              placeholder={ui("例如：精选, 角色设定, 光影参考")}
              autoFocus
            />
          </div>
          <div className="cs-modal-actions">
            <button className="cs-ghost-btn" onClick={() => setBatchTagOpen(false)}>{ui("取消")}</button>
            <button
              className="cs-primary-btn"
              disabled={batchTagBusy || !batchTagText.trim()}
              onClick={() => void handleBatchTagSubmit()}
            >
              {batchTagBusy ? ui("正在保存…") : ui("追加标签")}
            </button>
          </div>
        </div>
      </AnchoredModal>

      {/* Confirm Dialog Anchored Modal */}
      <AnchoredModal
        open={Boolean(confirmDialog)}
        anchor={modalAnchor}
        sizeClass="compact"
        onClose={() => setConfirmDialog(null)}
      >
        {confirmDialog && (
          <>
            <div className="cs-modal-head">
              <h2>{confirmDialog.title}</h2>
              <CloseButton label={ui("关闭确认窗口")} onClick={() => setConfirmDialog(null)} />
            </div>
            <div className="cs-modal-body">
              <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {confirmDialog.description}
              </p>
              {confirmDialog.checkboxLabel && (
                <label className="cs-phone-confirm">
                  <input type="checkbox" checked={confirmCheckbox} onChange={event => setConfirmCheckbox(event.target.checked)} />
                  {confirmDialog.checkboxLabel}
                </label>
              )}
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={() => setConfirmDialog(null)}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  style={confirmDialog.danger ? { background: 'var(--semantic-danger)' } : undefined}
                  onClick={async () => {
                    const action = confirmDialog.onConfirm
                    setConfirmDialog(null)
                    try {
                      await action(confirmCheckbox)
                    } catch (err) {
                      showToast(ui("操作失败：{}", err instanceof Error ? err.message : String(err)))
                    }
                  }}
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </>
        )}
      </AnchoredModal>

      {/* Bottom Toast */}
      {toast && (
        <div className="cs-toast visible" role="status" aria-live="polite" aria-atomic="true">
          <span>{toast.message}</span>
          {toast.undo && <button type="button" onClick={() => {setToast(null); toast.undo?.()}}>{ui('撤销')}</button>}
        </div>
      )}

      {/* Global 150ms Frosted-Glass Tooltip Layer (replaces all native browser tooltips) */}
      <FrostedTooltipLayer />

    </div>
  )
}

export default App
