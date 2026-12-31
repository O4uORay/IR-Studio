import {DraftShelf} from '../../drafts/DraftShelf'
import {DraftSlot,identity} from '../../drafts/store'
import {CreativeBoard} from '../../creative/CreativeBoard'
import {PenLine as BoardIcon} from 'lucide-react'
import { tr as ui } from '../../utils/uiLanguage.ts'
import {missingFamilies} from '../../utils/fontLibrary'
import type { FontPatch } from './FontPicker'
import { builtins, ensureLayersFonts, familyParts, fontStack, weightOf } from '../../utils/fontRender'
import {PenTool as PrismPenIcon,Brush as PrismBrushIcon} from 'lucide-react'
import {onPrismPayload} from '../../bridge'
import {createPngLayer,importImageSource,prepareCreative,storeImage,writeLayers,loadImageKey,type ReturnSession} from '../../utils/creativeResources'
import {selectCreative,spliceCreative,transformable,duplicateCreative,moveCreative,removeCreative} from '../../utils/creativeOps'
import {pasteToPrism} from '../../utils/creativeExchange'
import type {Stroke} from '../../utils/artRenderer'
import {renderImageEdit} from '../../utils/imageEditing'
import CreativeTransform from './editor/CreativeTransform'
import PaintSession,{type Painting} from './editor/PaintSession'
import {useEditorShortcuts,editorShortcutHint} from '../../utils/editorShortcuts'
import PrismSelection from './editor/PrismSelection'
import PersonRepair from './editor/PersonRepair'
import '../../styles/creative-workspaces.css'
import { tr, useInterfaceLanguage, inEnglish } from '../../utils/uiLanguage'
import { chainLimit, effectKey, insertEffect, readEffect, storeEffect } from '../../utils/effectClipboard'
import { activeLuts, resolveLuts } from '../../utils/resolveLuts'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent
} from 'react'
import {
  Check,
  ChevronDown,
  Columns2,
  Crop,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  ImageDown,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Sun,
  Undo2,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { CloseButton } from '../CloseButton'
import { DrawerShell } from './DrawerShell'
import { invoke, startWindowDrag } from '../../bridge'
import type { Asset } from '../../types'
import { parseCubeLut, type ParsedCubeLut } from '../../utils/cubeLut'
import {
  cloneCreativeLayer,
  createAdjustmentLayer,
  createBaseLayer,
  measureTextLayer,
  createImageOverlayLayer,
  createSolidLayer,
  createTextLayer,
  sanitizeCreativeLayers,
  type CreativeLayer,
  type TextLayerStyle
} from '../../utils/creativeLayers'
import {
  cloneEffectNode,
  createDefaultParams,
  createEffectNode,
  maxInscribedRectForStraighten,
  sanitizeCropRect,
  validEffectNode,
  type AnyEffectNode,
  type EditorPreset,
  type EffectType,
  type PixelCropRect
} from '../../utils/imageEffects'
import {
  createProPreview,
  encodeEditedPng,
  imageEditGeometry,
  originalRecipe,
  recipesMatch,
  type ImageRecipe
} from '../../utils/imageEditing'
import { bins, flat, validGrade } from '../../utils/imageGrade'
import { applyPrismHandoffToRecipe, type PrismHandoffDraft } from '../../utils/prismHandoff'
import { EffectChainBar } from './editor/EffectChainBar'
import {
  aspectRatioValue,
  EditorCanvasOverlay,
  type CanvasGuideMode,
  type CropAspectPreset
} from './editor/EditorCanvasOverlay'
import { EffectInspector } from './editor/EffectInspector'
import { EffectToolLibrary } from './editor/EffectToolLibrary'
import { LayerManagerPanel } from './editor/LayerManagerPanel'
import { EditorFeedbackToast, type EditorFeedbackNotice } from './editor/EditorFeedbackBar'
import { PresetBrowser } from './editor/PresetBrowser'
import '../../styles/image-editor.css'

interface OpenedProject {
  chainHeight?: number
  url: string
  sourceVersion: string
  projectVersion: string
  recipe: ImageRecipe | null
}

interface History {
  past: ImageRecipe[]
  current: ImageRecipe
  future: ImageRecipe[]
  draft?: ImageRecipe
}

// Keep one reversible step per recently saved document across switches in this editor.
// Do not retain canvases, bitmap overlays or history from an externally revised document.
const savedSteps = new Map<string, { source: string; revision: string; previous: ImageRecipe }>()
type HistoryAction =
  | { type: 'load' | 'replace', recipe: ImageRecipe; previous?: ImageRecipe }
  | { type: 'draft', patch: Partial<ImageRecipe> }
  | { type: 'cancel' | 'commit' | 'undo' | 'redo' }

function editHistory(history: History, action: HistoryAction): History {
  if (action.type === 'cancel') return { ...history, draft: undefined }
  if (action.type === 'load') return { current: action.recipe, past: action.previous ? [action.previous] : [], future: [] }
  if (action.type === 'draft') return { ...history, draft: { ...(history.draft ?? history.current), ...action.patch } }
  if (action.type === 'replace' || action.type === 'commit') {
    const recipe = action.type === 'replace' ? action.recipe : history.draft
    if (!recipe || recipesMatch(recipe, history.current)) return { ...history, draft: undefined }
    return { current: recipe, past: [...history.past.slice(-49), history.current], future: [] }
  }
  if (action.type === 'undo' && history.draft) return editHistory(editHistory(history, { type: 'commit' }), action)
  if (action.type === 'undo' && history.past.length) {
    return {
      current: history.past.at(-1)!,
      past: history.past.slice(0, -1),
      future: [history.current, ...history.future],
    }
  }
  if (action.type === 'redo' && history.future.length) {
    return {
      current: history.future[0],
      past: [...history.past, history.current],
      future: history.future.slice(1),
    }
  }
  return history
}

const tones = [
  ['brightness', '亮度'], ['contrast', '对比度'], ['saturation', '饱和度'],
] as const

const ASPECT_PRESETS: readonly [CropAspectPreset, string][] = [
  ['free', '自由'],
  ['original', '原图'],
  ['1:1', '1:1'],
  ['4:3', '4:3'],
  ['3:2', '3:2'],
  ['16:9', '16:9'],
  ['9:16', '9:16'],
  ['4:5', '4:5']
]

type CloseTarget = 'editor' | 'window' | 'switch'

interface CropSessionDraft {
  angle: number
  flipX: boolean
  flipY: boolean
  straighten: number
  rect: PixelCropRect
  aspect: CropAspectPreset
}

import { ScanFace as CutoutIcon } from 'lucide-react'
import { prepareMatte, type PersonMatte } from '../../utils/personMatte'
import { runCutout } from '../../utils/runCutout'

export interface ImageEditorProps {
  returnSession?:ReturnSession
  initialCutout?:PersonMatte
  asset: Asset
  onClose: () => void
  standaloneWindow?: boolean
  initialHandoff?: PrismHandoffDraft
  windowMaximized?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onPickLocalFile?: () => void
  pendingCloseReason?: 'window' | 'switch'
  pendingSwitchTitle?: string
  onPendingCloseResolved?: (proceed: boolean) => void
}

export default function ImageEditor({
  asset,
  onClose,
  standaloneWindow = false,
  initialHandoff, initialCutout,returnSession,
  windowMaximized = false,
  onDirtyChange,
  onPickLocalFile,
  pendingCloseReason,
  pendingSwitchTitle,
  onPendingCloseResolved
}: ImageEditorProps) {
  const language = useInterfaceLanguage()
  useEditorShortcuts()
  const dialog = useRef<HTMLDialogElement>(null)
  const standaloneRoot = useRef<HTMLDivElement>(null)
  const getRootEl = () => (standaloneWindow ? standaloneRoot.current : dialog.current)
  const confirmation = useRef<HTMLButtonElement>(null)
  const exportInput = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const origCanvas = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLElement>(null)

  const [hist, setHist] = useState(bins)
  const projectVersion = useRef('')
  const [session, setSession] = useState<{ source: HTMLImageElement, sourceVersion: string }>()
  const [boardOpen,setBoardOpen]=useState(false)
  const [history, change] = useReducer(editHistory, { current: originalRecipe, past: [], future: [] })
  const [saved, setSaved] = useState(originalRecipe)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'save' | 'export'>()
  const operation = useRef(false)
  const [closeTarget, setCloseTarget] = useState<CloseTarget>()
  const [exportName, setExportName] = useState<string>()

  // Workspace layout state (panels collapsible, maximizable, viewport zoom & pan)
  const [maximized, setMaximized] = useState(false)
  const [showPresets, setShowPresets] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1060 : true))
  const [showInspector, setShowInspector] = useState(true)
  const [preferredLeft, setLeftWidth] = useState(() => Math.min(422, Math.max(272, Math.round(window.innerWidth * .22))))
  const [preferredRight, setRightWidth] = useState(() => Math.min(496, Math.max(354, Math.round(window.innerWidth * .267))))
  const [chainHeight, setChainHeight] = useState(0)
  const chainSave = useRef(Promise.resolve())
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const isNarrow = viewport <= 720
  const leftWidth = Math.min(preferredLeft, viewport - 340)
  const rightWidth = Math.min(preferredRight, viewport - 340)
  const singlePanel = viewport < 1060 || leftWidth + rightWidth + 340 > viewport

  function resizePanel(e: ReactPointerEvent<HTMLDivElement>, side: 'left' | 'right') {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    const { currentTarget: grip, clientX, pointerId } = e
    const left = side === 'left'
    const width = left ? leftWidth : rightWidth
    const other = left ? (showInspector ? rightWidth : 0) : (showPresets ? leftWidth : 0)
    const updateWidth = left ? setLeftWidth : setRightWidth
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const next = width + (ev.clientX - clientX) * (left ? 1 : -1)
      updateWidth(Math.max(left ? 260 : 336, Math.min(left ? 540 : 600, window.innerWidth - other - 340, next)))
    }
    grip.setPointerCapture(pointerId)
    grip.dataset.resizing = 'true'
    grip.addEventListener('pointermove', move)
    grip.addEventListener('lostpointercapture', () => {
      grip.removeEventListener('pointermove', move)
      delete grip.dataset.resizing
    }, { once: true })
  }

  // When only one panel fits, keep the one the user just requested.
  useLayoutEffect(() => {
    if (singlePanel && showInspector && showPresets) setShowPresets(false)
  }, [singlePanel, showInspector, showPresets])
  function togglePresets() {
    if (!showPresets && singlePanel) setShowInspector(false)
    setShowPresets(!showPresets)
  }

  const [guideMode, setGuideMode] = useState<CanvasGuideMode>('auto')
  const [stagePointerActive, setStagePointerActive] = useState(true)
  const guideFadeTimerRef = useRef<number | null>(null)
  const [compare, setCompare] = useState(false)
  const [splitCompare, setSplitCompare] = useState(false)
  const [splitRatio, setSplitRatio] = useState(0.5)
  const [allBypassed, setAllBypassed] = useState(false)
  const [selectedEffectId, setSelectedEffectId] = useState<string | null>(null)
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  const [userPresets, setUserPresets] = useState<EditorPreset[]>([])
  const [lutRegistry, setLutRegistry] = useState<Map<string, ParsedCubeLut>>(() => new Map())

  // IR Prism Independent Neutral Theme (strict R=G=B dark default / light optional, decoupled from main app 5 skins)
  const [prismTheme, setPrismTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('ir-prism-theme-v1') === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  const togglePrismTheme = useCallback(() => {
    setPrismTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark'
      try { localStorage.setItem('ir-prism-theme-v1', next) } catch {}
      return next
    })
  }, [])
  const [brandMenuOpen, setBrandMenuOpen] = useState(false)
  const [splitHandleAwake, setSplitHandleAwake] = useState(false)
  const [holdCompareY, setHoldCompareY] = useState(false)

  // IR Prism Phase 2 Decoupled Workspace State:
  // - Left Drawer shares Presets | Layers tabs
  // - Right Panel stays 100% focused on Parameter Controls
  // - Tool Library slides out on demand as an overlay drawer covering the right panel
  const [leftTab, setLeftTab] = useState<'presets' | 'layers'>('presets')
  const [panel, setPanel] = useState<'effects' | 'adjust' | 'curves'>('effects')
  const [toolSearch, setToolSearch] = useState('')
  const [toolCategory, setToolCategory] = useState('all')

  // Creative Layer & On-Canvas Text Editing state
  const [selectedLayerId, setSelectedLayerId] = useState<string>('layer-base')
  const [multiLayer,setMultiLayer]=useState<string[]>([])
  const [transformMode,setTransformMode]=useState(false)
  const [penMode,setPenMode]=useState<'pen'|'brush'|'repair'|null>(null)
  const [painting,setPainting]=useState<Painting|null>(null)
  const keyScope=useRef<'layers'|'effects'>('effects')
  const pasteTimer=useRef(0)
  const previousSession=useRef(false)
  useLayoutEffect(()=>{
    const open=!!(painting||penMode)
    if(previousSession.current&&!open)getRootEl()?.focus({preventScroll:true})
    previousSession.current=open
  },[painting,penMode])
  useEffect(()=>()=>clearTimeout(pasteTimer.current),[])
  const [inlineEditTextId, setInlineEditTextId] = useState<string | null>(null)
  const textDragRef = useRef<{ id: string; startX: number; startY: number; initX: number; initY: number; moved: boolean } | null>(null)

  // Unified non-blocking lightweight Toast feedback (2s fade-out)
  const [feedbackNotice, setFeedbackNotice] = useState<EditorFeedbackNotice | null>(null)
  useEffect(() => {
    setStatus('')
    setFeedbackNotice(null)
  }, [language])
  const feedbackSeqRef = useRef(0)

  const dismissFeedback = useCallback(() => setFeedbackNotice(null), [])
  const pushFeedback = useCallback((
    tone: EditorFeedbackNotice['tone'],
    message: string,
    extra?: Partial<Omit<EditorFeedbackNotice, 'id' | 'tone' | 'message'>>
  ) => {
    feedbackSeqRef.current += 1
    setFeedbackNotice({ id: feedbackSeqRef.current, tone, message, ...extra })
  }, [])

  const pingStagePointer = useCallback(() => {
    setStagePointerActive(true)
    if (guideFadeTimerRef.current !== null) window.clearTimeout(guideFadeTimerRef.current)
    guideFadeTimerRef.current = window.setTimeout(() => {
      setStagePointerActive(false)
    }, 1150)
  }, [])

  useEffect(() => () => {
    if (guideFadeTimerRef.current !== null) window.clearTimeout(guideFadeTimerRef.current)
  }, [])
  // Preview session (owns WebGL2 engine + reusable base canvas, disposed cleanly on unmount)
  const previewSession = useMemo(() => createProPreview(), [])
  useEffect(() => () => previewSession.dispose(), [previewSession])

  const [backendLabel, setBackendLabel] = useState<'webgl2' | 'cpu'>(() => previewSession.getDiagnostics().backend)
  const [rgbReadout, setRgbReadout] = useState<{ r: number; g: number; b: number } | null>(null)

  // Viewport zoom / pan state (fit vs manual cursor-anchored zoom + spacebar pan)
  const [fitMode, setFitMode] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [spaceDown, setSpaceDown] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const panDragRef = useRef<{ startX: number; startY: number; initX: number; initY: number } | null>(null)
  const [stageSize, setStageSize] = useState({ w: 800, h: 560 })

  // Interactive visual crop session (Cancel leaves ZERO history; Confirm commits ONE history step!)
  const [cropDraft, setCropDraft] = useState<CropSessionDraft | null>(null)
  const [straightening, setStraightening] = useState(false)

  const recipe = history.draft ?? history.current
  const currentRecipe=useRef(recipe)
  currentRecipe.current=recipe
  const cutoutJob=useRef<AbortController | null>(null)
  const [cutting,setCutting]=useState(false)
  useEffect(()=>()=>{cutoutJob.current?.abort();cutoutJob.current=null},[asset.path])
  async function personCutout(){
    if(cutoutJob.current){cutoutJob.current.abort();return}
    const task=new AbortController()
    cutoutJob.current=task;setCutting(true)
    try{
      const person=await runCutout(asset.path,task.signal)
      if(task.signal.aborted)return
      setCompare(false)
      change({type:'replace',recipe:{...currentRecipe.current,person}})
      pushFeedback('success',ui("人物抠图已应用到原图层，可切换对比或撤销"))
    }catch(err){
      if(!task.signal.aborted)pushFeedback('error',ui("人物抠图失败"),{detail:(err as Error).message})
    }finally{
      if(cutoutJob.current===task){cutoutJob.current=null;setCutting(false)}
    }
  }
  async function toggleMatte(){
    const original=recipe.person
    if(!original)return
    const person={...original,enabled:!original.enabled}
    try{await prepareMatte(person,session?.source);if(currentRecipe.current.person===original)change({type:'replace',recipe:{...currentRecipe.current,person}})}
    catch(e){pushFeedback('error',(e as Error).message)}
  }
  const dirty = !recipesMatch(recipe, saved)
  const [manageDrafts,setManageDrafts]=useState(false)
  const slot=useRef<DraftSlot|undefined>(undefined)
  const pendingDraft=useRef(false)
  const handoffKey=useRef('')
  async function storeDraft(){
    if(!slot.current)throw Error('Draft unavailable')
    await slot.current.save(dirty?JSON.stringify({recipe,from:handoffKey.current}):'')
  }
  useEffect(()=>{
    if(!session||returnSession||!slot.current||busy||boardOpen)return
    if(!dirty){void storeDraft().catch(()=>setStatus(ui('旧草稿仍保留')));return}
    const timer=window.setTimeout(()=>void storeDraft().catch(()=>setStatus(ui('草稿未保存'))),400)
    return ()=>clearTimeout(timer)
  },[session,recipe,dirty,busy,boardOpen,returnSession])
  const namingExport = exportName !== undefined
  const sourceDirectory = asset.path.slice(0, Math.max(asset.path.lastIndexOf('\\'), asset.path.lastIndexOf('/')) + 1)

  // Track stage container size for accurate fit zoom & overlay alignment
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => {
      const r = el.getBoundingClientRect()
      setStageSize({ w: Math.max(120, Math.floor(r.width - 24)), h: Math.max(120, Math.floor(r.height - 24)) })
    }
    const onResize = () => setViewport(window.innerWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', onResize)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [maximized, cropDraft !== null])

  // Modal lifecycle (skipped when hosted inside dedicated native IR Prism window)
  useLayoutEffect(() => {
    if (standaloneWindow) {
      standaloneRoot.current?.focus()
      return
    }
    const element = dialog.current
    if (!element) return
    element.showModal()
    if(!returnSession)void invoke('imageEditorSession', { open: true }).catch(err => setError((err as Error).message))
    return () => {
      element.close()
      if(!returnSession)void invoke('imageEditorSession', { open: false }).catch(() => {})
    }
  }, [standaloneWindow])

  // Sync unsaved dirty state outward (e.g. to standalone PrismEditorWindow close guard)
  useEffect(() => {
    onDirtyChange?.(dirty || Boolean(cropDraft||penMode||painting||boardOpen))
  }, [dirty, cropDraft, penMode, painting, boardOpen,onDirtyChange])

  // React to external close or incoming asset-switch requests when current document has unsaved edits
  useEffect(() => {
    if (!pendingCloseReason) return
    if(boardOpen){window.dispatchEvent(new Event('ir-close-board'));return}
    if(penMode||painting){onPendingCloseResolved?.(false);return}
    if (operation.current) {
      onPendingCloseResolved?.(false)
      return
    }
    requestClose(pendingCloseReason)
  }, [pendingCloseReason,boardOpen])

  const initialHandoffRef = useRef(initialHandoff)
  initialHandoffRef.current = initialHandoff
  const userPresetsRef = useRef<EditorPreset[]>([])
  userPresetsRef.current = userPresets

  // Load opened image + V1/V2/V3 project + hydrate any cached .cube LUTs referenced in effects
  useEffect(() => {
    let active = true
    async function load() {
      const [project, loadedUserPresets] = await Promise.all([
        returnSession?Promise.resolve<OpenedProject>({url:returnSession.pngUrl,recipe:returnSession.recipe??null,
          sourceVersion:'working',projectVersion:'working'}):invoke<OpenedProject>('imageEditorOpen', { assetId: asset.id, filePath: asset.path }),
        invoke<EditorPreset[]>('imageEditorLoadPresets').catch(() => [] as EditorPreset[])
      ])
      if (!active) return
      const validPresets = Array.isArray(loadedUserPresets)
        ? loadedUserPresets.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.effects))
        : []
      if (validPresets.length) setUserPresets(validPresets)
      const source = new Image()
      source.crossOrigin = 'anonymous'
      source.src = project.url
      try {
        await source.decode()
      } catch {
        throw new Error(tr("无法解码原图，请确认文件存在且图片格式受支持"))
      }
      if (!active) return
      if (Math.max(source.naturalWidth, source.naturalHeight) > 8192 ||
        source.naturalWidth * source.naturalHeight > 32 * 1024 * 1024)
        throw new Error(tr("此图片超过 8192 像素边长或 32 兆像素面积上限"))

      const baseline: ImageRecipe = project.recipe
        ? {
            ...originalRecipe,
            ...project.recipe,
            effects: Array.isArray(project.recipe.effects)
              ? project.recipe.effects.filter(validEffectNode)
              : [],
            layers: sanitizeCreativeLayers(project.recipe.layers)
          }
        : originalRecipe

      if (baseline.grade !== undefined && !validGrade(baseline.grade)) throw new Error(tr("调色参数已损坏"))

      // Lossless handoff merge from Viewer quick edits (preserves baseline as saved state & undoable 1 step!)
      slot.current=undefined
      const handoffResult = applyPrismHandoffToRecipe(baseline, initialHandoffRef.current, {
        naturalWidth: source.naturalWidth,
        naturalHeight: source.naturalHeight,
        presets: validPresets.length ? validPresets : userPresetsRef.current
      })
      let initialEffective = handoffResult.applied ? handoffResult.recipe : baseline
      let recovered=false
      if(!returnSession){
        const item=identity('prism',asset.path,asset.name,project.sourceVersion+'/'+project.projectVersion)
        const current=new DraftSlot(item)
        handoffKey.current=JSON.stringify(initialHandoffRef.current??null)
        try{
          const body=await current.load()
          if(!active)return
          if(body){
            const previous=JSON.parse(body)
            if(!initialCutout&&(!initialHandoffRef.current||previous.from===handoffKey.current)){
              const layers=sanitizeCreativeLayers(previous.recipe.layers)
              if((previous.recipe.layers?.length??0)!==(layers?.length??0))throw Error()
              initialEffective={...previous.recipe,layers}
              recovered=true
            }else{
              // Keep a different incoming composition separate from the last edit.
              slot.current=new DraftSlot(identity('prism',asset.path,asset.name,item.version+'/'+crypto.randomUUID()))
            }
          }
          if(!slot.current)slot.current=current
        }catch{slot.current=undefined;setStatus(ui('草稿未保存'))}
      }

      // Hydrate any cached LUTs referenced in saved effect chain or adjustment layers
      const allSavedNodes: AnyEffectNode[] = [
        ...(initialEffective.effects ?? []),
        ...((initialEffective.layers ?? []).flatMap(l => l.effects ?? []))
      ]
      const { registry } = await resolveLuts(allSavedNodes, loadCube)
      if (!active) return
      setLutRegistry(registry)
      if(initialEffective.layers?.length){
        const release=await prepareCreative(initialEffective.layers.filter(l=>l.visible))
        setTimeout(release,1200)
      }
      await prepareMatte(initialEffective.person,source)
      await prepareMatte(initialCutout,source)
      if(!active)return
      const step = returnSession?undefined:savedSteps.get(asset.path)
      const previous = step && step.source === project.sourceVersion && step.revision === project.projectVersion
        ? step.previous : undefined
      change({ type: 'load', recipe: baseline, previous })
      setSaved(baseline)
      if(recovered){
        change({type:'replace',recipe:initialEffective})
        setStatus(ui('已恢复本地草稿'))
      }else if (handoffResult.applied) {
        change({ type: 'replace', recipe: handoffResult.recipe })
        if (handoffResult.focusEffectId) {
          setSelectedEffectId(handoffResult.focusEffectId)
        } else if (handoffResult.recipe.effects?.length) {
          setSelectedEffectId(handoffResult.recipe.effects[0].id)
        }
        const desc = handoffResult.appliedSummary.join(' · ')
        setStatus(tr("已从查看器无损接力：{}", desc))
        pushFeedback('success', tr("已从查看器无损接力：{}", desc))
      } else {
        if (baseline.effects?.length) {
          setSelectedEffectId(baseline.effects[0].id)
        }
        if (project.recipe) {
          setStatus(tr('已打开保存的工程'))
          pushFeedback('info', tr('已恢复上次非破坏工程'))
        }
      }
      if (project.chainHeight && project.chainHeight >= 114 && project.chainHeight <= 320) {
        setChainHeight(project.chainHeight)
      }
      if(initialCutout)change({type:'replace',recipe:{...initialEffective,person:initialCutout}})
      projectVersion.current = project.projectVersion
      setSession({ source, sourceVersion: project.sourceVersion })
      const unavailable=await missingFamilies((initialEffective.layers??[]).flatMap(l=>l.text?[l.text.fontFamily]:[]))
      if(active && unavailable.length)pushFeedback('info',ui("缺少字体，已保留原名并临时替代"),{detail:unavailable.slice(0,3).join('、')})
    }
    void load().catch(err => { if (active) setError((err as Error).message) })
    return () => { active = false }
  }, [asset.id, asset.path])

  // Compute effective recipe & oriented/output dimensions (honors global allBypassed toggle cleanly)
  const activeRecipe: ImageRecipe = useMemo(() => {
    if (cropDraft) {
      return {
        ...recipe,
        angle: cropDraft.angle,
        flipX: cropDraft.flipX,
        flipY: cropDraft.flipY,
        straighten: cropDraft.straighten
      }
    }
    if (compare || holdCompareY) return originalRecipe
    if (allBypassed) {
      return {
        ...recipe,
        effects: (recipe.effects ?? []).map(n => ({ ...n, enabled: false })),
        layers: recipe.layers?.map(l => l.kind === 'adjustment' ? { ...l, visible: false } : l.kind==='image'?{...l,effects:[]}:l)
      }
    }
    return recipe
  }, [cropDraft, compare, holdCompareY, allBypassed, recipe])

  // A transient font audition is never put in history.draft. Saving, copying,
  // returning a raster and exporting always consume the underlying recipe.
  const [fontHover, setFontHover] = useState<{id:string; patch:FontPatch} | null>(null)
  const previewFont = useCallback((id:string, patch:FontPatch|null) => {
    setFontHover(previous => {
      if (!patch) return previous?.id === id ? null : previous
      const old = previous?.patch
      if (previous?.id === id && old && old.fontFamily === patch.fontFamily && old.fontWeight === patch.fontWeight && old.bold === patch.bold) return previous
      return { id, patch }
    })
  }, [])
  const canPreviewFont = showPresets && leftTab === 'layers' && !cropDraft && !compare && !holdCompareY &&
    !painting && !penMode && !busy && !namingExport && !closeTarget
  useLayoutEffect(() => {
    setFontHover(null)
  }, [selectedLayerId, canPreviewFont, recipe, session])
  const previewRecipe = useMemo(() => {
    if (!canPreviewFont || fontHover?.id !== selectedLayerId || !activeRecipe.layers) return activeRecipe
    const rows = activeRecipe.layers.map(l =>
      l.id === fontHover.id && l.kind === 'text' && l.text && l.visible && !l.locked
        ? { ...l, text: { ...l.text, ...fontHover.patch } } : l)
    return { ...activeRecipe, layers: rows }
  }, [activeRecipe, canPreviewFont, selectedLayerId, fontHover])
  const [fontRevision, fontsReady] = useState(0)
  // System faces are already local. Only bundled families need a load pass,
  // never repeated for individual weight ticks, typing or pen/brush gestures.
  const fontSignature = useMemo(() => {
    const faces = new Set<string>()
    for (const l of previewRecipe.layers ?? []) {
      if (!l.visible || !l.text || l.kind !== 'text') continue
      const stack = familyParts(l.text.fontFamily)
      for (const face of builtins) if (stack.includes(face.family)) faces.add(face.family)
    }
    return [...faces].sort().join('|')
  }, [previewRecipe.layers])
  useEffect(() => {
    if (!session || !fontSignature) return
    let live = true
    void ensureLayersFonts(previewRecipe.layers).then(() => {
      if (live) fontsReady(n => n + 1)
    }).catch((err:unknown) => {
      if (live && !fontHover) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { live = false }
  }, [session, fontSignature])

  const geom = useMemo(() => {
    if (!session) return null
    if (cropDraft) {
      const ow = cropDraft.angle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
      const oh = cropDraft.angle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
      return { x: 0, y: 0, orientedWidth: ow, orientedHeight: oh, width: ow, height: oh }
    }
    return imageEditGeometry(activeRecipe, session.source.naturalWidth, session.source.naturalHeight)
  }, [session, cropDraft, activeRecipe])

  const fitZoom = useMemo(() => {
    if (!geom) return 1
    return Math.min(1, stageSize.w / Math.max(1, geom.width), stageSize.h / Math.max(1, geom.height))
  }, [geom, stageSize])

  const effectiveZoom = fitMode ? fitZoom : zoom
  const displayWidth = geom ? Math.max(1, Math.round(geom.width * effectiveZoom)) : 0
  const displayHeight = geom ? Math.max(1, Math.round(geom.height * effectiveZoom)) : 0

  // Keep split-compare original canvas synchronized when splitCompare is enabled
  useLayoutEffect(() => {
    if (!session || !splitCompare || cropDraft || !origCanvas.current) return
    const frame = requestAnimationFrame(() => {
      if (!origCanvas.current) return
      const cleanOrig: ImageRecipe = {
        ...originalRecipe,
        angle: recipe.angle,
        flipX: recipe.flipX,
        flipY: recipe.flipY,
        left: recipe.left,
        right: recipe.right,
        top: recipe.top,
        bottom: recipe.bottom,
        straighten: recipe.straighten,
        cropRect: recipe.cropRect
      }
      previewSession.render(origCanvas.current, session.source, cleanOrig, 1400, { skipHistogram: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [session, splitCompare, cropDraft, recipe.angle, recipe.flipX, recipe.flipY, recipe.left, recipe.right, recipe.top, recipe.bottom, recipe.straighten, recipe.cropRect, previewSession])

  const [resourceRevision,wakeResources]=useState(0)
  const resourceKeys=JSON.stringify((recipe.layers??[]).filter(l=>l.visible).map(l=>l.imageKey??'').filter(Boolean))
  useLayoutEffect(()=>{
    if(resourceKeys==='[]')return
    let alive=true,release:(()=>void)|undefined
    void prepareCreative((recipe.layers??[]).filter(l=>l.visible)).then(done=>{
      if(!alive){done();return}
      release=done;wakeResources(n=>n+1)
    }).catch(e=>{if(alive)setError((e as Error).message)})
    return ()=>{alive=false;release?.()}
  },[resourceKeys])
  // Render live edited preview via WebGL2 GPU engine (with seamless CPU fallback)
  const editing = !!history.draft && !compare && !holdCompareY
  useLayoutEffect(() => {
    if (!session) return
    const frame = requestAnimationFrame(() => {
      if (!canvas.current) return
      try {
        const edge = editing || straightening ? 960 : 1600
        const res = previewSession.render(canvas.current, session.source, previewRecipe, edge, {
          ignoreCrop: Boolean(cropDraft),
          lutRegistry
        })
        if (res.hist) setHist(res.hist)
        setBackendLabel(res.backend)
      } catch (err) {
        setError((err as Error).message)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [session, previewRecipe, editing, straightening, cropDraft, lutRegistry, previewSession, resourceRevision, fontRevision])

  useLayoutEffect(() => {
    if (closeTarget) confirmation.current?.focus()
  }, [closeTarget])

  useLayoutEffect(() => {
    if (namingExport && !busy && !closeTarget) exportInput.current?.focus()
  }, [namingExport, busy, closeTarget])

  // Close / Unsaved guard (exact parity with MainWindow close handshake)
  function release(target: CloseTarget, proceed: boolean) {
    if (target === 'switch') {
      onPendingCloseResolved?.(proceed)
      return
    }
    if (target === 'window') {
      if (standaloneWindow) {
        onPendingCloseResolved?.(proceed)
      } else {
        void invoke('imageEditorCloseReply', { proceed }).catch(err => setError((err as Error).message))
        if (proceed) onClose()
      }
    } else if (proceed) {
      onClose()
    }
  }

  function requestClose(target: CloseTarget) {
    if (operation.current||painting||penMode) {
      release(target, false)
    } else if (dirty || cropDraft) {
      setExportName(undefined)
      if(returnSession||cropDraft){setCloseTarget(target);return}
      if(pendingDraft.current)return
      pendingDraft.current=true
      void storeDraft().then(()=>{
        if(currentRecipe.current===recipe)release(target,true)
        else release(target,false)
      },()=>setCloseTarget(target)).finally(()=>{pendingDraft.current=false})
    } else {
      release(target, true)
    }
  }

  const requestWindowClose = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    requestWindowClose.current = () => requestClose('window')
  })

  useEffect(() => {
    if(returnSession)return
    const web = window.chrome?.webview as unknown as EventTarget | undefined
    const listener = (event: Event) => {
      if ((event as MessageEvent).data === 'ir-image-editor-close') requestWindowClose.current()
    }
    web?.addEventListener('message', listener)
    return () => web?.removeEventListener?.('message', listener)
  }, [])

  function cancelClosing() {
    if (closeTarget) release(closeTarget, false)
    setCloseTarget(undefined)
    requestAnimationFrame(() => getRootEl()?.querySelector<HTMLButtonElement>('[data-editor-close]')?.focus())
  }

  // === CROP MODE ENTER / APPLY (1 HISTORY) / CANCEL (0 HISTORY) ===
  const enterCropMode = useCallback(() => {
    if (!session) return
    setCompare(false)
    setSplitCompare(false)
    const g = imageEditGeometry(recipe, session.source.naturalWidth, session.source.naturalHeight)
    setCropDraft({
      angle: recipe.angle,
      flipX: recipe.flipX,
      flipY: recipe.flipY,
      straighten: recipe.straighten ?? 0,
      rect: { x: g.x, y: g.y, width: g.width, height: g.height },
      aspect: 'free'
    })
    setFitMode(true)
    setPan({ x: 0, y: 0 })
  }, [session, recipe])

  const cancelCropMode = useCallback(() => {
    setCropDraft(null)
    setStraightening(false)
    requestAnimationFrame(() => getRootEl()?.focus())
  }, [])

  const applyCropMode = useCallback(() => {
    if (!cropDraft || !session) return
    const ow = cropDraft.angle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
    const oh = cropDraft.angle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
    const cleanRect = sanitizeCropRect(cropDraft.rect, ow, oh)
    const nextRecipe: ImageRecipe = {
      ...recipe,
      angle: cropDraft.angle,
      flipX: cropDraft.flipX,
      flipY: cropDraft.flipY,
      straighten: Math.round(cropDraft.straighten * 10) / 10,
      // Store exact pixel precision in cropRect and clear legacy % margins so no rounding loss occurs
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      cropRect: cleanRect
    }
    setCropDraft(null)
    setStraightening(false)
    change({ type: 'replace', recipe: nextRecipe })
    setFitMode(true)
    setPan({ x: 0, y: 0 })
    setStatus(cleanRect ? tr("已应用精确裁剪（{} × {} px）", cleanRect.width, cleanRect.height) : tr('已应用画布变换'))
    requestAnimationFrame(() => getRootEl()?.focus())
  }, [cropDraft, session, recipe])

  const rotateCropDraft = useCallback((deltaAngle: number) => {
    if (!cropDraft || !session) return
    const nextAngle = (cropDraft.angle + deltaAngle + 4) % 4
    const nextW = nextAngle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
    const nextH = nextAngle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
    const curW = cropDraft.angle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
    const curH = cropDraft.angle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
    const r = cropDraft.rect
    // Transform current pixel crop rect cleanly with the 90° rotation
    let rotatedRect: PixelCropRect
    if (deltaAngle === 1) {
      rotatedRect = { x: curH - (r.y + r.height), y: r.x, width: r.height, height: r.width }
    } else {
      rotatedRect = { x: r.y, y: curW - (r.x + r.width), width: r.height, height: r.width }
    }
    const clamped = sanitizeCropRect(rotatedRect, nextW, nextH) ?? { x: 0, y: 0, width: nextW, height: nextH }
    setCropDraft({ ...cropDraft, angle: nextAngle, rect: clamped })
  }, [cropDraft, session])

  const setCropAspectPreset = useCallback((preset: CropAspectPreset) => {
    if (!cropDraft || !session) return
    const ow = cropDraft.angle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
    const oh = cropDraft.angle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
    const ratio = aspectRatioValue(preset, ow, oh)
    if (ratio === null) {
      setCropDraft({ ...cropDraft, aspect: preset })
      return
    }
    const r = cropDraft.rect
    const cx = r.x + r.width * 0.5
    const cy = r.y + r.height * 0.5
    let nw = r.width
    let nh = Math.round(nw / ratio)
    if (nh > oh) {
      nh = oh
      nw = Math.round(nh * ratio)
    }
    if (nw > ow) {
      nw = ow
      nh = Math.round(nw / ratio)
    }
    nw = Math.max(1, Math.min(ow, nw))
    nh = Math.max(1, Math.min(oh, nh))
    const nx = Math.max(0, Math.min(ow - nw, Math.round(cx - nw * 0.5)))
    const ny = Math.max(0, Math.min(oh - nh, Math.round(cy - nh * 0.5)))
    setCropDraft({ ...cropDraft, aspect: preset, rect: { x: nx, y: ny, width: nw, height: nh } })
  }, [cropDraft, session])

  // === SAVE & FULL-RES EXPORT ===
  async function perform(action: 'save' | 'export', target?: CloseTarget, chooseLocation = false) {
    if (!session || operation.current) return
    let finalRecipe = recipe
    if (cropDraft) {
      const ow = cropDraft.angle % 2 === 0 ? session.source.naturalWidth : session.source.naturalHeight
      const oh = cropDraft.angle % 2 === 0 ? session.source.naturalHeight : session.source.naturalWidth
      finalRecipe = {
        ...recipe,
        angle: cropDraft.angle,
        flipX: cropDraft.flipX,
        flipY: cropDraft.flipY,
        straighten: Math.round(cropDraft.straighten * 10) / 10,
        left: 0, right: 0, top: 0, bottom: 0,
        cropRect: sanitizeCropRect(cropDraft.rect, ow, oh)
      }
      setCropDraft(null)
      change({ type: 'replace', recipe: finalRecipe })
    } else {
      change({ type: 'commit' })
    }

    // Move focus *before* busy disables the clicked control. On a fast save
    // React can batch the state changes; waiting for completion is too late
    // and the browser may send its next undo to the last editable text field.
    const editor = getRootEl()
    const focused = document.activeElement
    if (!target && editor && (focused === document.body ||
        (focused instanceof HTMLButtonElement && editor.contains(focused)))) {
      editor.focus({ preventScroll:true })
    }
    setFontHover(null)
    operation.current = true
    setBusy(action)
    setError('')
    setStatus('')
    try {
      if(returnSession || action === 'export') await ensureLayersFonts(finalRecipe.layers)
      if(returnSession){
        const {registry,missing}=await resolveLuts([...activeLuts(finalRecipe.effects),
          ...(finalRecipe.layers??[]).flatMap(l=>activeLuts(l.effects))],loadCube,lutRegistry)
        if(missing.length)throw Error('LUT unavailable · '+missing.join(', '))
        const releaseImages=await prepareCreative(finalRecipe.layers??[])
        try{
          const encoded=await encodeEditedPng(session.source,finalRecipe,registry,previewSession.getEngine())
          await returnSession.onApply('data:image/png;base64,'+encoded,finalRecipe)
        }finally{releaseImages()}
        return
      }
      if (action === 'save') {
        const payload: ImageRecipe = {
          ...finalRecipe,
          grade: finalRecipe.grade ?? flat,
          straighten: finalRecipe.straighten ?? 0,
          effects: finalRecipe.effects ?? []
        }
        projectVersion.current = await invoke<string>('imageEditorSave', {
          projectVersion: projectVersion.current,
          assetId: asset.id,
          filePath: asset.path,
          sourceVersion: session.sourceVersion,
          recipe: payload
        })
        const previous = history.draft || cropDraft ? history.current : history.past.at(-1)
        savedSteps.delete(asset.path)
        if (previous && !recipesMatch(previous, finalRecipe) && JSON.stringify(previous).length <= 128 * 1024) {
          if (savedSteps.size >= 8) savedSteps.delete(savedSteps.keys().next().value!)
          savedSteps.set(asset.path, { source: session.sourceVersion, revision: projectVersion.current, previous })
        }
        if(slot.current){
          await slot.current.save('').catch(()=>setStatus(ui('旧草稿仍保留')))
          slot.current=new DraftSlot(identity('prism',asset.path,asset.name,session.sourceVersion+'/'+projectVersion.current))
        }
        setSaved(finalRecipe)
        setStatus(tr('工程已保存，从同一素材可随时继续非破坏编辑'))
        pushFeedback('success', tr('非破坏工程已保存'), { detail: tr('下次打开同一素材可随时无损继续编辑') })
        if (target) release(target, true)
      } else {
        pushFeedback('loading', tr('正在编码全尺寸 PNG…'))
        const required = [...activeLuts(finalRecipe.effects),
          ...(finalRecipe.layers ?? []).filter(layer => layer.visible && layer.opacity > 0).flatMap(layer => activeLuts(layer.effects))]
        const { registry, missing } = await resolveLuts(required, loadCube, lutRegistry)
        if (missing.length) throw new Error('LUT unavailable · ' + missing.join(', '))
        const releaseImages=await prepareCreative((finalRecipe.layers??[]).filter(l=>l.visible))
        let base64:string
        try{base64=await encodeEditedPng(session.source,finalRecipe,registry,previewSession.getEngine())}
        finally{releaseImages()}
        const path = await invoke<string | null>('imageEditorExport', {
          assetId: asset.id, filePath: asset.path, base64, fileName: exportName, chooseLocation,
        })
        if (path) {
          setExportName(undefined)
          setStatus(tr('已无损导出至') + ' ' + path)
          pushFeedback('success', tr('全尺寸 PNG 导出成功'), { detail: path })
        } else {
          setStatus(tr('已取消系统另存窗口'))
          pushFeedback('info', tr('已取消另存 PNG'))
        }
      }
    } catch (err) {
      const msg = (err as Error).message
      setError(msg)
      pushFeedback('error', action === 'save' ? tr('保存工程失败') : tr('导出 PNG 失败'), { detail: msg })
      if (target) release(target, false)
    } finally {
      operation.current = false
      setBusy(undefined)
      if (target) setCloseTarget(undefined)
    }
  }

  // === CREATIVE LAYERS & ADJUSTMENT-LAYER-AWARE EFFECT CHAIN MUTATIONS ===
  const layers: CreativeLayer[] = useMemo(() => {
    if (recipe.layers && recipe.layers.length > 0) return recipe.layers
    return [createBaseLayer()]
  }, [recipe.layers])

  const activeLayer = useMemo(
    () => layers.find(l => l.id === selectedLayerId) ?? layers[0],
    [layers, selectedLayerId]
  )
  const editingAdjustmentLayer = activeLayer?.kind === 'adjustment'||activeLayer?.kind==='image' ? activeLayer : null

  const effects = editingAdjustmentLayer ? (editingAdjustmentLayer.effects ?? []) : (recipe.effects ?? [])
  const selectedEffect = useMemo(
    () => effects.find(e => e.id === selectedEffectId) ?? (effects.length ? effects[0] : undefined),
    [effects, selectedEffectId]
  )

  function replace(patch: Partial<ImageRecipe>) {
    setCompare(false)
    change({ type: 'replace', recipe: { ...recipe, ...patch } })
  }

  function draft(patch: Partial<ImageRecipe>) {
    setCompare(false)
    change({ type: 'draft', patch })
  }

  const showEffects = panel === 'effects' || (panel === 'adjust' && !selectedEffect)
  function browseEffects() {
    setPanel('effects')
    setShowInspector(true)
  }

  const commitEffectsList = useCallback((nextList: AnyEffectNode[], isDraft = false) => {
    if (editingAdjustmentLayer) {
      const nextLayers = layers.map(l => l.id === editingAdjustmentLayer.id ? { ...l, effects: nextList } : l)
      if (isDraft) draft({ layers: nextLayers })
      else replace({ layers: nextLayers })
    } else {
      if (isDraft) draft({ effects: nextList })
      else replace({ effects: nextList })
    }
  }, [editingAdjustmentLayer, layers, recipe])

  const addEffect = useCallback((type: EffectType, insertIndex?: number) => {
    if (effects.length >= chainLimit) return pushFeedback('error', tr('效果链最多容纳 48 个节点'))
    const node = createEffectNode(type) as AnyEffectNode
    const next: AnyEffectNode[] = effects.slice()
    if (typeof insertIndex === 'number' && insertIndex >= 0 && insertIndex <= next.length) {
      next.splice(insertIndex, 0, node)
    } else {
      next.push(node)
    }
    setActivePresetId(null)
    setAllBypassed(false)
    setSelectedEffectId(node.id)
    setShowInspector(true)
    setPanel('adjust')
    commitEffectsList(next, false)
    pushFeedback('success', `${tr("已添加")} · ${tr(node.name)}`, {
      detail: editingAdjustmentLayer ? tr("图层 · {}", editingAdjustmentLayer.name) : tr('图层 · 原图')
    })
  }, [effects, commitEffectsList, editingAdjustmentLayer, pushFeedback])

  const toggleEffect = useCallback((id: string) => {
    setActivePresetId(null)
    commitEffectsList(effects.map(n => n.id === id ? { ...n, enabled: !n.enabled } : n), false)
  }, [effects, commitEffectsList])

  const duplicateEffect = useCallback((id: string) => {
    const idx = effects.findIndex(n => n.id === id)
    if (idx < 0) return
    const inserted = insertEffect(effects, effects[idx], id)
    if (!inserted) return pushFeedback('error', tr('效果链最多容纳 48 个节点'))
    const { copy, next } = inserted
    setActivePresetId(null)
    setSelectedEffectId(copy.id)
    commitEffectsList(next, false)
    pushFeedback('info', tr('已创建副本 · {}', tr(copy.name)))
  }, [effects, commitEffectsList, pushFeedback])

  const transferEffect = (id: string, cut: boolean) => {
    const node = effects.find(e => e.id === id)
    if (!node || busy || cropDraft) return
    let written = false
    try { written = storeEffect(node, window.localStorage) } catch { /* storage disabled */ }
    if (!written) return pushFeedback('error', tr('无法写入效果剪贴板，原效果已保留'))
    if (cut) {
      const next = effects.filter(e => e.id !== id)
      setActivePresetId(null)
      setSelectedEffectId(next[Math.min(effects.indexOf(node), next.length - 1)]?.id ?? null)
      commitEffectsList(next)
    }
    pushFeedback('info', tr(cut ? '已剪切 · {}' : '已复制 · {}', tr(node.name)),
      cut ? { actionLabel: tr('撤销'), onAction: () => change({ type: 'undo' }) } : undefined)
  }

  const pasteEffect = (afterId?: string) => {
    if (busy || cropDraft) return
    const node = readEffect()
    if (!node) return pushFeedback('info', tr('先复制或剪切一个效果'))
    const inserted = insertEffect(effects, node, afterId)
    if (!inserted) return pushFeedback('error', tr('效果链最多容纳 48 个节点'))
    setActivePresetId(null)
    setAllBypassed(false)
    setSelectedEffectId(inserted.copy.id)
    setShowInspector(true)
    setPanel('adjust')
    commitEffectsList(inserted.next)
    pushFeedback('success', tr('已粘贴 · {}', tr(node.name)))
  }

  const deleteEffect = useCallback((id: string) => {
    const targetNode = effects.find(n => n.id === id)
    const next = effects.filter(n => n.id !== id)
    setActivePresetId(null)
    if (selectedEffectId === id) {
      setSelectedEffectId(next[0]?.id ?? null)
    }
    commitEffectsList(next, false)
    if (targetNode) {
      pushFeedback('info', `${tr("已删除")} · ${tr(targetNode.name)}`, {
        actionLabel: tr('撤销'),
        onAction: () => change({ type: 'undo' })
      })
    }
  }, [effects, selectedEffectId, commitEffectsList, pushFeedback])

  const reorderEffect = useCallback((fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= effects.length || toIdx >= effects.length) return
    const next = effects.slice()
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    setActivePresetId(null)
    commitEffectsList(next, false)
  }, [effects, commitEffectsList])

  const resetEffectNode = useCallback((id: string) => {
    const targetNode = effects.find(n => n.id === id)
    setActivePresetId(null)
    commitEffectsList(
      effects.map(n =>
        n.id === id
          ? ({ ...n, enabled: true, strength: 100, params: createDefaultParams(n.type) } as AnyEffectNode)
          : n
      ),
      false
    )
    if (targetNode) {
      pushFeedback('info', `${tr("已重置")} · ${tr(targetNode.name)}`, {
        actionLabel: tr('撤销'),
        onAction: () => change({ type: 'undo' })
      })
    }
  }, [effects, commitEffectsList, pushFeedback])

  const draftEffectStrength = useCallback((id: string, strength: number) => {
    setActivePresetId(null)
    commitEffectsList(effects.map(n => n.id === id ? { ...n, strength } : n), true)
  }, [effects, commitEffectsList])

  const draftEffectParams = useCallback((id: string, patch: Record<string, unknown>) => {
    setActivePresetId(null)
    commitEffectsList(
      effects.map(n =>
        n.id === id ? ({ ...n, params: { ...n.params, ...patch } } as AnyEffectNode) : n
      ),
      true
    )
  }, [effects, commitEffectsList])

  const replaceEffectParams = useCallback((id: string, patch: Record<string, unknown>) => {
    setActivePresetId(null)
    commitEffectsList(
      effects.map(n =>
        n.id === id ? ({ ...n, params: { ...n.params, ...patch } } as AnyEffectNode) : n
      ),
      false
    )
  }, [effects, commitEffectsList])

  // === CREATIVE LAYER MUTATIONS (Phase 2 Anti-Disorientation) ===
  // Layer gestures preserve stack order and commit exactly one document history entry.
  const selectionIds=useMemo(()=>{
    const present=layers.filter(l=>multiLayer.includes(l.id)).map(l=>l.id)
    return present.includes(activeLayer.id)?present:[activeLayer.id]
  },[multiLayer,layers,activeLayer.id])
  function chooseGroup(ids:string[]){
    setMultiLayer(ids)
    setSelectedLayerId(ids.at(-1)??'layer-base')
    keyScope.current='layers'
    setSelectedEffectId(null);setPanel('effects')
    setLeftTab('layers');setShowPresets(true)
    if(singlePanel)setShowInspector(false)
  }
  function publishLayers(next:{layers:CreativeLayer[];ids:string[]}){
    replace({layers:next.layers})
    chooseGroup(next.ids)
    getRootEl()?.focus({preventScroll:true})
    setTransformMode(next.ids.length>1||next.layers.some(l=>next.ids.includes(l.id)&&l.kind==='image'))
  }
  function failLayer(err:unknown){pushFeedback('error',(err as Error).message||ui("图层操作失败"))}
  function verifySource(at:ImageRecipe){
    if(currentRecipe.current!==at||!getRootEl()?.isConnected||operation.current)throw Error(ui("文档已更改，请重试"))
  }
  async function importLayers(items?:Array<string|File>){
    if(!session||busy||cropDraft||penMode||painting)return
    const at=recipe
    const files=items??await invoke<string[]>('creativePickImages')
    if(!files.length)return
    if(layers.length+files.length>32)throw Error(ui("最多支持 32 个图层，未导入"))
    const incoming:CreativeLayer[]=[]
    for(const file of files){verifySource(at);incoming.push(await importImageSource(file))}
    verifySource(at)
    publishLayers(spliceCreative(layers,[],incoming))
    pushFeedback('success',ui("已添加 ")+incoming.length+ui(" 个图片图层"))
  }
  const initialLayersUsed=useRef(false)
  useEffect(()=>{
    const paths=(asset as Asset & {initialLayers?:string[]}).initialLayers
    if(!session||busy||initialLayersUsed.current||!paths?.length)return
    initialLayersUsed.current=true
    void importLayers(paths).catch(failLayer)
  },[session,busy,asset])
  const layerImport=useRef(importLayers)
  layerImport.current=importLayers
  useEffect(()=>{
    if(!standaloneWindow)return
    return onPrismPayload(raw=>{
      const paths=(raw as {creativePaths?:string[]})?.creativePaths
      if(paths?.length)void layerImport.current(paths).catch(failLayer)
    })
  },[standaloneWindow])
  async function layerPng(target:CreativeLayer){
    if(!session)throw Error(ui("图片尚未就绪"))
    const source=target.kind==='base'
    const index=layers.indexOf(target)
    const only={...target,visible:true,opacity:100,blendMode:'source-over' as const}
    const part=source?[only]:target.kind==='adjustment'?[...layers.slice(0,index),only]:[{...createBaseLayer(),visible:false},only]
    const out=document.createElement('canvas')
    const release=await prepareCreative(part)
    try{
      await ensureLayersFonts(part)
      const {registry,missing}=await resolveLuts([...activeLuts(recipe.effects),...part.flatMap(l=>activeLuts(l.effects))],loadCube,lutRegistry)
      if(missing.length)throw Error('LUT unavailable · '+missing.join(', '))
      renderImageEdit(out,session.source,{...recipe,layers:part},Infinity,registry,previewSession.getEngine())
      return out.toDataURL('image/png')
    }finally{release();out.width=out.height=0}
  }
  async function handleLayerAction(action:'copy'|'cut'|'paste'|'duplicate'|'delete'|'paint'|'transform'|'new'|'library',target?:string){
    if(!session||busy||cropDraft||penMode||painting)return
    const at=recipe
    const ids=target&&!selectionIds.includes(target)?[target]:selectionIds
    const chosen=layers.filter(l=>ids.includes(l.id))
    if(!chosen.length)return
    if(action==='library'){await invoke('creativeLibraryOpen');return}
    if(action==='new'){await importLayers();return}
    if(action==='transform'){
      if(!chosen.some(transformable))throw Error(ui("请选择可见且未锁定的图片或文字图层"))
      setTransformMode(!transformMode)
      return
    }
    if(action==='paste'){
      const incoming=await pasteToPrism()
      try{
        verifySource(at)
        const next=spliceCreative(layers,ids,incoming.layers)
        const {registry,missing}=await resolveLuts(next.layers.flatMap(l=>activeLuts(l.effects)),loadCube,lutRegistry)
        if(missing.length)throw Error(ui("无法载入 LUT · ")+missing.join(', '))
        verifySource(at);setLutRegistry(registry);publishLayers(next)
      }finally{setTimeout(incoming.release,1200)}
      return
    }
    if(action==='paint'){
      if(chosen.length!==1||activeLayer.kind==='adjustment'||activeLayer.locked)throw Error(ui("请选择一个未锁定的图像、文字或纯色图层"))
      const saved=activeLayer.paintSession
      const baseKey=saved?.baseKey??await storeImage(await layerPng(activeLayer))
      const source=await loadImageKey(baseKey)
      verifySource(at)
      setPainting({source,strokes:saved?.strokes??[],id:activeLayer.id,baseKey})
      return
    }
    if(action==='delete'){publishLayers(removeCreative(layers,ids));return}
    const cut=action==='cut'?removeCreative(layers,ids):null
    const base=chosen.find(l=>l.kind==='base')
    const bitmap=base?{...await createPngLayer(base.name,await layerPng(base)),opacity:base.opacity,visible:base.visible,blendMode:base.blendMode}:undefined
    verifySource(at)
    if(action==='duplicate'){publishLayers(duplicateCreative(layers,ids,bitmap));return}
    const previews=[]
    for(const l of chosen){
      const key=l===base?bitmap!.imageKey!:await storeImage(await layerPng(l))
      previews.push({key,name:l.name,opacity:l.opacity,visible:l.visible,blend:l.blendMode})
    }
    verifySource(at)
    await writeLayers({version:1,origin:'prism',layers:chosen.map(l=>l===base?bitmap!:l),previews})
    if(cut){verifySource(at);publishLayers(cut)}
    pushFeedback('success',(cut?ui("已剪切 "):ui("已复制 "))+ids.length+ui(" 层 · 可粘贴到画册"))
  }
  async function applyPaint(png:string,strokes:Stroke[]){
    if(!painting)return
    const at=recipe,index=layers.findIndex(l=>l.id===painting.id)
    if(index<0)throw Error(ui("原图层已更改"))
    const previous=layers[index]
    const next=layers.slice()
    const key=await storeImage(png)
    const paintSession={baseKey:painting.baseKey,strokes}
    verifySource(at)
    if(previous.paintSession){
      next[index]={...previous,imageKey:key,paintSession}
      publishLayers({layers:next,ids:[previous.id]})
    }else{
      next[index]={...previous,visible:false}
      const extra={...createImageOverlayLayer((previous.name+ui(" · 修绘")).slice(0,48),''),scale:1,imageKey:key,imageDataUrl:undefined,paintSession,
        opacity:previous.opacity,blendMode:previous.blendMode}
      publishLayers(spliceCreative(next,[previous.id],[extra]))
    }
    setPainting(null)
  }
  function layerDrop(event:React.DragEvent<HTMLElement>){
    const files=Array.from(event.dataTransfer.files).filter(f=>f.type.startsWith('image/'))
    if(!files.length)return
    event.preventDefault();event.stopPropagation()
    void importLayers(files).catch(failLayer)
  }
  function layerPaste(event:React.ClipboardEvent<HTMLElement>){
    if((event.target as HTMLElement).closest('input,textarea,[contenteditable=true]')||painting||penMode)return
    const files=Array.from(event.clipboardData.files).filter(f=>f.type.startsWith('image/'))
    if(!files.length)return
    clearTimeout(pasteTimer.current)
    event.preventDefault();event.stopPropagation()
    void importLayers(files).catch(failLayer)
  }
  function routePanel(event:React.PointerEvent<HTMLElement>){
    const target=event.target as HTMLElement
    if(target.closest('[data-layer-panel],[data-left-tab=layers],[data-creative-transform],[data-canvas-text-layer]'))keyScope.current='layers'
    else if(target.closest('.iep-chain, .iep-drawer-right, [data-effect-id], [data-effect-chain], .prism-effect-chain, .iep-tool-panel'))keyScope.current='effects'
  }
  const interaction={onDrop:layerDrop,onPaste:layerPaste,onPointerDownCapture:routePanel,
    onDragOver:(e:React.DragEvent<HTMLElement>)=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}


  const handleSelectLayer = useCallback((id: string,event?:React.MouseEvent) => {
    const ids=selectCreative(layers,selectionIds,activeLayer.id,id,!!event?.shiftKey,!!(event?.ctrlKey||event?.metaKey))
    const active=ids.includes(id)?id:ids.at(-1)??id
    keyScope.current='layers'
    setTransformMode(ids.length>1||layers.find(l=>l.id===active)?.kind==='image')
    setMultiLayer(ids);setSelectedLayerId(active)
    setPanel('effects')
    const target = layers.find(l => l.id === active)
    if (target?.kind === 'adjustment'||target?.kind==='image') {
      setSelectedEffectId(target.effects?.[0]?.id ?? null)
    } else {
      setSelectedEffectId(recipe.effects?.[0]?.id ?? null)
    }
  }, [layers, recipe.effects,selectionIds,activeLayer.id])

  const addAdjustmentLayer = useCallback(() => {
    if(layers.length>=32)return pushFeedback('error',ui("最多支持 32 个图层"))
    const count = layers.filter(l => l.kind === 'adjustment').length + 1
    const adj = createAdjustmentLayer(`${tr('调整图层')} ${count}`)
    const next = [...layers, adj]
    // Strictly select the newly created adjustment layer in place; NEVER auto-open Tool Library!
    setPanel('effects')
    keyScope.current='layers';setMultiLayer([]);setTransformMode(false);setSelectedLayerId(adj.id)
    setSelectedEffectId(null)
    setLeftTab('layers')
    replace({ layers: next })
    pushFeedback('success', `${tr('新建')} · ${adj.name}`, { detail: tr('从右侧选择效果，或拖到这里') })
  }, [layers, recipe, pushFeedback])

  const addTextLayer = useCallback(() => {
    if(layers.length>=32)return pushFeedback('error',ui("最多支持 32 个图层"))
    const count = layers.filter(l => l.kind === 'text').length + 1
    const txt = createTextLayer(`${tr('文字图层')} ${count}`, tr('双击编辑文字'))
    const next = [...layers, txt]
    keyScope.current='layers';setMultiLayer([]);setTransformMode(false);setSelectedLayerId(txt.id)
    requestAnimationFrame(() => getRootEl()?.querySelector<HTMLTextAreaElement>('.ilm-textarea')?.select())
    setLeftTab('layers')
    replace({ layers: next })
    pushFeedback('success', `${tr('新建')} · ${txt.name}`, { detail: tr('拖动移动文字位置 · 双击原地编辑内容') })
  }, [layers, recipe, pushFeedback])

  const addSolidLayer = useCallback(() => {
    if(layers.length>=32)return pushFeedback('error',ui("最多支持 32 个图层"))
    const count = layers.filter(l => l.kind === 'solid').length + 1
    const sol = createSolidLayer(`${tr('纯色')} ${count}`)
    const next = [...layers, sol]
    keyScope.current='layers';setMultiLayer([]);setTransformMode(false);setSelectedLayerId(sol.id)
    setLeftTab('layers')
    replace({ layers: next })
    pushFeedback('success', `${tr('新建')} · ${sol.name}`)
  }, [layers, recipe, pushFeedback])

  const updateLayer = useCallback((id: string, patch: Partial<CreativeLayer>, commitNow = false) => {
    const next = layers.map(l => l.id === id ? { ...l, ...patch } : l)
    if (commitNow) replace({ layers: next })
    else draft({ layers: next })
  }, [layers, recipe])

  const updateTextStyle = useCallback((id: string, patch: Partial<TextLayerStyle>, commitNow = false) => {
    // Legacy text presets specify only a boolean. Explicitly replace a previous
    // numeric style so a light preset cannot inherit an old heavy weight.
    const style = patch.bold !== undefined && patch.fontWeight === undefined
      ? { ...patch, fontWeight:patch.bold ? 700 : 400 } : patch
    const next = layers.map(l => l.id === id && l.text ? { ...l, text: { ...l.text, ...style } } : l)
    if (commitNow) replace({ layers: next })
    else draft({ layers: next })
  }, [layers, recipe])

  function reorderLayer(from:number,to:number) {
    try{replace({layers:moveCreative(layers,selectionIds,from,to)})}
    catch(e){failLayer(e)}
  }

  // P0-02: Native Windows window drag & double-click maximize on topbar empty areas
  const handleTopbarMouseDown = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || e.detail > 1) return
    const el = e.target as HTMLElement | null
    if (!el || el.closest('button, input, select, textarea, a, [role="button"], [role="slider"], .sk-btn')) return
    void startWindowDrag().catch(() => {})
  }, [])

  const handleTopbarDoubleClick = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement | null
    if (!el || el.closest('button, input, select, textarea, a, [role="button"], [role="slider"], .sk-btn')) return
    void invoke('windowMaximize').catch(() => {
      setMaximized(v => !v)
    })
  }, [])

  // === LUT PICKER ===
  const handlePickLut = useCallback(async (nodeId: string) => {
    try {
      setError('')
      const picked = await invoke<{ lutId: string; name: string; text: string } | null>('imageEditorPickLut')
      if (!picked) return
      const parsed = parseCubeLut(picked.text, picked.name)
      setLutRegistry(prev => {
        const next = new Map(prev)
        next.set(picked.lutId, parsed)
        return next
      })
      replaceEffectParams(nodeId, {
        lutId: picked.lutId,
        lutName: parsed.title || picked.name,
        lutKind: parsed.kind,
        lutSize: parsed.size
      })
      setStatus(tr("已加载 {} LUT：{}（{}{}）", parsed.kind.toUpperCase(), parsed.title, parsed.size, parsed.kind === '3d' ? `³` : ''))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [replaceEffectParams])

  // === PRESETS APPLY / SAVE / DELETE / IMPORT / EXPORT ===
  // Presets imported after opening the document can also reference local cubes.
  useEffect(() => {
    const nodes = [...userPresets.flatMap(p => p.effects), ...(recipe.effects ?? []),
      ...(recipe.layers ?? []).flatMap(layer => layer.effects ?? [])]
    if (!nodes.some(n => n.type === 'lut' && n.params.lutId && !lutRegistry.has(n.params.lutId))) return
    let live = true
    void resolveLuts(nodes, loadCube, lutRegistry).then(({ registry }) => {
      if (live && registry.size > lutRegistry.size) setLutRegistry(prev => new Map([...registry, ...prev]))
    })
    return () => { live = false }
  }, [userPresets, lutRegistry, history.current])

  const handleApplyPreset = useCallback((preset: EditorPreset) => {
    const cloned = preset.effects.map(cloneEffectNode)
    setActivePresetId(preset.id)
    setSelectedEffectId(cloned[0]?.id ?? null)
    setPanel(cloned.length ? 'adjust' : 'effects')
    setAllBypassed(false)
    commitEffectsList(cloned)
    setStatus(`${tr("外观预设")} · ${preset.builtIn ? tr(preset.name) : preset.name}`)
  }, [commitEffectsList])

  const handleSaveUserPreset = useCallback(async (name: string) => {
    const nextPreset: EditorPreset = {
      id: `user-${Date.now().toString(36)}`,
      name,
      category: 'user',
      categoryLabel: tr('我的'),
      description: tr("包含 {} 个效果节点", effects.length),
      builtIn: false,
      effects: effects.map(cloneEffectNode)
    }
    const nextList = [nextPreset, ...userPresets]
    setUserPresets(nextList)
    setActivePresetId(nextPreset.id)
    try {
      await invoke('imageEditorSavePresets', { presets: nextList })
      setStatus(tr("已保存我的外观预设「{}」", name))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [effects, userPresets])

  const handleDeleteUserPreset = useCallback(async (id: string) => {
    const nextList = userPresets.filter(p => p.id !== id)
    setUserPresets(nextList)
    if (activePresetId === id) setActivePresetId(null)
    try {
      await invoke('imageEditorSavePresets', { presets: nextList })
      setStatus(tr('已删除自定义预设'))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [userPresets, activePresetId])

  const handleExportPreset = useCallback(async (preset: EditorPreset) => {
    try {
      const json = JSON.stringify({ format: 'ir-studio-look-v1', preset }, null, 2)
      const savedPath = await invoke<string | null>('imageEditorExportPreset', { name: `${preset.name}.json`, json })
      if (savedPath) setStatus(tr("已导出预设至 {}", savedPath))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  const handleImportPreset = useCallback(async () => {
    try {
      const raw = await invoke<string | null>('imageEditorImportPreset')
      if (!raw) return
      const parsed = JSON.parse(raw)
      const candidate = parsed?.preset ?? parsed
      if (!candidate || typeof candidate.name !== 'string' || !Array.isArray(candidate.effects)) {
        throw new Error(tr("预设 JSON 格式无效"))
      }
      const validNodes = candidate.effects.filter(validEffectNode).map(cloneEffectNode)
      const imported: EditorPreset = {
        id: `user-${Date.now().toString(36)}`,
        name: candidate.name.slice(0, 40),
        category: 'user',
        categoryLabel: tr('我的'),
        description: candidate.description || tr("导入外观（{} 个节点）", validNodes.length),
        builtIn: false,
        effects: validNodes
      }
      const nextList = [imported, ...userPresets]
      setUserPresets(nextList)
      await invoke('imageEditorSavePresets', { presets: nextList })
      handleApplyPreset(imported)
      setStatus(tr("已导入并应用外观预设「{}」", imported.name))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [userPresets, handleApplyPreset])

  // === VIEWPORT CURSOR-ANCHORED WHEEL ZOOM & SPACEBAR PAN ===
  const handleStageWheel = useCallback((e: ReactWheelEvent<HTMLElement>) => {
    if (!geom || !stageRef.current) return
    e.preventDefault()
    const rect = stageRef.current.getBoundingClientRect()
    const cx = e.clientX - rect.left - rect.width * 0.5
    const cy = e.clientY - rect.top - rect.height * 0.5
    const curZoom = fitMode ? fitZoom : zoom
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
    const nextZoom = Math.max(0.1, Math.min(8, curZoom * factor))
    const ratio = nextZoom / Math.max(1e-4, curZoom)
    setFitMode(false)
    setZoom(nextZoom)
    setPan(prev => ({
      x: cx - (cx - prev.x) * ratio,
      y: cy - (cy - prev.y) * ratio
    }))
  }, [geom, fitMode, fitZoom, zoom])

  const handleStagePointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (!spaceDown && e.button !== 1) return
    e.preventDefault()
    setIsPanning(true)
    e.currentTarget.setPointerCapture(e.pointerId)
    panDragRef.current = { startX: e.clientX, startY: e.clientY, initX: pan.x, initY: pan.y }
  }, [spaceDown, pan])

  const handleStagePointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (panDragRef.current) {
      setPan({
        x: panDragRef.current.initX + (e.clientX - panDragRef.current.startX),
        y: panDragRef.current.initY + (e.clientY - panDragRef.current.startY)
      })
      return
    }
    // Live RGB cursor color readout from rendered canvas
    const c = canvas.current
    if (!c || !c.width || !c.height) return
    const rect = c.getBoundingClientRect()
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      if (rgbReadout) setRgbReadout(null)
      return
    }
    const px = Math.max(0, Math.min(c.width - 1, Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width)))
    const py = Math.max(0, Math.min(c.height - 1, Math.floor(((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height)))
    try {
      const data = c.getContext('2d')?.getImageData(px, py, 1, 1).data
      if (data) setRgbReadout({ r: data[0], g: data[1], b: data[2] })
    } catch { /* ignore */ }
  }, [rgbReadout])

  const handleStagePointerUp = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (!panDragRef.current) return
    panDragRef.current = null
    setIsPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }, [])

  // === KEYBOARD SHORTCUTS (C / Enter / Esc / Space / Ctrl+Z / Ctrl+Y / Ctrl+S) ===
  function handleKeys(event: KeyboardEvent<HTMLElement>) {
    if(boardOpen)return
    event.stopPropagation()
    if(penMode||painting)return
    const target = event.target as HTMLElement
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    if (target.closest('[data-font-popup]') || document.querySelector('[data-font-popup]')) return
    const inInput = target.isContentEditable || !!target.closest('input,textarea,select,[role=textbox]')

    if(manageDrafts)return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (!busy && closeTarget) cancelClosing()
      else if (!busy && namingExport) cancelExport()
      else if (!busy && cropDraft) cancelCropMode()
      else if (panel !== 'effects') browseEffects()
      else requestClose('editor')
      return
    }
    if (cropDraft && !busy && !closeTarget && !namingExport && !inInput && event.key === 'Enter') {
      event.preventDefault()
      applyCropMode()
      return
    }
    if (!inInput && event.code === 'Space' && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      setSpaceDown(true)
      return
    }
    if (!session || busy || closeTarget || namingExport||manageDrafts) return

    const command = event.ctrlKey || event.metaKey
    if (inInput && !(command && event.key.toLowerCase() === 's')) return
    const keyName=event.key.toLowerCase()
    if(!cropDraft&&!inInput&&!event.altKey){
      if(!command&&(keyName==='p'||keyName==='b')){
        event.preventDefault();if(!cutting)setPenMode(keyName==='b'?'brush':'pen');return
      }
      if(command&&(keyName==='j'||keyName==='t')){
        event.preventDefault();if(!event.repeat)void handleLayerAction(keyName==='j'?'duplicate':'transform').catch(failLayer);return
      }
      const layerFocus=keyScope.current==='layers'||(!selectedEffect&&!inInput&&!readEffect())
      if(layerFocus&&command&&!event.altKey&&['[',']','a'].includes(keyName)){
        event.preventDefault()
        if(keyName==='a')chooseGroup(layers.filter(l=>l.kind!=='base'&&!l.locked).map(l=>l.id))
        else{
          const by=keyName==='['?-1:1
          const indices=layers.map((l,i)=>selectionIds.includes(l.id)?i:-1).filter(i=>i>=0)
          const from=by>0?indices.at(-1):indices[0]
          if(from!==undefined&&layers[from+by]){
            try{replace({layers:moveCreative(layers,selectionIds,from,from+by)})}catch(e){failLayer(e)}
          }
        }
        return
      }
      if(layerFocus||(command&&keyName==='v'&&!selectedEffect&&!readEffect())){
        if(command&&keyName==='v'){
          // Allow a native clipboard bitmap to win before the internal layer fallback.
          clearTimeout(pasteTimer.current)
          pasteTimer.current=window.setTimeout(()=>void handleLayerAction('paste').catch(failLayer),80)
          return
        }
        if((command&&['x','c','d'].includes(keyName))||keyName==='delete'||keyName==='backspace'){
          if(keyName==='c'&&!window.getSelection()?.isCollapsed)return
          event.preventDefault()
          if(!event.repeat)void handleLayerAction(keyName==='x'?'cut':keyName==='c'?'copy':keyName==='d'?'duplicate':'delete').catch(failLayer)
          return
        }
      }
    }
    const shortcut = effectKey(event.key, command, event.shiftKey, event.altKey)
    if (!cropDraft && shortcut && !inInput) {
      if (shortcut !== 'paste' && !selectedEffect) return
      if (shortcut === 'copy' && !window.getSelection()?.isCollapsed) return
      event.preventDefault()
      if (event.repeat) return
      if (shortcut === 'paste') pasteEffect(selectedEffect?.id)
      else if (selectedEffect) {
        if (shortcut === 'duplicate') duplicateEffect(selectedEffect.id)
        else if (shortcut === 'delete') deleteEffect(selectedEffect.id)
        else transferEffect(selectedEffect.id, shortcut === 'cut')
      }
      return
    }

    if (!inInput && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const k = event.key.toLowerCase()
      if (k === 'c') {
        event.preventDefault()
        if (cropDraft) cancelCropMode()
        else enterCropMode()
        return
      }
      if (k === 'h') {
        event.preventDefault()
        setGuideMode(prev => {
          const next: CanvasGuideMode = prev === 'hidden' ? 'auto' : 'hidden'
          pushFeedback('info', next === 'hidden' ? tr('已隐藏画布辅助线（按 H 恢复）') : tr('已恢复画布辅助线'))
          return next
        })
        return
      }
      if (event.key === '\\') {
        event.preventDefault()
        if (!cropDraft) { setSplitCompare(false); setCompare(v => !v) }
        return
      }
      if (k === 'y' && !event.repeat) {
        event.preventDefault()
        if (!cropDraft) { setSplitCompare(false); setHoldCompareY(true) }
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        const anyOpen = showPresets || showInspector
        setShowPresets(!anyOpen && !singlePanel)
        setShowInspector(!anyOpen)
        return
      }
      if (k === '0') {
        event.preventDefault()
        setFitMode(true); setPan({ x: 0, y: 0 })
        return
      }
      if (k === '1') {
        event.preventDefault()
        setFitMode(false); setZoom(1); setPan({ x: 0, y: 0 })
        return
      }
    }

    if (!command || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'z' || key === 'y') {
      event.preventDefault()
      if (!cropDraft) change({ type: key === 'y' || event.shiftKey ? 'redo' : 'undo' })
    } else if (key === 's') {
      event.preventDefault()
      if (dirty || cropDraft || returnSession) void perform('save')
    }
  }

  function handleKeyUp(event: KeyboardEvent<HTMLElement>) {
    if (event.code === 'Space') {
      setSpaceDown(false)
      setIsPanning(false)
      panDragRef.current = null
    } else if (event.key.toLowerCase() === 'y') {
      setHoldCompareY(false)
    }
  }

  function cancelExport() {
    setExportName(undefined)
    setError('')
    setStatus(tr('已取消另存'))
    requestAnimationFrame(() => getRootEl()?.querySelector<HTMLButtonElement>('[data-editor-export]')?.focus())
  }

  const outDimensions = session && imageEditGeometry(
    cropDraft
      ? { ...recipe, angle: cropDraft.angle, left: 0, right: 0, top: 0, bottom: 0, cropRect: cropDraft.rect }
      : recipe,
    session.source.naturalWidth,
    session.source.naturalHeight
  )

  const displayedLayers = previewRecipe.layers ?? layers
  const textBoxes = useMemo(() => {
    const boxes = new Map<string, { width: number; height: number }>()
    const visible = displayedLayers.filter(layer => layer.kind === 'text' && layer.visible && !layer.locked)
    if (!visible.length) return boxes
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return boxes
    for (const layer of visible) {
      const { boxW, boxH } = measureTextLayer(ctx, layer, 1000)
      const scale = (layer.scale ?? 1) * displayWidth / 1000
      boxes.set(layer.id, { width: boxW * scale + 12, height: boxH * scale + 12 })
    }
    return boxes
  }, [displayedLayers, displayWidth, fontRevision])

  async function packagePrism(){
    if(!session||busy||operation.current||cropDraft)return
    setBusy('export')
    try{
      const path=await invoke<string|null>('prismBundle',{filePath:asset.path,assetId:asset.id,sourceVersion:session.sourceVersion,
        recipe:{...recipe,grade:recipe.grade??flat,straighten:recipe.straighten??0,effects:recipe.effects??[]}})
      if(path)pushFeedback('success',ui('已导出完整工程'))
    }catch(e){failLayer(e)}finally{setBusy(undefined)}
  }
  const innerContent = (
    <>
      {boardOpen&&session&&<CreativeBoard asset={asset} source={session.source} recipe={recipe} registry={lutRegistry} initialId={selectedLayerId}
        close={()=>setBoardOpen(false)} apply={doc=>{replace(doc);setBoardOpen(false);chooseGroup([doc.layers.at(-1)!.id]);setLeftTab('layers');setShowPresets(true)}}/>}
      {penMode&&session&&(recipe.person?.enabled&&(penMode==='repair'||(penMode==='brush'&&activeLayer.kind==='base'))
        ?<PersonRepair source={session.source} person={recipe.person} title={asset.name}
          close={()=>setPenMode(null)} apply={person=>{replace({person});setPenMode(null)}}/>
        :<PrismSelection source={session.source} recipe={recipe} layers={layers} activeId={activeLayer.id}
          registry={lutRegistry} initialBrush={penMode==='brush'} onClose={()=>setPenMode(null)}
          onLayers={(next:CreativeLayer[],selectedId:string)=>{
            replace({layers:next});chooseGroup([selectedId]);setPenMode(null)
          }}/>) }
      {painting&&<PaintSession session={painting} close={()=>setPainting(null)} apply={applyPaint}/>}
      <div lang={inEnglish() ? 'en' : 'zh-CN'} className="ie-workspace iep-workspace" inert={Boolean(closeTarget) || namingExport||boardOpen}>
        {/* === IR PRISM SLIM TOPBAR (Native Window Drag + Double-Click Maximize on empty area) === */}
        <header
          className="ie-header iep-topbar prism-topbar"
          data-editor-drag-bar="true"
          onMouseDown={handleTopbarMouseDown}
          onDoubleClick={handleTopbarDoubleClick}
        >
          {/* Left: Clean IR Prism Brand Identity + Minimal File/View Menu */}
          <div className="prism-brand-wrap">
            <button
              type="button"
              className={`prism-brand-btn ${brandMenuOpen ? 'is-open' : ''}`}
              data-prism-brand="true"
              aria-haspopup="menu"
              aria-expanded={brandMenuOpen}
              onClick={e => { e.stopPropagation(); setBrandMenuOpen(v => !v) }}
              title={tr('IR Prism · 文件与视图菜单')}
            >
              <svg className="prism-logo-mark" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 1.6L14.2 13.2H1.8L8 1.6Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                <path d="M8 1.6L10.4 13.2" stroke="var(--accent)" strokeWidth="1.2" opacity="0.9" />
              </svg>
              <h1 id="ie-title">IR Prism</h1>
              <ChevronDown size={12} className="prism-brand-caret" />
            </button>

            {brandMenuOpen && (
              <div className="prism-brand-menu" role="menu" onClick={e => e.stopPropagation()}>
                <div className="prism-menu-meta" title={asset.path}>
                  <strong>{asset.name}</strong>
                  <span>{outDimensions ? `${outDimensions.width} × ${outDimensions.height} px · sRGB` : tr('读取中…')}</span>
                </div>
                {standaloneWindow&&!returnSession&&<>
                  <button role="menuitem" className="prism-menu-item" data-prism-drafts onClick={()=>{setBrandMenuOpen(false);setManageDrafts(true)}}>{ui('本地草稿')}</button>
                  <button role="menuitem" className="prism-menu-item" data-open-package onClick={()=>{setBrandMenuOpen(false);void invoke('choosePrismBundle').catch(failLayer)}}>{ui('打开 Prism 工程…')}</button>
                  <button role="menuitem" className="prism-menu-item" data-export-package disabled={!session||!!busy||!!cropDraft}
                    title={ui('包括原始图片、文字、隐藏图层与 LUT，请检查后分享')} onClick={()=>{setBrandMenuOpen(false);void packagePrism()}}>{ui('导出完整工程（含原图）…')}</button>
                </>}
                {onPickLocalFile && (
                  <>
                    <span className="prism-menu-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="prism-menu-item"
                      onClick={() => { setBrandMenuOpen(false); onPickLocalFile() }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <FolderOpen size={12} />{tr('打开本地图片…')}
                      </span>
                    </button>
                  </>
                )}
                <span className="prism-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="prism-menu-item"
                  onClick={() => { togglePresets(); setBrandMenuOpen(false) }}
                >
                  <span>{showPresets ? tr('隐藏左侧预设抽屉') : tr('显示左侧预设抽屉')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="prism-menu-item"
                  onClick={() => { setShowInspector(v => !v); setBrandMenuOpen(false) }}
                >
                  <span>{showInspector ? tr('隐藏右侧面板') : tr('显示右侧面板')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="prism-menu-item"
                  onClick={() => { setFitMode(true); setPan({ x: 0, y: 0 }); setBrandMenuOpen(false) }}
                >
                  <span>{tr('重置画布视图')}</span>
                  <kbd>0</kbd>
                </button>
                <span className="prism-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="prism-menu-item is-danger"
                  disabled={recipesMatch(recipe, originalRecipe) || Boolean(cropDraft)}
                  onClick={() => {
                    setSelectedEffectId(null)
                    setActivePresetId(null)
                    replace(originalRecipe)
                    setBrandMenuOpen(false)
                    pushFeedback('info', tr('已还原至原图初始状态'), { actionLabel: tr('撤销'), onAction: () => change({ type: 'undo' }) })
                  }}
                >
                  <span>{tr('还原原图（清空全部修改）')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Center: Focused Zoom, Crop, Split Compare, Original Compare, Undo/Redo */}
          <div className="iep-mid-tools prism-mid-bar ir-island" role="toolbar" aria-label={tr('核心编辑工具')}>
            <div className="prism-tool-seg">
              <button
                type="button"
                className="prism-tbtn is-icon"
                aria-label={tr('缩小')}
                title={tr('缩小画布')}
                disabled={!session}
                onClick={() => { setFitMode(false); setZoom(z => Math.max(0.1, (fitMode ? fitZoom : z) / 1.25)) }}
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className="prism-tbtn prism-zoom-num"
                title={tr("点击切换 100% / 适应窗口 (0 / 1)")}
                disabled={!session}
                onClick={() => {
                  if (fitMode) { setFitMode(false); setZoom(1); setPan({ x: 0, y: 0 }) }
                  else { setFitMode(true); setPan({ x: 0, y: 0 }) }
                }}
              >
                {Math.round(effectiveZoom * 100)}%
              </button>
              <button
                type="button"
                className="prism-tbtn is-icon"
                aria-label={tr('放大')}
                title={tr('放大画布')}
                disabled={!session}
                onClick={() => { setFitMode(false); setZoom(z => Math.min(8, (fitMode ? fitZoom : z) * 1.25)) }}
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className={`prism-tbtn ${fitMode ? 'is-active' : ''}`}
                aria-pressed={fitMode}
                disabled={!session}
                title={tr('适应窗口 (0)')}
                onClick={() => { setFitMode(true); setPan({ x: 0, y: 0 }) }}
              >
                {tr('适应')}
              </button>
              <button
                type="button"
                className={`prism-tbtn ${!fitMode && Math.abs(zoom - 1) < 0.01 ? 'is-active' : ''}`}
                aria-pressed={!fitMode && Math.abs(zoom - 1) < 0.01}
                disabled={!session}
                title={tr('原始 100% 像素 (1)')}
                onClick={() => { setFitMode(false); setZoom(1); setPan({ x: 0, y: 0 }) }}
              >
                100%
              </button>
            </div>

            <i className="prism-vsep" aria-hidden="true" />

            <div className="prism-tool-seg">
              <button
                type="button"
                className={`prism-tbtn ${cropDraft ? 'is-active' : ''}`}
                data-crop-toggle="true"
                aria-pressed={Boolean(cropDraft)}
                disabled={!session || !!busy}
                title={tr('画布裁剪与旋转拉直 (C)')}
                onClick={() => (cropDraft ? cancelCropMode() : enterCropMode())}
              >
                <Crop size={14} /><span>{tr('裁剪')}</span>
              </button>
              <button
                type="button"
                className={`prism-tbtn ${splitCompare ? 'is-active' : ''}`}
                data-split-toggle="true"
                disabled={!session || !!busy || Boolean(cropDraft)}
                aria-pressed={splitCompare}
                title={tr("左右分屏对比（默认 1px 极细线，点击唤醒拖动手柄）")}
                onClick={() => {
                  setCompare(false)
                  setSplitCompare(v => {
                    const next = !v
                    setSplitHandleAwake(false)
                    return next
                  })
                }}
              >
                <Columns2 size={14} /><span>{tr('分屏')}</span>
              </button>
              <button
                type="button"
                className={`prism-tbtn ${compare || holdCompareY ? 'is-active' : ''}`}
                disabled={!session || !!busy || Boolean(cropDraft)}
                aria-pressed={compare || holdCompareY}
                title={tr("对比原图 (\\\\ 或按住 Y)")}
                onClick={() => { setSplitCompare(false); setSplitHandleAwake(false); setCompare(v => !v) }}
              >
                <Eye size={14} /><span>{tr('原图')}</span>
              </button>
            </div>

            <i className="prism-vsep" aria-hidden="true" />

            <div className="prism-tool-seg">
              <button
                type="button"
                className="prism-tbtn is-icon"
                aria-label={tr('撤销')}
                title={tr('撤销 (Ctrl+Z)')}
                disabled={(!history.past.length && !history.draft) || Boolean(cropDraft)}
                onClick={() => { setCompare(false); change({ type: 'undo' }) }}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="prism-tbtn is-icon"
                aria-label={tr('重做')}
                title={tr('重做 (Ctrl+Y)')}
                disabled={!history.future.length || !!history.draft || Boolean(cropDraft)}
                onClick={() => { setCompare(false); change({ type: 'redo' }) }}
              >
                <Redo2 size={14} />
              </button>
            </div>
          </div>

          {/* Right: Panel Toggles, Dark/Light Neutral Switch, Save (with dirty dot), Export, Close */}
          <div className="ie-actions prism-right-bar">
            <button type="button" data-prism-board className="prism-tbtn" title={ui('图片编辑与标注')}
              disabled={!session||!!busy||!!cropDraft||!!penMode||!!painting} onClick={()=>setBoardOpen(true)}><BoardIcon size={15}/><span>{ui('标注')}</span></button>
            <button type="button" className="prism-tbtn is-icon" data-prism-pen title={ui("钢笔选区 · ")+editorShortcutHint('prism','P')}
              disabled={!session||!!busy||!!cropDraft} onClick={()=>setPenMode('pen')}><PrismPenIcon size={15}/></button>
            <button type="button" className="prism-tbtn is-icon" data-prism-brush title={ui("画笔蒙版 · ")+editorShortcutHint('prism','B')}
              disabled={!session||cutting||!!busy||!!cropDraft} onClick={()=>setPenMode('brush')}><PrismBrushIcon size={15}/></button>
            <button type="button" className="prism-tbtn" hidden={!!returnSession} data-prism-cutout title={ui("本地人物抠图 · 原图层")} disabled={!session||!!busy||!!cropDraft}
              onClick={()=>void personCutout()}><CutoutIcon size={15}/>{cutting?ui("取消"):recipe.person?ui("重抠"):ui("抠图")}</button>
            {recipe.person?.enabled&&<button type="button" className="prism-tbtn" data-prism-repair disabled={cutting||!!busy||!!cropDraft}
              title={tr('恢复误删部分或隐藏背景')} onClick={()=>setPenMode('repair')}>{tr('修补')}</button>}
            {recipe.person&&<button type="button" className="prism-tbtn" data-cutout-toggle disabled={cutting||!!busy||!!cropDraft}
              title={ui("切换原图和抠图 · Ctrl+Z 可撤销")} aria-pressed={recipe.person.enabled}
              onClick={()=>void toggleMatte()}>{recipe.person.enabled?ui("看原图"):ui("显示抠图")}</button>}
            <button
              type="button"
              className={`prism-tbtn is-icon ${showPresets ? 'is-subtle-on' : ''}`}
              aria-label={tr('切换左侧抽屉')}
              title={showPresets ? tr('收起左侧抽屉') : tr('展开左侧抽屉')}
              aria-pressed={showPresets}
              onClick={() => togglePresets()}
            >
              <PanelLeft size={14} />
            </button>
            <button
              type="button"
              className={`prism-tbtn is-icon ${showInspector ? 'is-subtle-on' : ''}`}
              aria-label={tr('切换右侧面板')}
              title={showInspector ? tr('收起右侧面板') : tr('展开右侧面板')}
              aria-pressed={showInspector}
              onClick={() => setShowInspector(v => !v)}
            >
              <PanelRight size={14} />
            </button>
            <button
              type="button"
              className="prism-tbtn is-icon"
              data-prism-theme-toggle="true"
              aria-label={prismTheme === 'dark' ? tr('切换至浅色中性灰模式') : tr('切换至深色中性灰模式')}
              title={prismTheme === 'dark' ? tr('切换至日间中性灰模式') : tr('切换至深色中性灰模式')}
              onClick={togglePrismTheme}
            >
              {prismTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            {!standaloneWindow && (
              <button
                type="button"
                className="prism-tbtn is-icon"
                aria-label={maximized ? tr('还原窗口大小') : tr('最大化编辑器工作区')}
                title={maximized ? tr('还原窗口大小') : tr('最大化编辑器工作区')}
                aria-pressed={maximized}
                data-editor-maximize="true"
                onClick={() => setMaximized(v => !v)}
              >
                {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
            <i className="prism-vsep" aria-hidden="true" />
            <button
              type="button"
              className="ie-primary iep-save-btn prism-save-btn"
              disabled={!session || (!returnSession && !dirty && !cropDraft) || !!busy} data-return-apply={returnSession?'true':undefined}
              onClick={() => void perform('save')}
            >
              <Save size={13} />
              <span>{returnSession?ui("应用并返回"):tr('保存')}</span>
              {(dirty || Boolean(cropDraft)) && <i className="prism-dirty-dot" aria-label={tr('有未保存更改')} />}
            </button>
            <button
              type="button"
              className="prism-tbtn prism-export-btn"
              hidden={!!returnSession}
              data-editor-export
              disabled={!session || !!busy}
              onClick={() => {
                setError('')
                setStatus('')
                setExportName(asset.name.replace(/\.(png|jpe?g|bmp)$/i, '') + (inEnglish() ? '-edited.png' : '-编辑.png'))
              }}
            >
              <ImageDown size={13} /><span>{tr('导出')}</span>
            </button>
            {standaloneWindow ? (
              <>
                <i className="prism-vsep" aria-hidden="true" />
                <button
                  type="button"
                  className="prism-tbtn is-icon"
                  aria-label={tr('最小化窗口')}
                  title={tr('最小化')}
                  onClick={() => void invoke('windowMinimize').catch(() => {})}
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="prism-tbtn is-icon"
                  aria-label={windowMaximized ? tr('还原窗口') : tr('最大化窗口')}
                  title={windowMaximized ? tr('还原窗口') : tr('最大化窗口')}
                  onClick={() => void invoke('windowMaximize').catch(() => {})}
                >
                  {windowMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <CloseButton
                  label={tr('关闭 IR Prism')}
                  size={15}
                  disabled={!!busy}
                  onClick={() => requestClose('editor')}
                />
              </>
            ) : (
              <CloseButton
                label={tr('关闭编辑器')}
                size={15}
                disabled={!!busy}
                onClick={() => requestClose('editor')}
              />
            )}
          </div>
        </header>

        {/* === MAIN WORKSPACE: NATIVE IR DrawerShell LEFT & RIGHT + CENTER STAGE === */}
        <div
          className={`iep-body ${showPresets ? 'has-left' : ''} ${showInspector ? 'has-right' : ''} ${isNarrow ? 'is-narrow' : ''}`}
          style={{
            '--iep-left-w': `${leftWidth}px`,
            '--iep-right-w': `${rightWidth}px`
          } as React.CSSProperties}
        >
          {/* === LEFT COLLAPSIBLE DRAWER: PRESETS | LAYERS DUAL TAB === */}
          <DrawerShell side="left" open={showPresets} overlay={isNarrow}>
            <div className={`iep-drawer-card iep-drawer-left ${showPresets ? 'open' : ''}`}>
              <div className="prism-left-tabs" role="tablist" aria-label={tr('左侧面板切换')}>
                <button
                  type="button"
                  role="tab"
                  data-left-tab="presets"
                  aria-selected={leftTab === 'presets'}
                  className={`prism-left-tab ${leftTab === 'presets' ? 'is-active' : ''}`}
                  onClick={() => {keyScope.current='effects';setLeftTab('presets')}}
                >
                  <Sparkles size={12} /><span>{tr('外观预设')}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  data-left-tab="layers"
                  aria-selected={leftTab === 'layers'}
                  className={`prism-left-tab ${leftTab === 'layers' ? 'is-active' : ''}`}
                  onClick={() => {keyScope.current='layers';setLeftTab('layers')}}
                >
                  <Layers size={12} /><span>{tr('图层')}</span>
                  {layers.length > 1 && <em className="prism-tab-count">{layers.length}</em>}
                </button>
              </div>

              {leftTab === 'presets' ? (
                <PresetBrowser
                  source={session?.source}
                  previewSession={previewSession}
                  lutRegistry={lutRegistry}
                  userPresets={userPresets}
                  currentEffects={effects}
                  activePresetId={activePresetId}
                  onApplyPreset={handleApplyPreset}
                  onSaveUserPreset={handleSaveUserPreset}
                  onDeleteUserPreset={handleDeleteUserPreset}
                  onExportPreset={handleExportPreset}
                  onImportPreset={handleImportPreset}
                  disabled={!session || !!busy || Boolean(cropDraft)}
                />
              ) : (
                <LayerManagerPanel
                  layers={layers}
                  selectedLayerId={activeLayer.id}
                  selectedIds={selectionIds}
                  library={standaloneWindow}
                  onLayerAction={action=>void handleLayerAction(action).catch(failLayer)}
                  onSelectLayer={handleSelectLayer}
                  onAddAdjustmentLayer={addAdjustmentLayer}
                  onAddTextLayer={addTextLayer}
                  onAddSolidLayer={addSolidLayer}
                  onAddImageOverlayLayer={()=>void importLayers().catch(failLayer)}
                  onUpdateLayer={updateLayer}
                  onUpdateTextStyle={updateTextStyle}
                  onPreviewFont={previewFont}
                  onDuplicateLayer={id=>void handleLayerAction('duplicate',id).catch(failLayer)}
                  onDeleteLayer={id=>void handleLayerAction('delete',id).catch(failLayer)}
                  onReorderLayer={reorderLayer}
                  onCommit={() => change({ type: 'commit' })}
                  disabled={!session || !!busy || Boolean(cropDraft)}
                />
              )}

              {!isNarrow && (
                <div
                  className="cs-art-resize-edge left"
                  title={tr('拖动调整左侧抽屉宽度')}
                  onPointerDown={e => resizePanel(e, 'left')}
                />
              )}
            </div>
          </DrawerShell>

          {/* CENTER INTERACTIVE STAGE */}
          <div className="iep-center-col">
            <section
              ref={stageRef}
              className={`ie-stage iep-stage prism-stage ${spaceDown || isPanning ? 'is-pan-cursor' : ''}`}
              data-canvas-matte="prism-neutral"
              aria-label={tr('图片预览画布')}
              onWheel={handleStageWheel}
              onPointerDown={e => {
                pingStagePointer()
                // Click anywhere outside split divider immediately hides the split handle while keeping split active!
                if (splitHandleAwake && !(e.target as HTMLElement | null)?.closest('[data-split-divider="true"]')) {
                  setSplitHandleAwake(false)
                }
                handleStagePointerDown(e)
              }}
              onPointerMove={e => { pingStagePointer(); handleStagePointerMove(e) }}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              onPointerLeave={() => {
                setRgbReadout(null)
                if (guideFadeTimerRef.current !== null) window.clearTimeout(guideFadeTimerRef.current)
                setStagePointerActive(false)
              }}
            >
              <EditorFeedbackToast notice={feedbackNotice} onDismiss={dismissFeedback} />
              {session && geom ? (
                <div
                  className="iep-canvas-viewport"
                  style={{
                    width: displayWidth,
                    height: displayHeight,
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`
                  }}
                >
                  <canvas
                    ref={canvas}
                    className="iep-main-canvas"
                    aria-label={compare ? tr('原图预览') : tr('编辑预览')}
                    style={{ width: displayWidth, height: displayHeight }}
                  />
                  {splitCompare && !cropDraft && (
                    <canvas
                      ref={origCanvas}
                      className="iep-split-orig-canvas"
                      aria-hidden="true"
                      style={{
                        width: displayWidth,
                        height: displayHeight,
                        clipPath: `inset(0 ${(1 - splitRatio) * 100}% 0 0)`
                      }}
                    />
                  )}
                  <EditorCanvasOverlay
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                    orientedWidth={geom.orientedWidth}
                    orientedHeight={geom.orientedHeight}
                    cropMode={Boolean(cropDraft)}
                    cropRect={cropDraft?.rect ?? { x: 0, y: 0, width: geom.orientedWidth, height: geom.orientedHeight }}
                    cropAspect={cropDraft?.aspect ?? 'free'}
                    straightenActive={straightening}
                    guideMode={guideMode}
                    stagePointerActive={stagePointerActive}
                    onRestoreGuides={() => { setGuideMode('auto'); pingStagePointer() }}
                    onChangeCrop={nextRect => setCropDraft(prev => prev ? { ...prev, rect: nextRect } : null)}
                    selectedEffect={selectedEffect}
                    onDraftEffectParams={draftEffectParams}
                    onCommitEffect={() => change({ type: 'commit' })}
                    splitCompare={splitCompare}
                    splitRatio={splitRatio}
                    onChangeSplitRatio={setSplitRatio}
                    splitHandleAwake={splitHandleAwake}
                    onSplitHandleAwakeChange={setSplitHandleAwake}
                    panning={spaceDown || isPanning}
                  />

                  {transformMode&&!cropDraft&&!spaceDown&&!compare&&!inlineEditTextId&&
                    <CreativeTransform layers={layers} ids={selectionIds} w={displayWidth} h={displayHeight}
                      onDraft={next=>draft({layers:next})}
                      onDone={cancel=>change({type:cancel?'cancel':'commit'})}/>}
                  {/* Direct On-Canvas Interactive Text Layer Handles (Drag to position, Double-Click to inline edit!) */}
                  {!cropDraft && !transformMode && displayedLayers.filter(l => l.kind === 'text' && l.visible && !l.locked).map(tl => {
                    const isSel = tl.id === selectedLayerId
                    const isInline = tl.id === inlineEditTextId
                    return (
                      <div
                        key={tl.id}
                        data-canvas-text-layer={tl.id}
                        className={`iep-canvas-text-hit ${isSel ? 'is-selected' : ''} ${guideMode === 'hidden' && !isInline ? 'is-hidden-frame' : ''}`}
                        style={{
                          left: `${(tl.x ?? 0.5) * 100}%`,
                          top: `${(tl.y ?? 0.5) * 100}%`,
                          ...textBoxes.get(tl.id),
                          transform: `translate(-50%, -50%) rotate(${isInline ? 0 : tl.rotation ?? 0}deg)`
                        }}
                        title={tr('拖动移动文字位置 · 双击原地编辑内容')}
                        onPointerDown={e => {
                          if (spaceDown || isInline || e.button !== 0) return
                          e.stopPropagation()
                          setSelectedLayerId(tl.id)
                          e.currentTarget.setPointerCapture(e.pointerId)
                          textDragRef.current = {
                            id: tl.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            initX: tl.x ?? 0.5,
                            initY: tl.y ?? 0.5,
                            moved: false
                          }
                        }}
                        onPointerMove={e => {
                          const td = textDragRef.current
                          if (!td || td.id !== tl.id) return
                          e.stopPropagation()
                          const dx = (e.clientX - td.startX) / Math.max(1, displayWidth)
                          const dy = (e.clientY - td.startY) / Math.max(1, displayHeight)
                          if (!td.moved && Math.hypot(e.clientX - td.startX, e.clientY - td.startY) < 2) return
                          td.moved = true
                          updateLayer(tl.id, {
                            x: Math.max(0.02, Math.min(0.98, Math.round((td.initX + dx) * 1000) / 1000)),
                            y: Math.max(0.02, Math.min(0.98, Math.round((td.initY + dy) * 1000) / 1000))
                          }, false)
                        }}
                        onPointerUp={e => {
                          const td = textDragRef.current
                          if (!td || td.id !== tl.id) return
                          textDragRef.current = null
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                          if (td.moved) change({ type: 'commit' })
                        }}
                        onDoubleClick={e => {
                          e.stopPropagation()
                          setSelectedLayerId(tl.id)
                          setInlineEditTextId(tl.id)
                        }}
                      >
                        {isInline ? (
                          <textarea
                            className="iep-inline-text-box"
                            style={tl.text ? {fontFamily:fontStack(tl.text.fontFamily), fontWeight:weightOf(tl.text), fontStyle:tl.text.italic ? 'italic' : 'normal'} : undefined}
                            autoFocus
                            rows={2}
                            value={tl.text?.content ?? ''}
                            onClick={e => e.stopPropagation()}
                            onPointerDown={e => e.stopPropagation()}
                            onChange={e => updateTextStyle(tl.id, { content: e.currentTarget.value }, false)}
                            onBlur={() => { setInlineEditTextId(null); change({ type: 'commit' }) }}
                            onKeyDown={e => {
                              e.stopPropagation()
                              if (e.nativeEvent.isComposing) return
                              if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
                                e.preventDefault()
                                e.currentTarget.blur()
                              }
                            }}
                          />
                        ) : (
                          <span className="iep-text-drag-badge">{tl.name}</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p>{error || tr('正在读取原图…')}</p>
              )}

              {/* Floating Visual Crop Control Ribbon (replaces old 4-edge % sliders!) */}
              {cropDraft && geom && (
                <div className="iep-crop-ribbon" data-crop-ribbon="true" onPointerDown={e => e.stopPropagation()}>
                  <div className="iep-crop-row">
                    <div className="iep-crop-aspects" role="group" aria-label={tr('裁剪比例')}>
                      {ASPECT_PRESETS.map(([preset, label]) => (
                        <button
                          key={preset}
                          type="button"
                          data-crop-aspect={preset}
                          aria-pressed={cropDraft.aspect === preset}
                          onClick={() => setCropAspectPreset(preset)}
                        >
                          {tr(label)}
                        </button>
                      ))}
                    </div>
                    <div className="iep-crop-transform-ops">
                      <button type="button" aria-label={tr('向左旋转')} title={tr('向左旋转 90°')} onClick={() => rotateCropDraft(3)}>
                        <RotateCcw size={14} />
                      </button>
                      <button type="button" aria-label={tr('向右旋转')} title={tr('向右旋转 90°')} onClick={() => rotateCropDraft(1)}>
                        <RotateCw size={14} />
                      </button>
                      <button type="button" aria-label={tr('水平翻转')} title={tr('水平翻转')} aria-pressed={cropDraft.flipX}
                        onClick={() => setCropDraft(prev => prev ? { ...prev, flipX: !prev.flipX } : null)}>
                        <FlipHorizontal2 size={14} />
                      </button>
                      <button type="button" aria-label={tr('垂直翻转')} title={tr('垂直翻转')} aria-pressed={cropDraft.flipY}
                        onClick={() => setCropDraft(prev => prev ? { ...prev, flipY: !prev.flipY } : null)}>
                        <FlipVertical2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="iep-crop-row">
                    <label className="iep-crop-straighten">
                      <span>{tr('拉直')}</span>
                      <input
                        type="range"
                        aria-label={tr('拉直角度')}
                        min={-45}
                        max={45}
                        step={0.5}
                        value={cropDraft.straighten}
                        onPointerDown={() => setStraightening(true)}
                        onPointerUp={() => setStraightening(false)}
                        onPointerCancel={() => setStraightening(false)}
                        onChange={e => {
                          const deg = e.currentTarget.valueAsNumber
                          const ins = maxInscribedRectForStraighten(geom.orientedWidth, geom.orientedHeight, deg)
                          setCropDraft(prev => prev ? { ...prev, straighten: deg, rect: ins } : null)
                        }}
                      />
                      <output>{cropDraft.straighten.toFixed(1)}°</output>
                    </label>

                    <div className="iep-crop-px-inputs" aria-label={tr('精确像素裁剪坐标')}>
                      {(
                        [
                          ['x', 'X', 0, geom.orientedWidth - 1],
                          ['y', 'Y', 0, geom.orientedHeight - 1],
                          ['width', tr("宽"), 1, geom.orientedWidth],
                          ['height', tr("高"), 1, geom.orientedHeight]
                        ] as const
                      ).map(([field, lbl, min, max]) => (
                        <label key={field}>
                          <span>{tr(lbl)}</span>
                          <input
                            type="number"
                            aria-label={tr("裁剪{}", lbl)}
                            min={min}
                            max={max}
                            value={cropDraft.rect[field]}
                            onChange={e => {
                              const v = Math.round(e.currentTarget.valueAsNumber)
                              if (!Number.isFinite(v)) return
                              const next = { ...cropDraft.rect, [field]: v }
                              const clamped = sanitizeCropRect(next, geom.orientedWidth, geom.orientedHeight) ??
                                { x: 0, y: 0, width: geom.orientedWidth, height: geom.orientedHeight }
                              setCropDraft(prev => prev ? { ...prev, aspect: 'free', rect: clamped } : null)
                            }}
                          />
                        </label>
                      ))}
                    </div>

                    <div className="iep-crop-commit-ops">
                      <button
                        type="button"
                        onClick={() => setCropDraft({
                          angle: 0, flipX: false, flipY: false, straighten: 0,
                          rect: { x: 0, y: 0, width: session!.source.naturalWidth, height: session!.source.naturalHeight },
                          aspect: 'free'
                        })}
                      >
                        {tr('重置')}
                      </button>
                      <button type="button" data-crop-cancel="true" onClick={cancelCropMode}>{tr('取消 (Esc)')}</button>
                      <button type="button" data-crop-apply="true" className="ie-primary" onClick={applyCropMode}>
                        <Check size={14} />{tr("应用裁剪")} (Enter)
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* BOTTOM NON-DESTRUCTIVE EFFECT CHAIN DOCK */}
            {!cropDraft && (
              <EffectChainBar
                preferredHeight={chainHeight}
                onHeightChange={height => {
                  setChainHeight(height)
                  chainSave.current = chainSave.current
                    .then(() => invoke<void>('setPrismChainHeight', {height}))
                    .catch(() => pushFeedback('error', tr('未能保存效果链高度')))
                }}
                effects={effects}
                selectedId={selectedEffect?.id ?? null}
                pipelineKind={activeLayer.kind==='image'?'image':editingAdjustmentLayer?'adjustment':'base'}
                pipelineName={editingAdjustmentLayer ? editingAdjustmentLayer.name : tr('原图')}
                allBypassed={allBypassed}
                onToggleBypassAll={() => {
                  setAllBypassed(v => {
                    const next = !v
                    pushFeedback('info', next ? tr('已临时旁路当前图层全部效果') : tr('已恢复当前图层效果'))
                    return next
                  })
                }}
                onSelect={id => {
                  setSelectedEffectId(id)
                  setShowInspector(true)
                  setPanel('adjust')
                }}
                onAdd={addEffect}
                onOpenToolLibrary={browseEffects}
                toolLibraryActive={showEffects && showInspector}
                onToggle={toggleEffect}
                onDuplicate={duplicateEffect}
                onTransfer={transferEffect}
                onPaste={pasteEffect}
                onDelete={deleteEffect}
                onReorder={reorderEffect}
                onResetNode={resetEffectNode}
                onClearAll={() => {
                  setSelectedEffectId(null)
                  setActivePresetId(null)
                  commitEffectsList([], false)
                  pushFeedback('info', tr('已清空当前图层的效果'), {
                    actionLabel: tr('撤销'),
                    onAction: () => change({ type: 'undo' })
                  })
                }}
                disabled={!session || !!busy}
              />
            )}
          </div>

          {/* === RIGHT PANEL: 100% FOCUSED ON PARAMETER CONTROLS === */}
          <DrawerShell side="right" open={showInspector} overlay={isNarrow}>
            <div className={`iep-drawer-card iep-drawer-right ${showInspector ? 'open' : ''}`}>
              {!isNarrow && (
                <div
                  className="cs-art-resize-edge right"
                  title={tr('拖动调整参数面板宽度')}
                  onPointerDown={e => resizePanel(e, 'right')}
                />
              )}

              <nav className="prism-left-tabs prism-effect-tabs" aria-label={tr('效果面板')}>
                <button type="button" className={'prism-left-tab' + (showEffects ? ' is-active' : '')} aria-pressed={showEffects} onClick={browseEffects}>
                  <LayoutGrid size={16} />{tr('效果')}
                </button>
                <button type="button" className={'prism-left-tab' + (!showEffects && panel === 'adjust' ? ' is-active' : '')}
                  aria-pressed={!showEffects && panel === 'adjust'} disabled={!selectedEffect} onClick={() => setPanel('adjust')}>
                  {tr('调整')}{effects.length > 0 && <em className="prism-tab-count">{effects.length}</em>}
                </button>
                <button type="button" className={'prism-left-tab' + (panel === 'curves' ? ' is-active' : '')} aria-pressed={panel === 'curves'} onClick={() => setPanel('curves')}>{tr('全局曲线')}</button>
              </nav>
              {showEffects ? (
                <EffectToolLibrary
                  onAddEffect={addEffect}
                  targetLabel={editingAdjustmentLayer ? editingAdjustmentLayer.name : tr('原图')}
                  searchQuery={toolSearch}
                  onSearchChange={setToolSearch}
                  activeCategory={toolCategory}
                  onCategoryChange={setToolCategory}
                  disabled={!session || !!busy || Boolean(cropDraft)}
                />
              ) : (
              <EffectInspector
                key={panel === 'curves' ? panel : selectedEffect?.id}
                hist={hist}
                selectedEffect={panel === 'curves' ? null : selectedEffect ?? null}
                lutRegistry={lutRegistry}
                legacyGrade={recipe.grade}
                guidesHidden={guideMode === 'hidden'}
                onToggleGuides={() => setGuideMode(m => (m === 'hidden' ? 'auto' : 'hidden'))}
                onDraftLegacyGrade={grade => draft({ grade })}
                onReplaceLegacyGrade={grade => replace({ grade })}
                onDraftStrength={draftEffectStrength}
                onDraftParams={draftEffectParams}
                onReplaceParams={replaceEffectParams}
                onToggleEffect={toggleEffect}
                onResetEffect={resetEffectNode}
                onPickLut={handlePickLut}
                onCommit={() => change({ type: 'commit' })}
                onCancel={() => change({ type: 'cancel' })}
                disabled={!session || !!busy}
              />
              )}
            </div>
          </DrawerShell>
        </div>

        {/* === IR PRISM PRECISION STATUS BAR === */}
        <footer className="ie-status iep-status prism-status">
          <div className="iep-status-left">
            <span className="prism-status-dim">{outDimensions ? `${outDimensions.width} × ${outDimensions.height} px` : '—'}</span>
            <span className="prism-status-sep" aria-hidden="true">·</span>
            <span className="prism-status-space">sRGB</span>
            <span className="prism-status-sep" aria-hidden="true">·</span>
            <span
              className="prism-gpu-indicator"
              data-render-backend={backendLabel}
              title={previewSession.getDiagnostics().fallbackReason || tr("WebGL2 硬件加速管线就绪")}
            >
              <i className={`prism-gpu-dot ${backendLabel === 'webgl2' ? 'is-gpu' : 'is-cpu'}`} aria-hidden="true" />
              {backendLabel === 'webgl2' ? tr('GPU 就绪') : tr('CPU 回退')}
            </span>
            {rgbReadout && (
              <span className="iep-rgb-readout" data-rgb-readout="true">
                R {(rgbReadout.r / 255).toFixed(3)} · G {(rgbReadout.g / 255).toFixed(3)} · B {(rgbReadout.b / 255).toFixed(3)}
              </span>
            )}
          </div>
          <span className="ie-result" role="status" title={error || status}>
            {busy ? tr('正在高画质处理…') : session ? error || status || (cropDraft ? tr('拖动裁剪框或手柄 · Enter 确认 · Esc 取消') : (inEnglish()?'Space to pan · Scroll to zoom · Y to compare · Tab to focus':ui('空格平移 · 滚轮缩放 · 按住 Y 看原图 · Tab 专注画布'))) : ''}
          </span>
          <span className="iep-chain-count">{tr('效果')} {effects.filter(e => e.enabled).length}/{effects.length}</span>
        </footer>
      </div>

      {/* === EXPORT PNG DIALOG === */}
      {exportName !== undefined && !closeTarget && (
        <div className="ie-confirm" role="dialog" aria-labelledby="ie-export-title">
          <form className="ie-confirm-card" onSubmit={event => { event.preventDefault(); void perform('export') }}>
            <h2 id="ie-export-title">{tr('另存全尺寸 PNG')}</h2>
            <p>{tr('保存副本，不会覆盖原图。')}</p>
            <code className="ie-export-directory">{sourceDirectory}</code>
            <label className="ie-export-name">{tr('文件名')}
              <input ref={exportInput} value={exportName} maxLength={240} disabled={!!busy}
                onChange={event => { setExportName(event.currentTarget.value); setError('') }} />
            </label>
            {(error || status || busy) && <p role="status">{busy ? tr('正在编码全尺寸 PNG…') : error || status}</p>}
            <div className="ie-actions">
              <button type="button" disabled={!!busy} onClick={cancelExport}>{tr('取消')}</button>
              <button type="button" disabled={!exportName.trim() || !!busy} onClick={() => void perform('export', undefined, true)}>{tr('另选位置…')}</button>
              <button type="submit" className="ie-primary" disabled={!exportName.trim() || !!busy}>{tr('另存到此处')}</button>
            </div>
          </form>
        </div>
      )}

      {/* === UNSAVED CHANGES GUARD (Supports Close & Safe Asset Switch Handoff) === */}
      {manageDrafts&&<DraftShelf kind="prism" active={slot.current?.item.key} close={()=>setManageDrafts(false)} restore={async entry=>{
        if(entry.path!==asset.path){
          await invoke('editLocalMedia',{path:entry.path})
          return
        }
        if(!session||!entry.version.startsWith(session.sourceVersion+'/'))throw Error()
        const next=JSON.parse(entry.body).recipe as ImageRecipe
        const layers=sanitizeCreativeLayers(next.layers)
        if((next.layers?.length??0)!==(layers?.length??0))throw Error()
        const releaseImages=await prepareCreative(layers??[])
        try{
          await prepareMatte(next.person,session.source)
          const nodes=[...activeLuts(next.effects),...(layers??[]).flatMap(l=>activeLuts(l.effects))]
          const {registry,missing}=await resolveLuts(nodes,loadCube,lutRegistry)
          if(missing.length)throw Error()
          setLutRegistry(registry);change({type:'replace',recipe:{...next,layers}})
        }finally{setTimeout(releaseImages,1000)}
      }}/>}
      {closeTarget && (
        <div className="ie-confirm" role="alertdialog" aria-labelledby="ie-confirm-title">
          <div className="ie-confirm-card">
            <h2 id="ie-confirm-title">
              {returnSession?ui('保存图片工程？'):cropDraft?ui('裁剪尚未确认'):ui('本次修改尚未安全保存')}
            </h2>
            <p>
              {closeTarget === 'switch'
                ? (inEnglish() ? `Save your edits before opening ${pendingSwitchTitle || 'the next image'}?` : ui('打开「{}」前，请先处理当前修改。',pendingSwitchTitle || ui('新图片')))
                : tr('保存工程后可随时继续编辑。')}
            </p>
            <div className="ie-actions">
              <button ref={confirmation} disabled={!!busy} onClick={cancelClosing}>{tr('继续编辑')}</button>
              <button disabled={!!busy} onClick={()=>void Promise.resolve(slot.current?.save('')).catch(()=>{}).then(()=>release(closeTarget,true))}>
                {closeTarget === 'switch' ? tr('放弃并切换') : tr('放弃修改')}
              </button>
              <button className="ie-primary" disabled={!!busy} onClick={() => void perform('save', closeTarget)}>
                {closeTarget === 'switch' ? tr('保存并切换') : tr('保存并关闭')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )

  if (standaloneWindow) {
    return (
      <div
        ref={standaloneRoot} {...interaction}
        tabIndex={-1}
        className="ir-image-editor ir-prism-editor iep-pro-editor is-standalone-window"
        data-editor-pro="true"
        data-prism-standalone="true"
        data-prism-theme={prismTheme}
        aria-labelledby="ie-title"
        onKeyDown={handleKeys}
        onKeyUp={handleKeyUp}
        onClick={() => { if (brandMenuOpen) setBrandMenuOpen(false) }}
      >
        {innerContent}
      </div>
    )
  }

  return (
    <dialog
      ref={dialog} {...interaction} data-art-return={returnSession?true:undefined}
      tabIndex={-1}
      className={`ir-image-editor ir-prism-editor iep-pro-editor ${maximized ? 'is-maximized' : ''}`}
      data-editor-pro="true"
      data-prism-theme={prismTheme}
      aria-labelledby="ie-title"
      onKeyDown={handleKeys}
      onKeyUp={handleKeyUp}
      onClick={() => { if (brandMenuOpen) setBrandMenuOpen(false) }}
      onCancel={event => {
        event.preventDefault()
        if (busy || document.querySelector('[data-font-popup]')) return
        if (closeTarget) cancelClosing()
        else if (namingExport) cancelExport()
        else if (cropDraft) cancelCropMode()
        else requestClose('editor')
      }}
    >
      {innerContent}
    </dialog>
  )
}

const loadCube = (lutId: string) => invoke<{ lutId: string; text: string } | null>('imageEditorLoadLut', { lutId })

// Recorded once, on module evaluation (including the sketchbook return path).
if (typeof window !== 'undefined') window.performance?.mark?.('ir:prism-module')
