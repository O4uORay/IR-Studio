import {ArtProjectDialog} from './ArtProjectDialog'
import {ArrowUpFromLine} from 'lucide-react'
import { lazy, Suspense } from 'react'
import {useEditorShortcuts,editorShortcutHint} from '../../utils/editorShortcuts'
import ArtPen from './editor/ArtPen'
import {PenTool,ImagePlus,Blend,ClipboardPaste,Copy as CopyLayers} from 'lucide-react'
import {pick} from '../../utils/artTree'
import {layer as makeLayer,type Layer} from '../../utils/artRenderer'
import {artHistoryKey} from '../../utils/artHistoryKeys'
import {copyArt,pasteArt,renderArtLayer,duplicateArt,placeArt,removeArt} from '../../utils/creativeExchange'
import {importImageSource,loadImageKey,prepareArt,storeImage,artKeys,type ReturnSession} from '../../utils/creativeResources'
import {holdImages} from '../../utils/creativeImages'
import type {Asset} from '../../types'
import '../../styles/creative-workspaces.css'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {clearArtRasters} from '../../utils/artRasterCache'
import {affected,blocked,complex,selectedIds,validate} from '../../utils/artTree'
import fillLicense from '../../vendor/LICENSE-q-floodfill.txt?raw'
import {defaults as fillDefaults,region} from '../../utils/artFill'
import { TransformBox, cursor } from './ArtOverlay'
import { delta, transformLayer, localPoint, type Frame } from '../../utils/artGeometry'
import {
  preview,
  uid,
  eraserSession,
  initialStack,
  paint,
  composite,
  allStrokes,
  selected,
  omit,
  exportDocument,
  type Stack,
  type Stroke
} from '../../utils/artRenderer'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as PE, type WheelEvent as WE } from 'react'
import { createPortal } from 'react-dom'
import { ArtPagesPanel, LayerPanel, BrushPanel, type InkChoice } from './ArtPanels'
import { ArtAdjustPanel } from './ArtAdjustPanel'
import { ArtInkIsland, type ArtIslandTool } from './ArtInkIsland'
import { ImageGpuEngine } from '../../utils/imageGpuEngine'
import {
  effectsKey,
  isPresetCompatibleWithSketchbook,
  SKETCHBOOK_SUPPORTED_EFFECTS,
  validEffectNode,
  type AnyEffectNode,
  type EditorPreset
} from '../../utils/imageEffects'
import { useInk } from '../../utils/inkStore'
import { clamp, intersects, point } from '../../utils/bookArt'
import { invoke } from '../../bridge'
import { safeGetJson, flushHostUiSettings } from '../../utils/safeStorage'
import type { Pen, Tip } from '../../utils/brushEngine'
import { computeSurfaceViewBoxHeight, createLiveInkSession, MOUSE_SIMULATED_PRESSURE, type LiveInkSession } from '../../utils/inkSession'
import {
  createSketchPageMeta,
  DEFAULT_SKETCH_HEIGHT,
  DEFAULT_SKETCH_WIDTH,
  type ArtPoint,
  type Book,
  type BookPageStroke,
  type SketchPageMeta
} from '../../utils/notebookBookshelfModel'
import {
  exportSketchPagePng,
  flushPendingSketchPages,
  loadSketchPage,
  saveSketchPageImmediate,
  scheduleSketchPageSave
} from '../../utils/sketchbookStore'
import {
  enterArtWorkspace,
  leaveArtWorkspace,
  setArtImmersed,
  toggleArtImmersed,
  toggleArtLeftOpen,
  toggleArtRightOpen,
  useArtDrawerSlots,
  useArtWorkspaceLayout
} from '../../utils/artWorkspaceStore'
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  Maximize2,
  PanelLeft,
  PanelRight,
  RotateCcw,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import '../../styles/sketchbook.css'
import '../../styles/art.css'
import '../../styles/image-editor.css'

type SketchTool = ArtIslandTool

type Props = {
  book: Book
  save: (book: Book) => void
  back: () => void
  rename: () => void
  toast: (msg: string) => void
}

const RECENT_COLORS_KEY = 'ir-art-recent-colors-v1'

function loadRecentColors(fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(RECENT_COLORS_KEY)
    if (!raw) return fallback.slice(0, 8)
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string' && /^#[0-9A-Fa-f]{6}$/.test(x)).slice(0, 8)
    }
  } catch {
    // ignore
  }
  return fallback.slice(0, 8)
}

function pushRecentColor(list: string[], hexColor: string): string[] {
  const up = hexColor.toUpperCase()
  const next = [up, ...list.filter(c => c.toUpperCase() !== up)].slice(0, 8)
  try { localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  return next
}

// Returning a raster to the sketchbook needs the same JS callbacks and
// undo history. Load this in-place editor only for that specific gesture.
const LayerEditor = lazy(() => import('./SketchLayerEditor'))

export function SketchbookView({ book, save, back, rename, toast }: Props) {
  useUiLocale()
  useEditorShortcuts()

  const defaults = useInk()
  const artLayout = useArtWorkspaceLayout()
  const slots = useArtDrawerSlots()

  const [configs, configure] = useState({ pen: defaults, pencil: defaults, marker: defaults })
  const [recentColors, setRecentColors] = useState<string[]>(() => loadRecentColors(defaults.recent ?? []))
  const [choices, choose] = useState<Partial<Record<Pen, InkChoice>>>(() =>
    safeGetJson('artEnabled', false) ? safeGetJson('artPresets', {}) : {}
  )
  const pages = useMemo<SketchPageMeta[]>(
    () => (book.sketchPages?.length ? book.sketchPages : [createSketchPageMeta()]),
    [book.sketchPages]
  )

  const [sharePage,share]=useState(false)
  const [pageIdx, setPageIdx] = useState(0)
  const safeIdx = clamp(pageIdx, 0, Math.max(0, pages.length - 1))
  const currentMeta = pages[safeIdx] ?? pages[0]
  const paperW = currentMeta.width || DEFAULT_SKETCH_WIDTH
  const paperH = currentMeta.height || DEFAULT_SKETCH_HEIGHT
  const vbHeight = useMemo(() => computeSurfaceViewBoxHeight(paperW, paperH, (1000 * paperH) / paperW), [paperW, paperH])

  const [tool, setTool] = useState<SketchTool>('pencil')
  const [lastPen, setLastPen] = useState<Pen>('pencil')
  const [spacePan, setSpacePan] = useState(false)
  const [draggingPan, setDraggingPan] = useState(false)
  const [penConnected, setPenConnected] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [loadingPage, setLoadingPage] = useState(true)
  const [zoom, setZoom] = useState(0.75)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [fillOpts,setFillOpts]=useState(fillDefaults)
  const [historyTick, setHistoryTick] = useState(0)

  const viewportRef = useRef<HTMLDivElement>(null)
  const paperRef = useRef<HTMLDivElement>(null)
  const committedCanvasRef = useRef<HTMLCanvasElement>(null)
  const liveCanvasRef = useRef<HTMLCanvasElement>(null)
  const adjustCanvasRef = useRef<HTMLCanvasElement>(null)
  const adjustEngineRef = useRef<ImageGpuEngine | null>(null)
  const adjustScratchRef = useRef<HTMLCanvasElement | null>(null)

  const strokesRef = useRef<BookPageStroke[]>([])
  const stack = useRef<Stack>(null!)
  if (!stack.current) stack.current = initialStack([])
  const [rightTab, setRightTab] = useState<'draw' | 'adjust'>('draw')
  const [pageAdjustments, setPageAdjustments] = useState<AnyEffectNode[]>([])
  const pageAdjustmentsRef = useRef<AnyEffectNode[]>([])
  pageAdjustmentsRef.current = pageAdjustments
  const [adjustDraft, setAdjustDraft] = useState<AnyEffectNode[] | null>(null)
  const [adjustCompare, setAdjustCompare] = useState(false)
  const [sharedUserPresets, setSharedUserPresets] = useState<EditorPreset[]>([])
  const [adjustTick, setAdjustTick] = useState(0)

  type ArtHistorySnap = { stack: Stack; adjustments: AnyEffectNode[] }
  const past = useRef<ArtHistorySnap[]>([]), future = useRef<ArtHistorySnap[]>([])
  const [deleted, stash] = useState<{ page: SketchPageMeta; index: number }>()
  const [fault, fail] = useState(false)
  const loading = useRef(true)
  const bookRef = useRef(book)
  bookRef.current = book
  const pagesRef = useRef(pages)
  pagesRef.current = pages

  const activePen: Pen = tool === 'pen' || tool === 'pencil' || tool === 'marker' ? tool : lastPen
  const cfg = configs[activePen]
  const choice = choices[activePen] ?? { assets: {} }
  const [frame, setFrame] = useState<Frame>()
  const [altPick,setAltPick]=useState(false)
  const [dropper,setDropper]=useState(false)
  const [layerOnly,setLayerOnly]=useState(false)
  const pickDrag=useRef<{id:number;ctx:CanvasRenderingContext2D;hex?:string}|null>(null)
  const keyDialog=useRef<HTMLDialogElement>(null)
  const [bindings,setBindings]=useState<string>(() => {
    try {
      const k=localStorage.getItem('ir-art-keys-v1') || ''
      if(/^[A-FH-Z]{4}$/.test(k)&&new Set(k).size===4)return k
    } catch { /* use defaults */ }
    return 'BEHI'
  })
  const picking=(altPick||dropper)&&!frame&&!spacePan
  const isPanMode = (tool === 'pan' && !frame && !picking) || spacePan
  function stopPick(){
    const d=pickDrag.current
    pickDrag.current=null
    if(d?.hex)commitActiveColor(d.hex)
    setAltPick(false)
  }
  function sample(e:PE<HTMLDivElement>){
    const d=pickDrag.current
    if(!d||d.id!==e.pointerId)return
    const r=e.currentTarget.getBoundingClientRect(),{width:w,height:h}=d.ctx.canvas
    const x=Math.floor((e.clientX-r.left)*w/r.width),y=Math.floor((e.clientY-r.top)*h/r.height)
    if(x<0||y<0||x>=w||y>=h)return
    const data=d.ctx.getImageData(x,y,1,1).data
    if(!data[3])return
    const hex='#'+Array.from(data.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
    if(hex!==d.hex){d.hex=hex;updateActiveTip({color:hex})}
  }

  const [whole, setWhole] = useState(false)
  const [diameter, setDiameter] = useState(48)
  const nib = useRef<HTMLDivElement>(null)
  const last = useRef<PointerEvent | null>(null)
  const eraser = useRef<ReturnType<typeof eraserSession> | undefined>(undefined)

  // Enter & leave IR native drawer workspace mode
  useEffect(() => {
    enterArtWorkspace()
    return () => { leaveArtWorkspace() }
  }, [])

  function selectToolSafe(nextTool: SketchTool) {
    if (nextTool === 'pen' || nextTool === 'pencil' || nextTool === 'marker') {
      setLastPen(nextTool)
    }
    setDropper(false)
    setTool(nextTool)
  }

  function releaseEraser() {
    eraser.current?.dispose()
    eraser.current = undefined
  }
  useEffect(() => {
    if(whole||frame||loadingPage){if(!pointerStateRef.current)releaseEraser();return}
    const page=stack.current
    if(!page||eraser.current||!strokesRef.current.length||blocked(page.layers,selected(page)))return
    const id=requestIdleCallback(()=>{
      const g=committedCanvasRef.current?.getContext('2d')
      if(!g||stack.current!==page||pointerStateRef.current||eraser.current||loading.current)return
      try{eraser.current=eraserSession(g,page,paperW,paperH,vbHeight)}
      catch{releaseEraser()} // retry on demand with visible feedback
    })
    return ()=>cancelIdleCallback(id)
  }, [historyTick,whole,frame,loadingPage,currentMeta.id,paperW,paperH,vbHeight])

  const cache = useRef<ReturnType<typeof preview>>(undefined)
  function hideNib() {
    last.current = null
    if (nib.current) nib.current.hidden = true
  }
  function hover(e: PointerEvent) {
    if (tool==='bucket' || picking || frame || isPanMode || loading.current || !paperRef.current) { hideNib(); return }
    last.current = e
    const r = paperRef.current.getBoundingClientRect()
    const pen = e.pointerType === 'pen', p = pen && e.pressure ? e.pressure : 0.54
    const size = (tool === 'erase' || (pen && (e.buttons & 32)))
      ? diameter * (pen && e.pressure ? 0.15 + 0.85 * p : 1) / paperW
      : cfg[activePen].size * (choice.style ? 0.22 + 0.99 * p : activePen === 'marker' ? 1 : 0.25 + 1.2 * p) / 1000
    cursor(nib.current, r, e, size * r.width)
  }
  useLayoutEffect(() => { if (last.current) hover(last.current) })
  useEffect(() => {
    window.addEventListener('blur', hideNib)
    return () => {
      window.removeEventListener('blur', hideNib)
      cache.current?.dispose()
    }
  }, [])

  const [prismEdit,sendPrism]=useState<{source:Stack;asset:Asset;session:ReturnSession}|null>(null)
  const [penPreview,openPen]=useState<string|null>(null)
  const [creativeBusy,setCreativeBusy]=useState(false)
  const creativePending=useRef(false)
  creativePending.current=!!(creativeBusy||prismEdit||penPreview)
  const heldRasters=useRef(new Map<string,()=>void>())
  const creativePaste=useRef(0)
  function holdPage(next:Stack){
    for(const key of artKeys(next))if(!heldRasters.current.has(key))heldRasters.current.set(key,holdImages([key]))
  }
  function assertPage(previous:Stack){
    if(stack.current!==previous||cache.current||loading.current||closing.current||busy.current||pointerStateRef.current||
       pagesRef.current[safeIdx]?.id!==currentMeta.id)throw Error(ui("当前画页已切换或正在操作，请重试"))
  }
  async function attachRaster(page:Stack,png:string,name:string){
    const key=await storeImage(png)
    const lease=holdImages([key])
    try{
      await loadImageKey(key);assertPage(page)
      const input={...makeLayer(name),raster:{key}}
      const next=placeArt(page,{active:input.id,layers:[input],assets:{}})
      holdPage(next);change(next)
    }finally{lease()}
  }
  async function importArtFiles(files?:Array<File|string>){
    const page=stack.current
    const incoming=files??await invoke<string[]>('creativePickImages')
    if(!incoming.length)return
    if(page.layers.length+incoming.length>48)throw Error(ui("最多支持 48 个图层"))
    const list:Layer[]=[]
    for(const file of incoming){
      const overlay=await importImageSource(file)
      list.push({...makeLayer(overlay.name),raster:{key:overlay.imageKey!}})
    }
    const next=placeArt(page,{active:list[0].id,layers:list,assets:{}})
    const release=await prepareArt(next)
    try{assertPage(page);holdPage(next);change(next)}
    finally{release()}
  }
  async function toPrism(){
    const page=stack.current,l=selected(page)
    if(selectedIds(page).length!==1||l.group||blocked(page.layers,l))throw Error(ui("请选择一个已解锁的可见图层"))
    const existing=l.raster?.prism
    // A previously adjusted raster reopens from its original snapshot. New brush
    // strokes remain separate on top of the adjusted result on reapplication.
    const baseKey=existing?.baseKey??await storeImage(renderArtLayer(page,l,paperW,paperH,vbHeight))
    const source=await loadImageKey(baseKey)
    assertPage(page)
    const asset:Asset={id:0,name:l.name+'.png',path:'art-work-'+l.id+'.png',kind:'image',extension:'.png',sizeBytes:0,width:paperW,height:paperH,
      folderId:0,favorite:false,hidden:false,modifiedAt:Date.now(),hasAi:false}
    sendPrism({source:page,asset,session:{
      pngUrl:source.src,recipe:existing?.recipe,onCancel:()=>sendPrism(null),
      onApply:async(pngUrl,recipe)=>{
        const key=await storeImage(pngUrl)
        assertPage(page)
        const prism={baseKey,recipe}
        const result=existing?{...l,raster:{...l.raster!,key,prism}}:{
          ...makeLayer(l.name+' · Prism'),opacity:l.opacity,blend:l.blend,clip:l.clip,parent:l.parent,raster:{key,prism}
        }
        const layers=page.layers.slice(),index=layers.indexOf(l)
        if(existing)layers[index]=result
        else layers.splice(index,1,{...l,visible:false},result)
        validate(layers)
        const next=pick({...page,layers},[result.id],result.id)
        const release=await prepareArt(next)
        try{
          assertPage(page);holdPage(next);change(next)
          if(stack.current!==next)throw Error(ui("画页未能接收图层"))
          sendPrism(null);toast(ui("已应用 Prism 调整，可撤销或再次调整"))
        }finally{release()}
      }
    }})
  }
  async function artCommand(action:'prism'|'pen'|'copy'|'cut'|'paste'|'duplicate'|'image'){
    if(creativeBusy||prismEdit||penPreview||frame)return
    const page=stack.current
    setCreativeBusy(true)
    try{
      assertPage(page)
      if(action==='prism')await toPrism()
      if(action==='pen')openPen('data:image/png;base64,'+exportDocument(page,paperW,paperH,'transparent',vbHeight))
      if(action==='image')await importArtFiles()
      if(action==='duplicate')change(duplicateArt(page,ui(' 副本')))
      if(action==='copy'||action==='cut'){
        const next=action==='cut'?removeArt(page):undefined
        await copyArt(page,paperW,paperH,vbHeight);assertPage(page)
        if(next)change(next)
        toast(next ? ui('已剪切图层 · 可粘贴到 Prism') : ui('已复制图层 · 可粘贴到 Prism'))
      }
      if(action==='paste'){
        const {next,release}=await pasteArt(page,paperW,paperH)
        try{assertPage(page);holdPage(next);change(next)}finally{release()}
      }
    }catch(e){toast((e as Error).message)}
    finally{setCreativeBusy(false)}
  }
  useEffect(()=>{
    const paste=(e:ClipboardEvent)=>{
      if(prismEdit||penPreview||frame||creativeBusy||keyDialog.current?.open||(e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true]'))return
      const files=Array.from(e.clipboardData?.files??[]).filter(f=>f.type.startsWith('image/'))
      if(!files.length)return
      e.preventDefault();clearTimeout(creativePaste.current)
      void importArtFiles(files).catch(e=>toast(e.message))
    }
    document.addEventListener('paste',paste)
    return ()=>document.removeEventListener('paste',paste)
  })


  function startTransform() {
    if (loading.current || cache.current || pointerStateRef.current || busy.current || closing.current) return
    const l = selected(stack.current)
    if (blocked(stack.current.layers,l)||affected(stack.current.layers,selectedIds(stack.current)).some(a=>a.locked)||!l.opacity) { toast(ui("请先显示并解锁当前图层，检查不透明度")); return }
    const g = committedCanvasRef.current!.getContext('2d')!
    releaseEraser()
    try { cache.current = preview(g, stack.current, paperW, paperH, vbHeight) }
    catch { toast(ui("无法分配变换预览，请缩小内容范围")); return }
    if (!cache.current) { toast(ui("当前图层没有可变换的内容")); return }
    hideNib()
    setFrame({ ...cache.current.box, angle: 0 })
  }

  function updateFrame(f: Frame) {
    if (!cache.current) return
    cache.current.show(delta(cache.current.box, f))
    setFrame(f)
  }

  function endTransform(ok: boolean) {
    if (!frame || !cache.current || pointerStateRef.current) return
    const m = delta(cache.current.box, frame)
    cache.current.dispose()
    cache.current = undefined
    setFrame(undefined)
    if (ok && !m.isIdentity){
      const p=stack.current,items=affected(p.layers,selectedIds(p))
      change({...p,layers:p.layers.map(a=>items.includes(a)?transformLayer(a,m):a)})
    }
    else rebuildCommittedCanvas()
  }

  // Internal HiDPI canvas pixel dimensions (capped at 3200px to keep memory lean)
  const canvasDims = useMemo(() => {
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1
    const maxScale = Math.min(dpr, 3200 / Math.max(paperW, paperH))
    return {
      w: Math.max(1, Math.round(paperW * maxScale)),
      h: Math.max(1, Math.round(paperH * maxScale))
    }
  }, [paperW, paperH])

  const autoFit = useRef(true)
  const fitPaperToViewport = useCallback(() => {
    autoFit.current = true
    const vp = viewportRef.current
    if (!vp) return
    const padX = 56
    const padY = 160
    const availW = Math.max(220, vp.clientWidth - padX)
    const availH = Math.max(180, vp.clientHeight - padY)
    const nextZoom = clamp(Math.min(availW / paperW, availH / paperH, 1.0), 0.035, 2.5)
    setZoom(Math.round(nextZoom * 100) / 100)
    setPan({ x: 0, y: 12 })
  }, [paperW, paperH])

  useLayoutEffect(() => {
    fitPaperToViewport()
    let prevW = viewportRef.current?.clientWidth ?? 0
    let prevH = viewportRef.current?.clientHeight ?? 0
    const observer = new ResizeObserver(() => {
      const vp = viewportRef.current
      if (!vp) return
      // Only re-fit on significant viewport changes while autoFit is active; avoid jittery jump when user zoomed/panned
      const dw = Math.abs(vp.clientWidth - prevW)
      const dh = Math.abs(vp.clientHeight - prevH)
      if (dw < 2 && dh < 2) return
      prevW = vp.clientWidth
      prevH = vp.clientHeight
      if (autoFit.current) fitPaperToViewport()
    })
    if (viewportRef.current) observer.observe(viewportRef.current)
    return () => observer.disconnect()
  }, [fitPaperToViewport, currentMeta.id])

  // Lazily load shared user presets when user enters the Sketchbook Adjust tab (zero startup overhead)
  useEffect(() => {
    if (rightTab !== 'adjust') return
    let alive = true
    void invoke<EditorPreset[]>('imageEditorLoadPresets')
      .then(list => {
        if (!alive || !Array.isArray(list)) return
        setSharedUserPresets(list.filter(isPresetCompatibleWithSketchbook))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [rightTab])

  const effectiveAdjustments = useMemo(
    () => (adjustDraft !== null ? adjustDraft : pageAdjustments),
    [adjustDraft, pageAdjustments]
  )
  const activeEffectiveAdjustments = useMemo(
    () => effectiveAdjustments.filter(n => n.enabled && n.strength > 0),
    [effectiveAdjustments]
  )
  const showAdjustedCanvas = activeEffectiveAdjustments.length > 0 && !adjustCompare && !frame

  // Render non-destructive whole-canvas adjustment preview on demand; dispose GPU resources when idle or leaving
  useEffect(() => {
    const outCanvas = adjustCanvasRef.current
    const srcCanvas = committedCanvasRef.current
    if (!showAdjustedCanvas || !outCanvas || !srcCanvas || !srcCanvas.width || !srcCanvas.height) {
      if (adjustEngineRef.current && effectiveAdjustments.length === 0 && rightTab !== 'adjust') {
        adjustEngineRef.current.dispose()
        adjustEngineRef.current = null
      }
      return
    }
    const w = srcCanvas.width
    const h = srcCanvas.height
    if (outCanvas.width !== w || outCanvas.height !== h) {
      outCanvas.width = w
      outCanvas.height = h
    }
    const paperColor = currentMeta.paper ?? '#ffffff'
    let inputCanvas: HTMLCanvasElement = srcCanvas
    if (paperColor !== 'transparent') {
      if (!adjustScratchRef.current) adjustScratchRef.current = document.createElement('canvas')
      const scratch = adjustScratchRef.current
      if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w
        scratch.height = h
      }
      const sg = scratch.getContext('2d')!
      sg.clearRect(0, 0, w, h)
      sg.fillStyle = paperColor
      sg.fillRect(0, 0, w, h)
      sg.drawImage(srcCanvas, 0, 0)
      inputCanvas = scratch
    }
    if (!adjustEngineRef.current) adjustEngineRef.current = new ImageGpuEngine()
    try {
      adjustEngineRef.current.render(inputCanvas, outCanvas, activeEffectiveAdjustments)
    } catch {
      // Fallback safely handled inside engine
    }
  }, [showAdjustedCanvas, activeEffectiveAdjustments, currentMeta.paper, historyTick, adjustTick, canvasDims.w, canvasDims.h, effectiveAdjustments.length, rightTab])

  useEffect(() => () => {
    adjustEngineRef.current?.dispose()
    adjustEngineRef.current = null
    if (adjustScratchRef.current) {
      adjustScratchRef.current.width = 0
      adjustScratchRef.current.height = 0
      adjustScratchRef.current = null
    }
  }, [])

  const rebuildCommittedCanvas = useCallback((hide?: ReadonlySet<string>) => {
    const g = committedCanvasRef.current?.getContext('2d', { willReadFrequently: true })
    if (g) composite(g, stack.current, vbHeight, hide, paperW, paperH)
    setAdjustTick(t => t + 1)
  }, [vbHeight, paperW, paperH])

  const clearLiveCanvas = useCallback(() => {
    const el = liveCanvasRef.current
    el?.getContext('2d')?.clearRect(0, 0, el.width, el.height)
  }, [])

  const metadataTimer = useRef<number>(0)
  const updateMeta = useRef<(() => void) | undefined>(undefined)
  function flushMeta() {
    clearTimeout(metadataTimer.current)
    updateMeta.current?.()
    updateMeta.current = undefined
  }

  useLayoutEffect(() => {
    let alive = true
    loading.current = true
    setLoadingPage(true)
    fail(false)
    setSaveState('saved')
    stack.current = initialStack([])
    setPageAdjustments([])
    pageAdjustmentsRef.current = []
    setAdjustDraft(null)
    setAdjustCompare(false)
    past.current = []
    future.current = []
    strokesRef.current = []
    clearLiveCanvas()
    rebuildCommittedCanvas()
    void loadSketchPage(book.id, currentMeta.id, currentMeta).then(data => {
      if (!alive) return
      const next = data.stack ?? initialStack(data.strokes)
      if (!next.layers.length || !next.layers.every(l => Array.isArray(l.strokes))) throw Error('invalid layers')
      validate(next.layers)
      holdPage(next)
      stack.current = next
      const loadedAdj = Array.isArray(data.adjustments)
        ? data.adjustments.filter(n => validEffectNode(n) && SKETCHBOOK_SUPPORTED_EFFECTS.has(n.type))
        : []
      setPageAdjustments(loadedAdj)
      pageAdjustmentsRef.current = loadedAdj
      strokesRef.current = allStrokes(selected(next))
      rebuildCommittedCanvas()
      loading.current = false
      setLoadingPage(false)
    }).catch(() => {
      if (alive) {
        fail(true)
        setSaveState('error')
        setLoadingPage(false)
      }
    })
    return () => {
      releaseEraser()
      clearArtRasters()
      window.clearTimeout(creativePaste.current)
      for(const release of heldRasters.current.values())release()
      heldRasters.current.clear()
      adjustEngineRef.current?.dispose()
      adjustEngineRef.current = null
      alive = false
      clearTimeout(metadataTimer.current)
      void flushPendingSketchPages(book.id).catch(() => toast(ui("画页未保存，请重试")))
    }
  }, [currentMeta.id, book.id, rebuildCommittedCanvas, clearLiveCanvas])

  function change(next: Stack, record = true, stroke?: Stroke, alreadyPainted = false) {
    if (cache.current || loading.current || closing.current || busy.current || pointerStateRef.current) return
    if(next.layers===stack.current.layers && next.assets===stack.current.assets){
      if(next.active!==stack.current.active)releaseEraser()
      stack.current=next
      strokesRef.current=allStrokes(selected(next))
      setHistoryTick(n=>n+1)
      return
    }
    if(stroke&&eraser.current){
      eraser.current.drawPen(stroke,next.assets,true)
      alreadyPainted=true
    }
    if (!alreadyPainted) releaseEraser()
    if (record) {
      past.current.push({ stack: stack.current, adjustments: pageAdjustmentsRef.current })
      if (past.current.length > 80) past.current.shift()
      future.current = []
    }
    stack.current = next
    strokesRef.current = allStrokes(selected(next))
    const g = committedCanvasRef.current?.getContext('2d', { willReadFrequently: true })
    if (!alreadyPainted && g && stroke && !complex(next.layers) && !next.layers.some(a=>a.blend) && selected(next) === next.layers.at(-1) && selected(next).opacity === 100 && (stroke.tool !== 'marker' || next.layers.length === 1)) {
      paint(g, stroke, next.assets, vbHeight)
    } else if (!alreadyPainted) {
      rebuildCommittedCanvas()
    }
    setHistoryTick(n => n + 1)
    const now = Date.now()
    const savedAdj = pageAdjustmentsRef.current
    scheduleSketchPageSave(
      book.id,
      currentMeta.id,
      {
        version: 3,
        pageId: currentMeta.id,
        width: paperW,
        height: paperH,
        updated: now,
        strokes: [],
        stack: next,
        ...(savedAdj.length > 0 ? { adjustments: savedAdj } : {})
      },
      status => { if (pagesRef.current[safeIdx]?.id === currentMeta.id) setSaveState(status) }
    )
    clearTimeout(metadataTimer.current)
    updateMeta.current = () => {
      const sketchPages = pagesRef.current.map(p =>
        p.id === currentMeta.id ? { ...p, updated: now, strokeCount: next.layers.reduce((sum, l) => sum + allStrokes(l).length+Number(!!l.raster), 0) } : p
      )
      save({ ...bookRef.current, sketchPages })
    }
    metadataTimer.current = window.setTimeout(flushMeta, 650)
  }

  function mutate(l: typeof stack.current.layers[number], stroke?: Stroke) {
    const state = stack.current
    const assets = stroke?.style ? { ...state.assets } : state.assets
    if (stroke?.style) {
      for (const id of [stroke.style.tip, stroke.style.texture]) {
        if (id && choice.assets[id]) assets[id] = choice.assets[id]
      }
    }
    change({ ...state, assets, layers: state.layers.map(x => (x.id === l.id ? l : x)) }, true, stroke)
  }

  function commitNewStroke(stroke: Stroke) {
    const l = selected(stack.current)
    if (l.group||blocked(stack.current.layers,l)) return
    const next = { ...stroke, style: choice.style,atop:l.alphaLock }
    mutate({ ...l, strokes: [...l.strokes, next] }, next)
  }

  function commitAdjustments(nextAdj: AnyEffectNode[], record = true) {
    if (loading.current || closing.current || busy.current) return
    const safeAdj = nextAdj.filter(n => validEffectNode(n) && SKETCHBOOK_SUPPORTED_EFFECTS.has(n.type))
    if (record) {
      past.current.push({ stack: stack.current, adjustments: pageAdjustmentsRef.current })
      if (past.current.length > 80) past.current.shift()
      future.current = []
    }
    setPageAdjustments(safeAdj)
    pageAdjustmentsRef.current = safeAdj
    setAdjustDraft(null)
    setAdjustCompare(false)
    setHistoryTick(n => n + 1)
    const now = Date.now()
    scheduleSketchPageSave(
      book.id,
      currentMeta.id,
      {
        version: 3,
        pageId: currentMeta.id,
        width: paperW,
        height: paperH,
        updated: now,
        strokes: [],
        stack: stack.current,
        ...(safeAdj.length > 0 ? { adjustments: safeAdj } : {})
      },
      status => { if (pagesRef.current[safeIdx]?.id === currentMeta.id) setSaveState(status) }
    )
    if (record) toast(safeAdj.length > 0 ? ui("已应用非破坏画面调色（图层保持独立，可 Ctrl+Z 一步撤销）") : ui("已还原画面原色"))
  }

  function handleUndo() {
    if (busy.current || closing.current || cache.current || !past.current.length || loading.current || pointerStateRef.current) return
    const prev = past.current.pop()!
    future.current.push({ stack: stack.current, adjustments: pageAdjustmentsRef.current })
    setAdjustDraft(null)
    setAdjustCompare(false)
    setPageAdjustments(prev.adjustments)
    pageAdjustmentsRef.current = prev.adjustments
    if (prev.stack !== stack.current) {
      change(prev.stack, false)
    } else {
      commitAdjustments(prev.adjustments, false)
    }
  }

  function handleRedo() {
    if (busy.current || closing.current || cache.current || !future.current.length || loading.current || pointerStateRef.current) return
    const next = future.current.pop()!
    past.current.push({ stack: stack.current, adjustments: pageAdjustmentsRef.current })
    setAdjustDraft(null)
    setAdjustCompare(false)
    setPageAdjustments(next.adjustments)
    pageAdjustmentsRef.current = next.adjustments
    if (next.stack !== stack.current) {
      change(next.stack, false)
    } else {
      commitAdjustments(next.adjustments, false)
    }
  }

  // Active pointer interaction (draw / erase / pan)
  const pointerStateRef = useRef<
    | { kind: 'pan'; pointerId: number; startX: number; startY: number; origPanX: number; origPanY: number }
    | {
        kind: 'draw'
        pointerId: number
        session: LiveInkSession
        rect: DOMRect
        prevPt?: ArtPoint
        penDetected: boolean
      }
    | { kind: 'erase'; pointerId: number; rect: DOMRect; hidden: Set<string>; cut?: Stroke; prevPt?: ArtPoint }
    | null
  >(null)

  const handleViewportPointerDown = (e: PE<HTMLDivElement>) => {
    if (pointerStateRef.current) return
    if (e.button === 1 || (e.button === 0 && isPanMode)) {
      e.preventDefault()
      autoFit.current = false
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
      setDraggingPan(true)
      pointerStateRef.current = {
        kind: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y
      }
    }
  }

  const handleViewportPointerMove = (e: PE<HTMLDivElement>) => {
    const st = pointerStateRef.current
    if (!st || st.kind !== 'pan' || st.pointerId !== e.pointerId) return
    setPan({
      x: st.origPanX + (e.clientX - st.startX),
      y: st.origPanY + (e.clientY - st.startY)
    })
  }

  const handleViewportPointerUp = (e: PE<HTMLDivElement>) => {
    const st = pointerStateRef.current
    if (!st || st.kind !== 'pan' || st.pointerId !== e.pointerId) return
    pointerStateRef.current = null
    setDraggingPan(false)
  }

  const handlePaperPointerDown = (e: PE<HTMLDivElement>) => {
    if (frame || loadingPage || loading.current || busy.current || closing.current) return
    // preventDefault on pointer-down otherwise leaves the last text editor focused.
    if (e.button === 0 || e.pointerType === 'pen') e.currentTarget.focus({preventScroll:true})
    const l = selected(stack.current)
    if(picking && e.button===0 && !pointerStateRef.current && !pickDrag.current){
      e.preventDefault()
      e.stopPropagation()
      const c=committedCanvasRef.current
      if(!c)return
      let ctx=c.getContext('2d')!
      if(layerOnly){
        const canvas=document.createElement('canvas')
        canvas.width=c.width;canvas.height=c.height
        ctx=canvas.getContext('2d',{willReadFrequently:true})!
        composite(ctx,{...stack.current,layers:l.group?affected(stack.current.layers,[l.id]).map(a=>a===l?{...a,parent:undefined,blend:undefined}:a):[{...l,parent:undefined,clip:false,blend:undefined}]},vbHeight,undefined,paperW,paperH)
      }
      pickDrag.current={id:e.pointerId,ctx}
      e.currentTarget.setPointerCapture(e.pointerId)
      sample(e)
      return
    }
    if(pickDrag.current)return
    if(!isPanMode&&e.button!==1&&l.group){toast(ui("请选择文件夹内的绘画图层"));return}
    if(!isPanMode&&e.button!==1&&l.alphaLock&&(tool==='erase'||!!(e.buttons&32))){toast(ui("已锁定透明像素，请先解除透明锁"));return}
    if (!isPanMode && e.button !== 1 && blocked(stack.current.layers,l)) { toast(ui("请先显示并解锁当前图层")); return }
    if (e.button === 1 || isPanMode) return
    if (e.pointerType !== 'pen' && e.button !== 0) return
    if (pointerStateRef.current) return

    e.preventDefault()
    e.stopPropagation()
    const paperEl = paperRef.current
    if (!paperEl) return
    try { paperEl.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
    const rect = paperEl.getBoundingClientRect()
    if(tool==='bucket' && !(e.buttons&32)){
      releaseEraser()
      try{
        const c=document.createElement('canvas')
        if(paperW*paperH>12582912||Math.max(paperW,paperH)>8192)throw Error(ui("超出安全画布大小"))
        c.width=paperW;c.height=paperH
        const g=c.getContext('2d',{willReadFrequently:true})!
        const page=stack.current
        composite(g,fillOpts.all?page:{...page,layers:[{...l,parent:undefined,clip:false,blend:undefined,opacity:100}]},vbHeight)
        const ref=g.getImageData(0,0,paperW,paperH)
        c.width=0
        const fill=region(ref,Math.floor((e.clientX-rect.left)*paperW/rect.width),Math.floor((e.clientY-rect.top)*paperH/rect.height),fillOpts)
        const s:Stroke={id:uid(),tool:'pen',pageIndex:safeIdx,points:[[0,0,1],[1,1,1]],size:1,opacity:1,color:cfg[activePen].color,fill,atop:l.alphaLock}
        const next={...l,strokes:[...l.strokes,s]}
        if(new Blob([JSON.stringify({...page,layers:page.layers.map(a=>a===l?next:a)})]).size>15*1024*1024)throw Error(ui("填充后画页接近保存上限，请先拆分画页"))
        mutate(next)
      }catch(err){toast(err instanceof Error?err.message:ui("填充失败"))}
      return
    }
    const isEraser = tool === 'erase' || (e.pointerType === 'pen' && !!(e.buttons & 32))

    if (isEraser) {
      const hidden = new Set<string>()
      let cut: Stroke | undefined
      if (!whole) {
        if (!strokesRef.current.some(s => !(s as Stroke).cut)) return
        cut = { id: uid(), pageIndex: safeIdx, tool: 'pen', color: '#000000', opacity: 1, size: (diameter * 1000) / paperW, cut: true, points: [] }
        try { eraser.current ??= eraserSession(committedCanvasRef.current!.getContext('2d')!, stack.current, paperW, paperH, vbHeight) }
        catch { toast(ui("橡皮预览内存不足")); return }
      }
      const eraseState = { kind: 'erase' as const, pointerId: e.pointerId, rect, hidden, cut, prevPt: undefined as ArtPoint | undefined }
      pointerStateRef.current = eraseState
      processEraseMove(e.nativeEvent, eraseState)
      return
    }

    const session = createLiveInkSession(cfg, activePen, safeIdx, rect.width, rect.height)
    const drawState = {
      kind: 'draw' as const,
      pointerId: e.pointerId,
      session,
      rect,
      prevPt: undefined as ArtPoint | undefined,
      penDetected: penConnected
    }
    pointerStateRef.current = drawState
    processDrawMove(e.nativeEvent, drawState)
  }

  const processDrawMove = (
    nativeEvent: PointerEvent,
    st: { session: LiveInkSession; rect: DOMRect; prevPt?: ArtPoint; penDetected: boolean }
  ) => {
    const res = st.session.pushEvent(nativeEvent, st.rect)
    if (res.isPen && !st.penDetected && st.prevPt && res.lastPoint && Math.abs(st.prevPt[2] - res.lastPoint[2]) > 0.001) {
      st.penDetected = true
      setPenConnected(true)
    }
    st.prevPt = res.lastPoint ?? st.prevPt

    const live = liveCanvasRef.current
    const ctx = live?.getContext('2d')
    if (live && ctx) {
      ctx.clearRect(0, 0, live.width, live.height)
      const page=stack.current,l=selected(page),s={...st.session.stroke,points:res.points,style:choice.style,atop:l.alphaLock}
      if(complex(page.layers)||page.layers.some(a=>a.blend)){
        const target=committedCanvasRef.current!.getContext('2d')!
        try{
          eraser.current??=eraserSession(target,page,paperW,paperH,vbHeight)
          eraser.current.drawPen(s,choice.assets,false)
        }catch{
          releaseEraser()
          composite(target,{...page,assets:{...page.assets,...choice.assets},
            layers:page.layers.map(a=>a===l?{...a,strokes:[...a.strokes,s]}:a)},vbHeight,undefined,paperW,paperH)
        }
      }else paint(ctx,s,choice.assets,vbHeight)
    }
  }

  const processEraseMove = (
    nativeEvent: PointerEvent,
    st: { rect: DOMRect; hidden: Set<string>; cut?: Stroke; prevPt?: ArtPoint }
  ) => {
    const coalesced = nativeEvent.getCoalescedEvents?.()
    const samples = coalesced && coalesced.length > 0 ? coalesced : [nativeEvent]
    let changed = false
    for (const ev of samples) {
      const pen = ev.pointerType === 'pen'
      const p = point(
        (ev.clientX - st.rect.left) / st.rect.width,
        (ev.clientY - st.rect.top) / st.rect.height,
        pen ? ev.pressure : MOUSE_SIMULATED_PRESSURE
      )
      const from = st.prevPt ?? p
      if (st.cut) {
        p[2] = pen ? 0.15 + 0.85 * ev.pressure : 1
        st.cut.points.push(p)
        eraser.current?.cut(st.cut)
        st.prevPt = p
        continue
      }
      const steps = Math.max(1, Math.ceil(Math.hypot((p[0] - from[0]) * paperW, (p[1] - from[1]) * paperH) / 4))
      for (let j = 1; j <= steps; j++) {
        const test = point(from[0] + ((p[0] - from[0]) * j) / steps, from[1] + ((p[1] - from[1]) * j) / steps, p[2])
        for (const s of strokesRef.current) {
          const op = s as Stroke
          if (op.cut || op.fill || st.hidden.has(s.id)) continue
          const pt = localPoint(op, test[0] * paperW, test[1] * paperH)
          if (intersects(s, [pt.x / paperW, pt.y / paperH, test[2]], paperW, paperH, diameter / 2)) {
            st.hidden.add(s.id)
            changed = true
          }
        }
      }
      st.prevPt = p
    }
    if (changed) rebuildCommittedCanvas(st.hidden)
  }

  const handlePaperPointerMove = (e: PE<HTMLDivElement>) => {
    if(pickDrag.current)return sample(e)
    const st = pointerStateRef.current
    if (!st || st.pointerId !== e.pointerId || st.kind === 'pan') return
    if (st.kind === 'draw') processDrawMove(e.nativeEvent, st)
    else if (st.kind === 'erase') processEraseMove(e.nativeEvent, st)
  }

  const finishPaperPointer = (e: PE<HTMLDivElement>, commit: boolean) => {
    if(pickDrag.current?.id===e.pointerId){
      const d=pickDrag.current
      pickDrag.current=null
      if(d.hex)commitActiveColor(d.hex)
      if(!commit)setAltPick(false)
      return
    }
    const st = pointerStateRef.current
    if (!st || st.pointerId !== e.pointerId || st.kind === 'pan') return
    pointerStateRef.current = null
    if (st.kind === 'erase' && st.cut) {
      eraser.current!.finish(commit)
      if (commit) {
        const page = stack.current, l = selected(page)
        const next = { ...l, strokes: [...l.strokes, st.cut] }
        change({ ...page, layers: page.layers.map(item => (item === l ? next : item)) }, true, undefined, true)
      }
      if (whole) releaseEraser()
      return
    }
    clearLiveCanvas()
    if (!commit) {
      if(st.kind==='draw' && (complex(stack.current.layers)||stack.current.layers.some(a=>a.blend))){
        if(eraser.current)eraser.current.cancelPen()
        else rebuildCommittedCanvas()
      }
      if (st.kind === 'erase' && st.hidden.size) rebuildCommittedCanvas()
      return
    }
    if (st.kind === 'draw') {
      const finished = st.session.finish()
      if (finished.points.length > 0) commitNewStroke(finished)
      else eraser.current?.cancelPen()
    } else if (st.kind === 'erase') {
      if (st.hidden.size > 0) {
        mutate(omit(selected(stack.current), st.hidden))
      }
    }
  }

  // Smooth zoom around cursor on wheel
  const handleViewportWheel = (e: WE<HTMLDivElement>) => {
    if (pointerStateRef.current) return
    if (e.deltaY === 0) return
    e.preventDefault()
    const vp = viewportRef.current
    if (!vp) return
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
    const nextZoom = Math.round(clamp(zoom * factor, 0.035, 4.0) * 100) / 100
    if (nextZoom === zoom) return
    const rect = vp.getBoundingClientRect()
    const cx = e.clientX - (rect.left + rect.width / 2)
    const cy = e.clientY - (rect.top + rect.height / 2)
    const ratio = nextZoom / zoom
    autoFit.current = false
    setZoom(nextZoom)
    setPan(prev => ({
      x: cx - (cx - prev.x) * ratio,
      y: cy - (cy - prev.y) * ratio
    }))
  }

  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if(prismEdit||penPreview||keyDialog.current?.open || e.isComposing || e.getModifierState('AltGraph'))return
      if (document.querySelector('.bk-shade')) return
      const historyKey = artHistoryKey(e)
      if (historyKey && !frame && !pickDrag.current && !altPick) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (historyKey === 'redo') handleRedo()
        else handleUndo()
        return
      }
      if ((e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) return
      const cmd=e.ctrlKey||e.metaKey,key=e.key.toLowerCase()
      if(!frame&&!e.altKey&&!pointerStateRef.current&&!e.repeat){
        if(!cmd&&key==='p'&&!bindings.includes('P')){e.preventDefault();e.stopImmediatePropagation();void artCommand('pen');return}
        if(cmd&&['j','x','c','v'].includes(key)){
          e.stopImmediatePropagation()
          if(key==='v'){
            clearTimeout(creativePaste.current)
            creativePaste.current=window.setTimeout(()=>void artCommand('paste'),80)
          }else{
            e.preventDefault()
            void artCommand(key==='j'?'duplicate':key==='x'?'cut':'copy')
          }
          return
        }
      }
      if(e.key==='Alt' && !e.ctrlKey && !e.metaKey && !frame && !pointerStateRef.current){
        e.preventDefault();e.stopImmediatePropagation();hideNib();setAltPick(true);return
      }
      if(e.key==='Escape' && (altPick||dropper)){
        e.preventDefault();e.stopImmediatePropagation();stopPick();setDropper(false);return
      }
      if(pickDrag.current || altPick)return
      if (e.code === 'Space') { e.preventDefault(); setSpacePan(true); return }
      if (e.ctrlKey && e.key.toLowerCase() === 't') { e.preventDefault(); e.stopImmediatePropagation(); startTransform(); return }
      if (frame) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (e.key === 'Escape' || e.key === 'Enter') endTransform(e.key === 'Enter')
        if (e.key.startsWith('Arrow')) {
          const k = e.shiftKey ? 10 : 1
          updateFrame({
            ...frame,
            x: frame.x + k * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')),
            y: frame.y + k * (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'))
          })
        }
        return
      }
      if (e.key === 'Escape') {
        hideNib()
        if (document.querySelector('[data-art-island-pop]')) return
        if (artLayout.immersed) {
          e.preventDefault()
          e.stopImmediatePropagation()
          setArtImmersed(false)
          return
        }
        void moveTo(-1)
        return
      }
      if (e.key === '0') fitPaperToViewport()
      if (!e.ctrlKey && !e.altKey && !e.metaKey) {
        if(e.shiftKey||pointerStateRef.current||e.key.length!==1)return
        if(e.key.toLowerCase()==='g'){e.preventDefault();e.stopImmediatePropagation();hideNib();selectToolSafe('bucket');return}
        const i=bindings.indexOf(e.key.toUpperCase())
        if(i<0)return
        e.preventDefault();e.stopImmediatePropagation()
        if(i===0)selectToolSafe(lastPen)
        if(i===1)selectToolSafe('erase')
        if(i===2)selectToolSafe('pan')
        if(i===3){hideNib();setDropper(true)}
      }
    }
    const up = (e: KeyboardEvent) => {
      if(e.key==='Alt' && altPick){e.preventDefault();stopPick()}
      if(e.code==='Space')setSpacePan(false)
    }
    const reset=()=>{stopPick();setSpacePan(false)}
    window.addEventListener('blur',reset)
    window.addEventListener('keydown', keys, true)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('blur',reset)
      window.removeEventListener('keydown', keys, true)
      window.removeEventListener('keyup', up)
    }
  })

  const busy = useRef(false)
  const closing = useRef(false)
  useEffect(() => {
    const web = window.chrome?.webview as unknown as EventTarget
    if (!web) return
    let disposed = false
    const handle = async (e: Event) => {
      if ((e as MessageEvent).data !== 'ir-art-flush' || closing.current) return
      closing.current = true
      try {
        if (creativePending.current || cache.current || busy.current || pointerStateRef.current) throw Error('finish drawing')
        flushMeta()
        await flushPendingSketchPages()
        await flushHostUiSettings()
        await invoke('artCloseAck', { saved: true })
      } catch {
        if (!disposed) {
          setSaveState('error')
          toast(ui("画页仍在操作或保存失败，请完成当前操作后再关闭"))
        }
        await invoke('artCloseAck', { saved: false }).catch(() => {})
      } finally {
        closing.current = false
      }
    }
    web.addEventListener('message', handle)
    void invoke('artSession', { open: true })
    return () => {
      disposed = true
      web.removeEventListener('message', handle)
      void invoke('artSession', { open: false }).catch(() => {})
    }
  }, [])

  async function moveTo(i: number, action?: 'new' | 'copy' | 'delete' | 'undo' | 'sort' | 'export' | 'project') {
    if (creativePending.current || cache.current || busy.current || pointerStateRef.current) return
    busy.current = true
    try {
      flushMeta()
      await flushPendingSketchPages(book.id)
      if (i < 0) {
        await flushHostUiSettings()
        back()
        return
      }
      if (fault) return
      if (action === 'project') {
        await flushHostUiSettings()
        share(true)
        return
      }
      if (action === 'export') {
        const exportAdj = adjustDraft !== null ? adjustDraft : pageAdjustmentsRef.current
        const raw = exportDocument(stack.current, paperW, paperH, currentMeta.paper ?? '#ffffff', vbHeight, exportAdj)
        const res = await exportSketchPagePng(book.title, safeIdx + 1, raw)
        if (!res.canceled) toast(ui("已导出 PNG"))
        return
      }
      const next = [...pagesRef.current]
      if (action === 'new' || action === 'copy') {
        const fresh = { ...createSketchPageMeta(paperW, paperH), ppi: currentMeta.ppi, paper: currentMeta.paper }
        if (action === 'copy') {
          const copyAdj = pageAdjustmentsRef.current
          await saveSketchPageImmediate(book.id, fresh.id, {
            version: 3,
            pageId: fresh.id,
            width: paperW,
            height: paperH,
            updated: Date.now(),
            strokes: [],
            stack: stack.current,
            ...(copyAdj.length > 0 ? { adjustments: copyAdj } : {})
          })
          fresh.strokeCount = currentMeta.strokeCount
        }
        next.splice(i, 0, fresh)
      }
      if (action === 'delete' && next.length > 1) {
        stash({ page: currentMeta, index: safeIdx })
        next.splice(safeIdx, 1)
      }
      if (action === 'undo' && deleted) {
        next.splice(i, 0, deleted.page)
        stash(undefined)
      }
      if (action === 'sort') {
        next.splice(i, 0, ...next.splice(safeIdx, 1))
      }
      if (action) {
        const nextCover = action === 'delete' && bookRef.current.coverPageId === currentMeta.id ? undefined : bookRef.current.coverPageId
        save({ ...bookRef.current, sketchPages: next, coverPageId: nextCover })
        await flushHostUiSettings()
      }
      setPageIdx(Math.min(i, next.length - 1))
    } catch {
      setSaveState('error')
      toast(ui("操作未完成，请检查磁盘空间和单页大小后重试"))
    } finally {
      busy.current = false
    }
  }

  const updateActiveTip = (patch: Partial<Tip>) => {
    configure(prev => ({
      ...prev,
      [activePen]: {
        ...prev[activePen],
        [activePen]: { ...prev[activePen][activePen], ...patch }
      }
    }))
  }

  const commitActiveColor = (hexColor: string) => {
    updateActiveTip({ color: hexColor })
    setRecentColors(prev => pushRecentColor(prev, hexColor))
  }

  const setPaperColor = (nextPaper: string) => {
    save({ ...bookRef.current, sketchPages: pages.map(a => (a === currentMeta ? { ...a, paper: nextPaper } : a)) })
  }

  const clearCurrentLayer = () => {
    const l = selected(stack.current)
    if (l.group||l.alphaLock||blocked(stack.current.layers,l)||!strokesRef.current.length) return
    mutate({ ...l, parts: undefined, strokes: [] })
  }

  const stepZoom = (factor: number) => {
    autoFit.current = false
    setZoom(z => Math.round(clamp(z * factor, 0.035, 4.0) * 100) / 100)
  }

  const thumbnailSource=useCallback((item?:Stack['layers'][number])=>{
    if(pointerStateRef.current||loading.current||cache.current)return null
    if(!item)return committedCanvasRef.current??undefined
    if(item!==selected(stack.current))return undefined
    if(eraser.current)return eraser.current.layerCanvas
    if(stack.current.layers.length===1&&!item.blend&&item.visible&&item.opacity===100)return committedCanvasRef.current??undefined
    return undefined
  },[])

  const leftPanelNode = (
    <ArtPagesPanel
      bookId={book.id}
      pages={pages}
      safeIdx={safeIdx}
      coverPageId={book.coverPageId}
      source={thumbnailSource}
      liveStack={stack.current}
      deleted={deleted}
      disabled={Boolean(frame)}
      onSelectPage={i => { void moveTo(i) }}
      onAddPage={() => { void moveTo(safeIdx + 1, 'new') }}
      onCopyPage={() => { void moveTo(safeIdx + 1, 'copy') }}
      onRenamePage={(p, name) => save({ ...bookRef.current, sketchPages: pages.map(a => (a === p ? { ...a, name } : a)) })}
      onMovePage={targetIdx => { void moveTo(targetIdx, 'sort') }}
      onDeletePage={() => { void moveTo(safeIdx, 'delete') }}
      onRestorePage={() => { if (deleted) void moveTo(Math.min(deleted.index, pages.length), 'undo') }}
      onSetCoverPage={pid => {
        const nextCover = bookRef.current.coverPageId === pid ? undefined : pid
        save({ ...bookRef.current, coverPageId: nextCover })
        toast(nextCover ? ui("已设为画本封面页") : ui("已取消指定封面页"))
      }}
    />
  )

  const adjustDirty = adjustDraft !== null && effectsKey(adjustDraft) !== effectsKey(pageAdjustments)

  const openArtAdjust = () => {
    if (adjustDraft === null) setAdjustDraft(pageAdjustments.map(n => structuredClone(n)))
    setRightTab('adjust')
    if (!artLayout.rightOpen) toggleArtRightOpen()
  }

  const cancelArtAdjust = () => {
    setAdjustDraft(null)
    setAdjustCompare(false)
    setRightTab('draw')
  }

  const rightPanelNode = (
    <div className="art-drawer-panel art-right-panel" data-art-right-panel>
      {frame && (
        <div className="art-xform-lock-banner" role="status">
          {ui("拖动内部移动 · 四角等比 · 角外旋转 (Shift 15°) · Enter 确认")}
        </div>
      )}
      <div className="art-right-mode-bar" role="tablist" aria-label={ui("画册右侧面板模式")}>
        <button
          type="button"
          role="tab"
          aria-selected={rightTab === 'draw'}
          className={`sk-btn ${rightTab === 'draw' ? 'is-active' : ''}`}
          onClick={() => setRightTab('draw')}
        >
          {ui("画笔与图层")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={rightTab === 'adjust'}
          data-art-adjust-tab="true"
          className={`sk-btn ${rightTab === 'adjust' ? 'is-active' : ''}`}
          onClick={openArtAdjust}
        >
          <SlidersHorizontal size={12} />{ui("画面调色")}{pageAdjustments.length > 0 ? ui(" · 已启用") : ''}
        </button>
      </div>
      {rightTab === 'adjust' ? (
        <ArtAdjustPanel
          draftEffects={adjustDraft ?? pageAdjustments}
          dirty={adjustDirty}
          compareOriginal={adjustCompare}
          userPresets={sharedUserPresets}
          disabled={Boolean(frame) || loadingPage || fault}
          onChangeDraft={next => {
            setAdjustCompare(false)
            setAdjustDraft(next)
          }}
          onToggleCompare={() => setAdjustCompare(v => !v)}
          onApply={() => {
            if (adjustDraft !== null) commitAdjustments(adjustDraft, true)
            setRightTab('draw')
          }}
          onCancel={cancelArtAdjust}
          onReset={() => {
            setAdjustCompare(false)
            setAdjustDraft([])
          }}
        />
      ) : (
        <>
          <div className="art-right-top-scroll">
            {tool==='bucket'&&<section className="art-fill-settings" aria-label={ui("油漆桶选项")}>
              <strong>{ui("油漆桶 · G")}</strong>
              <label>{ui("参考")}<select value={fillOpts.all?'all':'layer'} onChange={e=>setFillOpts({...fillOpts,all:e.target.value==='all'})}>
                <option value="all">{ui("全部可见图层")}</option><option value="layer">{ui("当前图层")}</option>
              </select></label>
              <label>{ui("容差")}<input type="range" min="0" max="255" value={fillOpts.tolerance} onChange={e=>setFillOpts({...fillOpts,tolerance:+e.target.value})}/>{fillOpts.tolerance}</label>
              <label>{ui("扩展")}<input type="range" min="0" max="6" value={fillOpts.expand} onChange={e=>setFillOpts({...fillOpts,expand:+e.target.value})}/>{fillOpts.expand} px</label>
              <label>{ui("仅连续区域")}<input type="checkbox" checked={fillOpts.connected} onChange={e=>setFillOpts({...fillOpts,connected:e.target.checked})}/></label>
              <label>{ui("抗锯齿")}<input type="checkbox" checked={fillOpts.aa} onChange={e=>setFillOpts({...fillOpts,aa:e.target.checked})}/></label>
            </section>}
            <BrushPanel
              cfg={cfg}
              pen={activePen}
              tool={tool}
              recentColors={recentColors}
              whole={whole}
              diameter={diameter}
              adjust={p => configure(prev => ({ ...prev, [activePen]: { ...prev[activePen], ...p } }))}
              choice={choice}
              select={c => choose(prev => ({ ...prev, [activePen]: c }))}
              selectTool={t => selectToolSafe(t)}
              onCommitColor={commitActiveColor}
              onSetWhole={setWhole}
              onSetDiameter={setDiameter}
              notify={toast}
              used={stack.current.assets}
              disabled={Boolean(frame)}
            />
          </div>
          <div className="creative-art-actions" role="toolbar" aria-label={ui("跨工作区图层操作")}>
            <button type="button" data-art-prism disabled={!!frame||creativeBusy} onClick={()=>void artCommand('prism')} title={ui("在 Prism 编辑所选图层")}><Blend size={14}/>Prism</button>
            <button type="button" data-art-import title={ui("导入图片图层")} disabled={!!frame||creativeBusy} onClick={()=>void artCommand('image')}><ImagePlus size={14}/></button>
            <button type="button" data-art-copy title={ui("复制图层 Ctrl+C")} disabled={!!frame||creativeBusy} onClick={()=>void artCommand('copy')}><CopyLayers size={14}/></button>
            <button type="button" data-art-paste title={ui("粘贴图层 Ctrl+V")} disabled={!!frame||creativeBusy} onClick={()=>void artCommand('paste')}><ClipboardPaste size={14}/></button>
          </div>
          {sharePage&&<ArtProjectDialog book={book} current={currentMeta.id} toast={toast} close={()=>share(false)}/>}
          <LayerPanel
            source={thumbnailSource}
            state={stack.current}
            change={change}
            notify={toast}
            page={currentMeta}
            fault={fault}
            onPaperChange={setPaperColor}
            disabled={Boolean(frame)}
          />
        </>
      )}
    </div>
  )

  const saveLabel = saveState === 'saving' ? ui("保存中…") : saveState === 'error' ? ui("保存异常") : ui("已保存")

  return (
    <div
      className={`art-stage sk-stage ${artLayout.immersed ? 'is-immersed' : ''}`}
      onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
      onDrop={e=>{
        if(prismEdit||penPreview||creativeBusy||frame)return
        const files=Array.from(e.dataTransfer.files).filter(f=>f.type.startsWith('image/'))
        if(files.length){e.preventDefault();e.stopPropagation();void importArtFiles(files).catch(e=>toast(e.message))}
      }}
      data-art-stage
      data-art-transform={frame ? 'active' : 'idle'}
      data-art-tool={tool}
      data-art-eraser-mode={whole ? 'whole' : 'partial'}
      data-art-immersed={artLayout.immersed ? 'true' : 'false'}
    >
      {prismEdit&&<Suspense fallback={null}><LayerEditor key={prismEdit.asset.path} asset={prismEdit.asset} returnSession={prismEdit.session} onClose={prismEdit.session.onCancel}/></Suspense>}
      {penPreview&&<ArtPen width={paperW} height={paperH} sourceUrl={penPreview}
        onApply={async (pngUrl:string)=>{await attachRaster(stack.current,pngUrl,ui("钢笔图层"));openPen(null)}} onClose={()=>openPen(null)}/>}
      {/* Top-Left Floating Identity Capsule */}
      {!artLayout.immersed && (
        <div className="art-float-tl sk-pill" data-art-capsule="top-left" onPointerDown={e => e.stopPropagation()}>
          <button
            type="button"
            className="sk-btn sk-icon-only"
            title={ui("返回画册作品库 (Esc)")}
            aria-label={ui("返回画册")}
            onClick={() => { void moveTo(-1) }}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            type="button"
            className="sk-btn sk-icon-only"
            title={artLayout.leftOpen ? ui("收起左侧画页抽屉 ([)") : ui("展开左侧画页抽屉 ([)")}
            aria-label={ui("切换左侧画页抽屉")}
            aria-pressed={artLayout.leftOpen}
            onClick={toggleArtLeftOpen}
          >
            <PanelLeft size={15} />
          </button>
          <button type="button" className="sk-btn sk-icon-only" data-art-pen title={ui("钢笔 · ")+editorShortcutHint('art','P')} disabled={!!frame||creativeBusy} onClick={()=>void artCommand('pen')}><PenTool size={15}/></button>
          <button type="button" className="sk-btn" title={ui("吸管与工具快捷键 · 按住 Alt 临时吸色")} onClick={()=>keyDialog.current?.showModal()}>{picking?ui("吸色中"):ui("键位")}</button>
          <dialog ref={keyDialog} className="art-key-dialog" onKeyDown={e=>e.stopPropagation()}>
            <strong>{ui("绘画快捷键")}</strong>
            <p>{ui("按住 Alt 临时吸色，点击或拖动取色。透明处保留原色。")}</p>
            <label>{ui("取色范围")}<select value={layerOnly?'layer':'all'} onChange={e=>setLayerOnly(e.target.value==='layer')}>
              <option value="all">{ui("全部可见图层")}</option><option value="layer">{ui("当前图层")}</option>
            </select></label>
            {[ui("上支画笔"),ui("橡皮擦"),ui("平移"),ui("吸管")].map((name,i)=><label key={name}>{name}
              <select value={bindings[i]} onChange={e=>{
                const next=bindings.slice(0,i)+e.target.value+bindings.slice(i+1)
                setBindings(next);try{localStorage.setItem('ir-art-keys-v1',next)}catch{toast(ui("键位仅本次生效"))}
              }}>
                {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',k=><option key={k} value={k} disabled={k==='G'||(bindings.includes(k)&&bindings[i]!==k)}>{k}{k==='G'?ui(" · 油漆桶"):bindings.includes(k)&&bindings[i]!==k?ui(" · 已占用"):''}</option>)}
              </select>
            </label>)}
            <p>{ui("G 油漆桶　空格 临时平移　Ctrl + T 自由变换　Tab 沉浸")}</p>
            <details style={{maxHeight:108,overflow:'auto',fontSize:11,marginBottom:8}}>
              <summary>{ui("开源许可 · q-floodfill 1.3.1")}</summary>
              <p style={{whiteSpace:'pre-wrap'}}>{fillLicense}</p>
            </details>
            <button className="sk-btn" onClick={()=>{setBindings('BEHI');try{localStorage.removeItem('ir-art-keys-v1')}catch{toast(ui("键位仅本次生效"))}}}>{ui("恢复默认")}</button>
            <button className="sk-btn" onClick={()=>keyDialog.current?.close()}>{ui("完成")}</button>
          </dialog>
          <i className="sk-sep" aria-hidden="true" />
          <button
            type="button"
            className="art-capsule-title"
            title={ui("点击重命名画本")}
            onClick={rename}
          >
            {book.title || ui("未命名画本")}
          </button>
          <span
            className={`sk-save-state art-save-pill ${saveState === 'saving' ? 'is-saving' : saveState === 'error' ? 'is-error' : ''}`}
            data-sketch-save-state={saveState}
          >
            <i className="art-save-dot" aria-hidden="true" />
            {saveLabel}
          </span>
        </div>
      )}

      {/* Transform Confirmation Pill */}
      {frame && (
        <div className="art-xform-bar sk-pill" role="toolbar" aria-label={ui("自由变换确认栏")} onPointerDown={e => e.stopPropagation()}>
          <span className="art-xform-hint">{ui("拖动变换框 · 角外旋转 (Shift 15°)")}</span>
          <button
            type="button"
            className="art-xform-btn is-primary"
            title={ui("确认变换 (Enter)")}
            onClick={() => endTransform(true)}
          >
            <Check size={14} />
            <span>{ui("确认 · Enter")}</span>
          </button>
          <button
            type="button"
            className="art-xform-btn"
            title={ui("取消变换 (Esc)")}
            onClick={() => endTransform(false)}
          >
            <X size={14} />
            <span>{ui("取消 · Esc")}</span>
          </button>
        </div>
      )}

      {/* Immersive Restore Capsule */}
      {artLayout.immersed && (
        <button
          type="button"
          className="art-immerse-restore sk-pill"
          data-art-immerse-restore
          title={ui("恢复画册界面 (Tab / Esc)")}
          onClick={() => setArtImmersed(false)}
        >
          <Eye size={14} />
          <span>{ui("恢复界面 (Tab)")}</span>
        </button>
      )}

      {/* Pure Blank Drawing Paper Stage */}
      <div
        ref={viewportRef}
        className={`sk-viewport${isPanMode ? ' is-panning' : ''}${draggingPan ? ' is-dragging' : ''}`}
        onWheel={handleViewportWheel}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onContextMenu={e => e.preventDefault()}
      >
        {/* Draggable & Foldable Floating Ink Island */}
        {!artLayout.immersed && (
          <ArtInkIsland
            tool={tool}
            pen={activePen}
            tip={cfg[activePen]}
            recentColors={recentColors}
            wholeErase={whole}
            eraserDiameter={diameter}
            transforming={Boolean(frame)}
            canUndo={past.current.length > 0}
            canRedo={future.current.length > 0}
            paper={currentMeta.paper ?? '#ffffff'}
            disabled={Boolean(frame)}
            onSelectTool={selectToolSafe}
            onUpdateTip={updateActiveTip}
            onCommitColor={commitActiveColor}
            onSetWholeErase={setWhole}
            onSetEraserDiameter={setDiameter}
            onStartTransform={() => (frame ? endTransform(true) : startTransform())}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClearLayer={clearCurrentLayer}
            onSetPaper={setPaperColor}
          />
        )}

        <div
          className="sk-paper-wrap"
          style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
        >
          <div
            ref={paperRef}
            tabIndex={-1}
            className={'sk-paper' + (tool!=='bucket' && !picking && !frame && !isPanMode && !loadingPage && !fault ? ' ink-active' : '')}
            onPointerLeave={hideNib}
            onPointerMoveCapture={e => hover(e.nativeEvent)}
            onPointerEnter={e => hover(e.nativeEvent)}
            data-transparent={currentMeta.paper === 'transparent'}
            data-sketch-paper="true"
            data-page-id={currentMeta.id}
            style={{ cursor:picking||tool==='bucket'?'crosshair':undefined, width: paperW, height: paperH, backgroundColor: currentMeta.paper === 'transparent' ? undefined : currentMeta.paper }}
            onPointerDown={handlePaperPointerDown}
            onPointerMove={handlePaperPointerMove}
            onPointerUp={e => finishPaperPointer(e, true)}
            onLostPointerCapture={e => finishPaperPointer(e, true)}
            onPointerCancel={e => finishPaperPointer(e, false)}
          >
            <canvas ref={committedCanvasRef} className="sk-canvas" width={canvasDims.w} height={canvasDims.h} />
            <canvas
              ref={adjustCanvasRef}
              className="sk-canvas sk-adjust-overlay"
              data-sketch-adjusted={showAdjustedCanvas ? 'true' : 'false'}
              width={canvasDims.w}
              height={canvasDims.h}
              style={{ display: showAdjustedCanvas ? 'block' : 'none' }}
            />
            <canvas ref={liveCanvasRef} className="sk-canvas" width={canvasDims.w} height={canvasDims.h} />
            <div style={{ position: 'absolute', top: 0, left: 0, transformOrigin: '0 0', transform: 'scale(' + 1 / zoom + ')', pointerEvents: 'none', zIndex: 4 }}>
              <div ref={nib} className="art-nib" hidden />
            </div>
            {loadingPage && <div className="sk-paper-loading">{ui("正在翻开画纸…")}</div>}
          </div>
          {frame && <TransformBox frame={frame} zoom={zoom} update={updateFrame} pan={isPanMode && spacePan} />}
        </div>

        {/* Bottom Lightweight Canvas Control Capsule */}
        {!artLayout.immersed && (
          <div className="art-float-bottom sk-pill" data-art-capsule="bottom" onPointerDown={e => e.stopPropagation()}>
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={ui("缩小画布")}
              aria-label={ui("缩小画布")}
              onClick={() => stepZoom(1 / 1.15)}
            >
              <ZoomOut size={15} />
            </button>
            <button
              type="button"
              className="sk-btn art-zoom-readout"
              title={ui("适应画纸 (0)")}
              aria-label={ui("适应画纸")}
              onClick={fitPaperToViewport}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={ui("放大画布")}
              aria-label={ui("放大画布")}
              onClick={() => stepZoom(1.15)}
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={ui("复位画布视图 (0)")}
              aria-label={ui("复位画布视图")}
              onClick={fitPaperToViewport}
            >
              <RotateCcw size={13} />
            </button>
            <i className="sk-sep" aria-hidden="true" />
            <span className="art-bottom-meta" title={ui("当前画布像素尺寸与分辨率")}>
              {paperW}×{paperH}{penConnected ? ui(" · 压感") : ''}
            </span>
            <button
              type="button"
              className="sk-btn"
              title={ui("非破坏调整整幅画作色彩与光影（共享图片编辑器调色引擎）")}
              aria-label={ui("画面调色")}
              aria-pressed={rightTab === 'adjust' && artLayout.rightOpen}
              data-art-adjust-trigger="true"
              disabled={loadingPage || fault || Boolean(frame)}
              onClick={() => {
                if (rightTab === 'adjust' && artLayout.rightOpen) setRightTab('draw')
                else openArtAdjust()
              }}
            >
              <SlidersHorizontal size={14} />
              <span className="art-btn-label">{ui("调色")}{pageAdjustments.length > 0 ? '●' : ''}</span>
            </button>
            <button
              type="button"
              className="sk-btn"
              title={ui("导出当前画页为 PNG")}
              aria-label={ui("导出 PNG")}
              disabled={loadingPage || fault}
              data-sketch-export
              onClick={() => { void moveTo(safeIdx, 'export') }}
            >
              <Download size={14} />
              <span className="art-btn-label">{ui("导出 PNG")}</span>
            </button>
            <button type="button" className="sk-btn" data-art-export-project
              title={ui("导出画册工程")} aria-label={ui("导出画册工程")} disabled={loadingPage||fault||!!frame||creativeBusy}
              onClick={()=>void moveTo(safeIdx,'project')}>
              <ArrowUpFromLine size={15}/><span className="art-btn-label">{ui("导出工程")}</span>
            </button>
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={ui("沉浸模式 (Tab)")}
              aria-label={ui("沉浸模式")}
              onClick={toggleArtImmersed}
            >
              <Maximize2 size={14} />
            </button>
            <i className="sk-sep" aria-hidden="true" />
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={artLayout.rightOpen ? ui("收起右侧绘画抽屉 (])") : ui("展开右侧绘画抽屉 (])")}
              aria-label={ui("切换右侧绘画抽屉")}
              aria-pressed={artLayout.rightOpen}
              onClick={toggleArtRightOpen}
            >
              <PanelRight size={15} />
            </button>
          </div>
        )}
      </div>

      {/* Render Page Manager & Brush/Layer Panels directly into IR Native Floating Drawers */}
      {slots.leftEl && createPortal(leftPanelNode, slots.leftEl)}
      {slots.rightEl && createPortal(rightPanelNode, slots.rightEl)}
    </div>
  )
}

