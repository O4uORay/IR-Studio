import {PlayerMenu,type MenuPoint,type PlayerItem} from '../viewer/PlayerMenu'
import {useEmbeddedFrame} from '../viewer/useEmbeddedFrame'
import {useVideoOutput} from '../viewer/useVideoOutput'
import {ChevronDown,MoreHorizontal} from 'lucide-react'
import {AudioStage} from '../viewer/AudioStage'
import {usePlaybackLab} from '../viewer/usePlaybackLab'
import {PlaybackPanel} from '../viewer/PlaybackPanel'
import {watchPhase} from '../viewer/watchRules'
import {fontStack} from '../utils/fontRender'
import {DraftShelf} from '../drafts/DraftShelf'
import {CreativeBoard} from '../creative/CreativeBoard'
import type {History} from '../creative/useBoardHistory'
import {useImageFit} from '../viewer/useImageFit'
import {useViewerLook,ViewerAppearance} from '../viewer/ViewerAppearance'
import {ImageDock,FileDetails} from '../viewer/ViewerTools'
import {ViewerOutput} from '../viewer/ViewerOutput'
import {useViewerDraft} from '../viewer/useViewerDraft'
import {ViewerCaption,PictureActions} from '../viewer/ViewerChrome'
import {useExternalMedia} from '../hooks/useExternalMedia'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../utils/uiLanguage.ts'
import { CloseButton } from './CloseButton'
import { ViewerModeButtons } from './canvas/ViewerModeButtons'
import { applyGeminiSkinToRoot, sanitizeGeminiSkin } from '../themes/geminiSkins'
import { applyAccentThemeToRoot, sanitizeAccentTheme } from '../utils/accentTheme'
import { createPortal,flushSync } from 'react-dom'
import { VideoSeekPreview } from './canvas/VideoSeekPreview'
import {
  Component,
  useCallback,
  useMemo,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import {
  Camera, ChevronLeft, ChevronRight, Copy, ExternalLink, Film, FolderOpen, Image as ImageIcon,
  ListVideo, Maximize2, Pause, Pin, PinOff, Play, Repeat, RotateCcw,
  Scan, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Subtitles, Volume2, VolumeX, X, ZoomIn, ZoomOut
} from 'lucide-react'
import {
  beginWindowResize,
  copyAssetImage,
  invoke,
  onViewerPayload,
  onViewerEvent,
  openPrismWindow,
  sendViewerAction,
  viewerToggleTopmost
} from '../bridge'
import type { AssetDetail, ComfyWorkflowAnalysis } from '../types'
import { supportsImageEditing } from '../utils/imageEditing'
import { useViewerQuickEdit } from '../hooks/useViewerQuickEdit'
import { formatDuration, toRawMediaUrl, toVideoPlaybackUrl } from '../utils/colorAndMedia'
import type {EpisodeQueueItem} from '../utils/videoEpisodeQueue'
import { bypassHotkey, DEFAULT_HOTKEY_SETTINGS, matchesHotkey, type HotkeyAction, readHotkeySettings } from '../utils/hotkeyRegistry'
import { VIDEO_SPEED_OPTIONS } from '../utils/videoPlaybackMemory'
import { useNativeViewerDrag, useViewerWindowPresentation } from '../hooks/useViewerWindowPresentation'
import { releaseVideoElementDecoder, useVideoPlayerSession } from '../hooks/useVideoPlayerSession'
import { FrostedTooltipLayer } from './canvas/FrostedTooltipLayer'
import { ComfyParamsPanel } from './canvas/InspectorDrawer'
import { VideoEpisodeDrawer,markWatched } from './canvas/VideoEpisodeDrawer'
import { VideoGifClipBar } from './canvas/VideoGifClipBar'
import {
  useExternalSubtitle,
  VideoSettingsPopover,
  VideoSubtitleOverlay,
  VideoSubtitlePopover,
  type VideoLoopMode
} from './canvas/VideoPlayerPopovers'
import '../styles/video-player-stage.css'
import '../viewer/viewer.css'
import '../viewer/picture.css'

export type ViewerInitPayload = {
  external?:boolean
  editable?:boolean
  browseFolder?:boolean
  directoryVersion?:string
  audioAction?:'play'|'replace'|'next'|'enqueue'|'navigate'
  asset: AssetDetail
  analysis?: ComfyWorkflowAnalysis
  customCoverUrl?: string
  hasPrev?: boolean
  hasNext?: boolean
  episodeQueue?: EpisodeQueueItem[]
  mediaPlayer?: { volume: number; muted: boolean }
  theme?: 'dark' | 'light'
  originRect?: { left: number; top: number; width: number; height: number }
}

declare global {
  interface Window {
    __IR_WINDOW_MODE__?: 'main' | 'viewer' | 'prism' | 'cut' | 'cut-library'
    __IR_VIEWER_INIT__?: ViewerInitPayload
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const STANDALONE_RESIZE_DIRECTIONS = [
  'left', 'right', 'top', 'bottom',
  'topLeft', 'topRight', 'bottomLeft', 'bottomRight'
] as const

class ViewerErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }
  static getDerivedStateFromError() { return { hasError: true } }
  componentDidCatch() { /* prevent blank crash in standalone viewer */ }
  render() {
    if (this.state.hasError) {
      return (
        <div className="cs-sv-root" style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <p style={{ color: '#f4f1ec', fontSize: 13 }}>{ui("预览画面遇到瞬时异常，已安全拦截防止白屏。")}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="cs-primary-btn"
              onClick={() => this.setState({ hasError: false })}
            >
              {ui("重新加载画面")}
            </button>
            <button
              type="button"
              className="cs-ghost-btn"
              onClick={() => void invoke('windowClose')}
            >
              {ui("关闭窗口")}
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export function StandaloneViewerApp() {
  const [hotkeys, setHotkeys] = useState(DEFAULT_HOTKEY_SETTINGS)
  useEffect(() => {
    let active = true
    let liveUpdate = false
    let liveSkin = false
    const unsubscribe = onViewerEvent((action, value) => {
      if (action === 'hotkeysChanged') {
        liveUpdate = true
        setHotkeys(readHotkeySettings(value))
      } else if (action === 'appearanceChanged') {
        liveSkin = true
        const updated = value as { theme: 'light'|'dark'; skin: string }
        document.documentElement.dataset.theme = updated.theme
        applyGeminiSkinToRoot(sanitizeGeminiSkin(updated.skin))
      } else if (action === 'geminiSkinChanged') {
        applyGeminiSkinToRoot(sanitizeGeminiSkin(value))
      }
    })
    void invoke<{ hotkeysV1?: unknown; accentThemeV1?: unknown; geminiSkinV1?: unknown }>('getUiSettings').then(settings => {
      if (!active) return
      if (!liveUpdate) setHotkeys(readHotkeySettings(settings?.hotkeysV1))
      if (!liveSkin && settings?.geminiSkinV1) {
        applyGeminiSkinToRoot(sanitizeGeminiSkin(settings.geminiSkinV1))
      }
      if (settings?.accentThemeV1) {
        const mode = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
        applyAccentThemeToRoot(sanitizeAccentTheme(settings.accentThemeV1), mode)
      }
    }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [])
  const [topmost, setTopmost] = useState(false)
  const [session, setSession] = useState(() => ({ id: 0, payload: window.__IR_VIEWER_INIT__ }))
  const release = useRef<() => void>(() => {})
  useEffect(() => {
    window.__IR_VIEWER_INIT__ = undefined
    const replace = (payload?: ViewerInitPayload) => {
      release.current()
      document.querySelectorAll<HTMLMediaElement>('video[src],audio[src]').forEach(media => {
        media.pause()
        media.removeAttribute('src')
        media.load()
      })
      document.querySelectorAll('img').forEach(image => image.removeAttribute('src'))
      flushSync(() => setSession(old => ({ id: old.id + 1, payload })))
    }
    const clear = () => { setTopmost(false); replace() }
    const off = onViewerPayload(raw => {
      if (raw && typeof raw === 'object' && 'asset' in raw) replace(raw as ViewerInitPayload)
    })
    window.addEventListener('ir-release-viewer', clear)
    void invoke('viewerReady').catch(() => {})
    return () => { off(); window.removeEventListener('ir-release-viewer', clear) }
  }, [])
  return session.payload ? (
    <ViewerErrorBoundary key={session.id}>
      <StandaloneViewerInner initial={session.payload} release={release} hotkeys={hotkeys} topmost={topmost} setTopmost={setTopmost} />
    </ViewerErrorBoundary>
  ) : null
}

type EmbeddedActions={
  close:()=>void;detach:()=>void;move:(delta:number)=>void;episode:(path:string)=>void
  sync:(state:{volume:number;muted:boolean})=>void
  exported:(kind:'screenshot'|'gif',id:number)=>void
  background:()=>void;filter:(lora:string)=>void
}

export function EmbeddedViewer({initial,actions,hotkeys}:{initial:ViewerInitPayload;actions:EmbeddedActions;hotkeys:typeof DEFAULT_HOTKEY_SETTINGS}){
  const release=useRef(()=>{})
  const [pinned,pin]=useState(false)
  // A single in-window session keeps the size chosen for its first asset.
  const [base]=useState(()=>({width:initial.asset.width||0,height:initial.asset.height||0,video:initial.asset.kind==='video'}))
  useLayoutEffect(()=>{
    if(initial.asset.kind==='video')void invoke('embeddedMedia',{assetId:initial.asset.id}).catch(()=>{})
    return ()=>{
      void invoke('viewerDirty',{dirty:false}).catch(()=>{})
      if(initial.asset.kind==='video')void invoke('embeddedMedia').catch(()=>{})
    }
  },[initial.asset.id])
  return createPortal(<div className="iv-embedded cs-viewer-shade mounted open" data-viewer-phase="open" role="dialog" aria-modal="true">
    <StandaloneViewerInner key={initial.asset.path} initial={initial} hotkeys={hotkeys} release={release}
      topmost={pinned} setTopmost={pin} embedded={actions} base={base}/>
  </div>,document.body)
}

function StandaloneViewerInner({ initial, release, hotkeys, topmost, setTopmost,embedded,base }: {
  base?:{width:number;height:number;video:boolean}
  embedded?:EmbeddedActions
  hotkeys: typeof DEFAULT_HOTKEY_SETTINGS
  topmost: boolean
  setTopmost: (value: boolean) => void
  initial: ViewerInitPayload
  release: { current: () => void }
}) {
  useUiLocale()

  const [payload, setPayload] = useState<ViewerInitPayload | undefined>(initial)
  // The workbench hydrates dimensions and stream URLs after opening a card.
  // Merge only for the mounted item so a late result cannot change the session.
  useEffect(()=>{
    if(!embedded)return
    setPayload(prev=>prev&&prev.asset!==initial.asset&&prev.asset.path===initial.asset.path
      ?{...prev,asset:initial.asset,analysis:initial.analysis??prev.analysis}:prev)
  },[initial.asset,initial.analysis,!!embedded])
  const [paramsOpen, setParamsOpen] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [hudNotice, setHudNotice] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [viewerMenu, setViewerMenu] = useState<MenuPoint|null>(null)
  const [playTab,openTab]=useState(0)
  const [originalLoading, setOriginalLoading] = useState(false)

  useEffect(() => {
    if (!viewerMenu) return
    const dismiss = () => setViewerMenu(null)
    if(viewerMenu.devices==null)window.addEventListener('click',dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('click', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [viewerMenu])

  // ImageGlass zoom & pan
  const imageRef = useRef<HTMLImageElement>(null)
  const [failedImagePath, setFailedImagePath] = useState<string | null>(null)
  const [imgScale, setImgScale] = useState(1)
  const [imgPan, setImgPan] = useState({ x: 0, y: 0 })
  const [imgPanning, setImgPanning] = useState(false)
  const imgPanRef = useRef({ active: false, pointerId: -1, startX: 0, startY: 0, initX: 0, initY: 0 })

  // PotPlayer video state
  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const seekBarRef = useRef<HTMLDivElement>(null)
  const [vidPlaying, setVidPlaying] = useState(false)
  const [vidTime, setVidTime] = useState(0)
  const [vidDuration, setVidDuration] = useState(() => {
    const seconds = initial.asset.durationSec
    return seconds && Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  })
  const restoredVideo = useRef<HTMLVideoElement | null>(null)
  const userPausedRef = useRef(false)
  const [vidError, setVidError] = useState(false)
  const [vidMetaReady, setVidMetaReady] = useState(false)
  const [vidErrorHint, setVidErrorHint] = useState('')
  const [vidRetryNonce, setVidRetryNonce] = useState(0)
  const [hoverSeekRatio, setHoverSeekRatio] = useState<number | null>(null)
  const [draggingSeek, setDraggingSeek] = useState(false)
  const [draggingAbHandle, setDraggingAbHandle] = useState<'a' | 'b' | null>(null)
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const [subtitlePopoverOpen, setSubtitlePopoverOpen] = useState(false)
  const [settingsPopoverOpen, setSettingsPopoverOpen] = useState(false)
  const subtitleBtnRef = useRef<HTMLButtonElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [singleLoop, setSingleLoop] = useState(false)
  const [drawerRequested, setEpisodeDrawerOpen] = useState(()=>initial.asset.kind==='video'&&(sessionStorage.getItem('ir.series.panel')??(initial.external?'open':'closed'))==='open')
  const [episodeDrawerHoverOnly, setEpisodeDrawerHoverOnly] = useState(false)
  const vidLoadGuardRef = useRef<number | undefined>(undefined)

  // Audio player state
  const audioElRef = useRef<HTMLAudioElement>(null)
  const idleTimerRef = useRef<number | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const [hudPinnedHover, setHudPinnedHover] = useState(false)

  const asset = payload?.asset
  const [tool,panel]=useState<'look'|'info'|'cut'|'export'|'playback'>()
  const look=useViewerLook()
  const {jumpLocal,navigateLocal:moveLocal,siblings,position,refresh}=useExternalMedia(initial,setPayload,setToast)
  const {
    fullscreen: vidFullscreen,
    pureScreen,
    isMaximized,
    canResize,
    toggle: toggleFullscreen,
    togglePure,
    toggleMaximize,
    handleModeKey
  } = useViewerWindowPresentation(Boolean(asset), !!embedded)
  const immersive = vidFullscreen || pureScreen
  const nativeDrag = useNativeViewerDrag()
  const isImage = asset?.kind === 'image'
  const isVideo = asset?.kind === 'video'
  const isAudio = asset?.kind === 'audio'
  const rawUrl = asset?.kind === 'video' ? toVideoPlaybackUrl(asset.previewUrl ?? asset.thumbUrl)
    : toRawMediaUrl(asset?.previewUrl ?? asset?.thumbUrl)
  const imagePlaceholderUrl = isImage && asset?.thumbUrl && rawUrl && asset.thumbUrl !== rawUrl
    ? asset.thumbUrl
    : undefined
  const effectiveImageSrc = isImage ? rawUrl ?? imagePlaceholderUrl : undefined
  const canQuickEdit = Boolean(isImage && asset && (initial.editable??supportsImageEditing(asset.extension)))

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200)
  }, [])

  const [board,showBoard]=useState<{source:HTMLImageElement;recipe:import('../utils/imageEditing').ImageRecipe;registry:import('../utils/imageCpuPipeline').LutRegistry;start:'color'|'layers'|'crop'|'size'}>()
  const [blocked,guard]=useState(false),[shelf,manage]=useState(false)
  const [pixels,measure]=useState('')
  const quickEdit = useViewerQuickEdit({
    editing:!!board,
    asset,
    imageSrc: rawUrl ?? effectiveImageSrc,
    isImage: canQuickEdit,
    zoom:imgScale,
    onToast: showToast
  })

  useEffect(()=>{
    if(!tool||tool==='export'||tool==='cut')return
    const dismiss=(e:PointerEvent)=>{
      if(!(e.target as Element).closest('.iv-panel,.iv-utilities,.iv-menu,.font-picker,[role="listbox"]'))panel(undefined)
    }
    window.addEventListener('pointerdown',dismiss,true)
    return ()=>window.removeEventListener('pointerdown',dismiss,true)
  },[tool])

  const previousBoard=useRef<History|undefined>(undefined)
  const [requestedBoard,queueBoard]=useState<NonNullable<typeof board>['start']>()
  function openBoard(start:NonNullable<typeof board>['start']='layers'){
    panel(undefined)
    if(!board)queueBoard(start)
  }
  const handoff=useMemo(()=>quickEdit.buildHandoffDraft('standalone-viewer'),[quickEdit.buildHandoffDraft])
  const signature=useMemo(()=>handoff?JSON.stringify(handoff):'',[handoff])
  const draft=useViewerDraft(canQuickEdit?initial.asset:undefined,signature,quickEdit.restore,quickEdit.saveCopyAsync,showToast,blocked)
  // An edit click can arrive while the draft index or source is still loading.
  // Wait for the correct revision before creating a board. Never publish a
  // stale decode into a restored session or a different file.
  useEffect(()=>{
    if(!requestedBoard||draft.loading)return
    let live=true
    void quickEdit.editingInputs().then(inputs=>{
      if(live)showBoard({...inputs,start:requestedBoard})
    }).catch(e=>{if(live)showToast(String(e))}).finally(()=>{if(live)queueBoard(undefined)})
    return ()=>{live=false}
  },[requestedBoard,draft.loading,quickEdit.editingInputs,showToast])
  const navigateLocal=(delta:number)=>{
    if(!delta)return
    draft.request(()=>embedded?embedded.move(delta):moveLocal(delta))
  }
  useEffect(()=>{
    const edit=()=>panel('export')
    window.addEventListener('ir-viewer-export',edit)
    return ()=>window.removeEventListener('ir-viewer-export',edit)
  },[])
  const sendCut=()=>{
    if(!asset)return
    if(isImage&&canQuickEdit){panel('cut');return}
    panel(undefined)
    videoRef.current?.pause();audioElRef.current?.pause()
    void invoke('editLocalMedia',{path:asset.path,seconds:isVideo?vidTime:isAudio?audioElRef.current?.currentTime??0:0,cut:true}).catch(err=>showToast(String(err)))
  }
  const handleOpenInPrism = useCallback(() => {
    if (!asset || !canQuickEdit||blocked) return
    if(initial.external){void invoke('editLocalMedia',{path:asset.path,handoff}).catch(err=>showToast(String(err)));return}
    void openPrismWindow({ asset, handoff: handoff ?? null }).catch(err => {
      showToast((err as Error).message || ui("无法打开 IR Prism 窗口"))
    })
  }, [asset, canQuickEdit, initial.external, handoff, showToast,blocked])

  const flashNotice = useCallback((text: string) => {
    setHudNotice(text)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setHudNotice(null), 1100)
  }, [])

  const bumpHud = useCallback(() => {
    setHudVisible(true)
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = window.setTimeout(() => setHudVisible(false), 1800)
  }, [])

  // Entering pure canvas or native fullscreen immediately hides HUD for 0-chrome playback.
  useEffect(() => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (immersive) {
      setHudPinnedHover(false)
      setHudVisible(false)
    } else {
      setHudVisible(true)
    }
  }, [immersive])

  useEffect(() => () => {
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
  }, [])

  const videoSession = useVideoPlayerSession({
    active: asset,
    isVideo,
    videoRef,
    durationSec: vidDuration,
    initialMediaPlayer: payload?.mediaPlayer,
    onMediaPlayerChange: next => { if(embedded)embedded.sync(next);else void sendViewerAction('syncMediaPlayer', { volume: next.volume, muted: next.muted }) },
    onExportedAsset: (kind, assetId) => { if(embedded)embedded.exported(kind,assetId);else void sendViewerAction('exportedAsset', { kind, assetId }) },
    onToast: showToast,
    onFlashNotice: flashNotice
  })
  const vidRate = videoSession.playbackRate
  const vidVolume = videoSession.volume
  const vidMuted = videoSession.muted
  const subtitle = useExternalSubtitle(asset?.path, isVideo ? asset?.id : undefined)
  const [cancelNext,stopNext]=useState(false)
  const lab=usePlaybackLab({path:initial.asset.path,active:isVideo,video:videoRef,nonce:vidRetryNonce,volume:vidVolume,muted:vidMuted,
    subtitle,notify:showToast,reload:()=>{setVidError(false);setVidMetaReady(false);setVidErrorHint('');setVidRetryNonce(n=>n+1)}})
  videoSession.alternateAudio.current=lab.alternate
  const loopMode: VideoLoopMode = singleLoop ? 'single' : (videoSession.autoPlayNext ? 'autoNext' : 'stop')

  const handleSelectLoopMode = useCallback((mode: VideoLoopMode) => {
    if (mode === 'single') {
      setSingleLoop(true)
      videoSession.setAutoPlayNext(false, false)
      flashNotice(ui("循环模式：单集循环"))
    } else if (mode === 'autoNext') {
      setSingleLoop(false)
      videoSession.setAutoPlayNext(true, false)
      flashNotice(ui("循环模式：自动连播"))
    } else {
      setSingleLoop(false)
      videoSession.setAutoPlayNext(false, false)
      flashNotice(ui("循环模式：播完停止"))
    }
  }, [flashNotice, videoSession])

  const handleToggleAutoPlayNext = useCallback(() => {
    setSingleLoop(false)
    videoSession.toggleAutoPlayNext()
  }, [videoSession])

  const handlePickSubtitleFile = useCallback((file: File) => {
    void subtitle.loadFile(file).then(res => {
      if (!res) return
      if (res.ok) {
        flashNotice(ui("已加载字幕 · {} 条", res.count))
        showToast(ui("已加载外置字幕：{}", res.fileName))
      } else {
        showToast(ui("未能从 {} 解析到有效字幕", res.fileName))
      }
    }).catch(() => {
      showToast(ui("读取外置字幕失败"))
    })
  }, [flashNotice, showToast, subtitle])

  const attemptAutoPlay = useCallback((video: HTMLVideoElement | null) => {
    if (!video || video !== videoRef.current || !video.hasAttribute('src') || userPausedRef.current || video.ended) return
    if (!video.paused) {
      setVidPlaying(true)
      return
    }
    const playPromise = video.play()
    if (playPromise && typeof playPromise.then === 'function') {
      void playPromise
        .then(() => { if (videoRef.current === video) setVidPlaying(!video.paused) })
        .catch(() => { if (videoRef.current === video) setVidPlaying(!video.paused) })
    } else {
      setVidPlaying(!video.paused)
    }
  }, [])

  const episodeQueue = isVideo ? (payload?.episodeQueue ?? []) : []
  const episodeDrawerOpen=drawerRequested&&episodeQueue.length>1
  const embeddedFrame=useEmbeddedFrame(base,immersive?0:episodeDrawerOpen?296:paramsOpen?330:0,
    immersive||isMaximized,vidFullscreen,()=>{if(pureScreen)togglePure();if(isMaximized)toggleMaximize()})
  const toggleSeries=()=>{
    setEpisodeDrawerHoverOnly(false)
    sessionStorage.setItem('ir.series.panel',drawerRequested?'closed':'open')
    setEpisodeDrawerOpen(!drawerRequested)
  }
  const output=useVideoOutput(isVideo,videoRef,lab.mirror,lab.selected,vidRetryNonce,showToast)
  // When a folder is still resolving, hold the first frame briefly instead of
  // showing it full width and immediately squeezing it into a narrower column.
  const pendingList=isVideo&&initial.external&&initial.browseFolder!==false&&drawerRequested&&!payload?.episodeQueue
  useEffect(()=>{
    if(!pendingList)return
    const id=setTimeout(()=>setEpisodeDrawerOpen(false),180)
    return ()=>clearTimeout(id)
  },[pendingList])
  useEffect(()=>{
    if(!speedMenuOpen)return
    const close=(e:PointerEvent)=>{if(!(e.target as Element).closest('.cs-speed-picker'))setSpeedMenuOpen(false)}
    window.addEventListener('pointerdown',close)
    return ()=>window.removeEventListener('pointerdown',close)
  },[speedMenuOpen])
  const episodeIndex = useMemo(()=>isVideo&&asset
    ? initial.external?position:episodeQueue.findIndex(ep=>ep.path.toLowerCase()===asset.path.toLowerCase())
    : -1,[asset,isVideo,episodeQueue,position,initial.external])
  const hasPrevEpisode = episodeIndex > 0
  const hasNextEpisode = episodeIndex >= 0 && episodeIndex < episodeQueue.length - 1
  const upNext=episodeQueue[episodeIndex+1]??(lab.rule.loop&&episodeQueue.length>1?episodeQueue[0]:undefined)
  const continueQueue=!!upNext&&!singleLoop&&!cancelNext&&videoSession.autoPlayNext
  const phase=watchPhase(vidTime,vidDuration,lab.rule)
  const showNext=continueQueue&&vidDuration>0&&(phase==='outro'||vidTime>Math.max(vidDuration-10,vidDuration*.8))

  const flushAndReleaseBeforeSwitch = useCallback(() => {
    const v = videoRef.current
    if (isVideo && asset?.path && v && Number.isFinite(v.duration) && v.duration > 0) {
      videoSession.commitProgress(asset.path, v.currentTime, v.duration, true)
    }
    releaseVideoElementDecoder(v)
  }, [asset?.path, isVideo, videoSession])

  const switchToEpisode = useCallback((target: EpisodeQueueItem | undefined) => {
    if (!target) return
    if (asset && target.path.toLowerCase() === asset.path.toLowerCase()) return
    // An external file may have moved since the directory was read. A
    // successful new payload already flushes the previous decoder in replace().
    if(initial.external)jumpLocal(target.path)
    else if(embedded)embedded.episode(target.path)
    else{
      flushAndReleaseBeforeSwitch()
      void sendViewerAction('openEpisode', { path: target.path })
    }
  }, [asset, flushAndReleaseBeforeSwitch,initial.external,jumpLocal,embedded])

  const closeStandaloneWindow = useCallback(() => {
    flushAndReleaseBeforeSwitch()
    if(embedded)draft.request(embedded.close)
    else void invoke('windowClose')
  }, [flushAndReleaseBeforeSwitch,embedded,draft])

  useEffect(() => {
    if (payload?.theme) document.documentElement.dataset.theme = payload.theme
  }, [payload?.theme])

  useEffect(() => {
    release.current = flushAndReleaseBeforeSwitch
    return () => { release.current = () => {} }
  }, [flushAndReleaseBeforeSwitch, release])

  useEffect(() => {
    if (!initial.asset.hasAi || initial.analysis) return
    let live = true
    void invoke<ComfyWorkflowAnalysis>('getComfyAnalysis', { path: initial.asset.path }).then(analysis => {
      if (live) setPayload(prev => prev && { ...prev, analysis })
    }).catch(() => {})
    return () => { live = false }
  }, [initial])

  // Reset per-asset state on switch
  useEffect(() => {
    if (!asset) return
    setImgScale(1)
    setImgPan({ x: 0, y: 0 })
    setOriginalLoading(false)
    setFailedImagePath(null)
    // Video state is initialized by the session key. A passive reset here can
    // overwrite metadata already delivered by a warm decoder.
    setSpeedMenuOpen(false)
    setSubtitlePopoverOpen(false)
    setSettingsPopoverOpen(false)
    setParamsOpen(false)
    bumpHud()
  }, [asset?.path, bumpHud]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    const image=imageRef.current
    if(!image||image.complete)return
    const id=setTimeout(()=>{if(!image.complete)setOriginalLoading(true)},160)
    const done=()=>{clearTimeout(id);setOriginalLoading(false)}
    image.addEventListener('load',done);image.addEventListener('error',done)
    return ()=>{clearTimeout(id);image.removeEventListener('load',done);image.removeEventListener('error',done)}
  },[effectiveImageSrc])

  const handleToggleParams = useCallback(() => setParamsOpen(prev=>!prev), [])

  function syncMetadata(video: HTMLVideoElement) {
    if (video !== videoRef.current || !video.hasAttribute('src') || video.readyState < 1) return
    const duration = video.duration
    if (!Number.isFinite(duration) || duration <= 0) return
    setVidDuration(duration)
    setVidMetaReady(true)
    if (restoredVideo.current !== video) {
      restoredVideo.current = video
      videoSession.applyMetadataMemory(video, initial.asset.path, duration)
      lab.restore(video)
    }
  }

  // Recover already-ready media and interrupted startup after a hidden window returns.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const resume = () => {
      if (document.hidden || video !== videoRef.current || video.readyState < 1) return
      syncMetadata(video)
      if (!video.played.length) attemptAutoPlay(video)
    }
    resume()
    const retry = window.setTimeout(resume, 600)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(retry)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [vidRetryNonce, rawUrl, attemptAutoPlay])

  const previousRaw=useRef(rawUrl)
  useEffect(()=>{
    if(rawUrl===previousRaw.current)return
    previousRaw.current=rawUrl
    if(!isVideo||lab.source)return
    // A workbench detail response may replace an unavailable provisional URL.
    restoredVideo.current=null
    setVidError(false)
    setVidErrorHint('')
    setVidMetaReady(false)
    setVidRetryNonce(n=>n+1)
  },[rawUrl,isVideo,lab.source])

  // Video volume & rate
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = vidVolume
    v.muted = vidMuted||lab.alternate
  }, [vidVolume, vidMuted,lab.alternate,vidRetryNonce])

  useEffect(() => {
    const v = videoRef.current
    if (v) v.playbackRate = vidRate
  }, [vidRate,vidRetryNonce])

  // Release hardware video decoder on asset switch or window unload
  useEffect(() => {
    const v = videoRef.current
    return () => {
      if (vidLoadGuardRef.current !== undefined) {
        window.clearTimeout(vidLoadGuardRef.current)
        vidLoadGuardRef.current = undefined
      }
      // Development effects can replay on a still-mounted, active element.
      if (v?.hasAttribute('src') && !v.isConnected) {
        releaseVideoElementDecoder(v)
      }
    }
  }, [asset?.path, vidRetryNonce])

  // Prevent standalone player from stalling permanently at 00:00 / 00:00 on unsupported/4K streams
  useEffect(() => {
    if (!isVideo || !rawUrl || vidError || vidMetaReady) return
    if (vidLoadGuardRef.current !== undefined) window.clearTimeout(vidLoadGuardRef.current)
    vidLoadGuardRef.current = window.setTimeout(() => {
      vidLoadGuardRef.current = undefined
      const v = videoRef.current
      if (!v || (v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Number.isFinite(v.duration) && v.duration > 0)) return
      try { v.pause() } catch { /* ignore */ }
      v.removeAttribute('src')
      try { v.load() } catch { /* ignore */ }
      setVidErrorHint(ui("视频加载超时或编码暂不支持内置解码，已安全释放解码器。"))
      setVidError(true)
    }, 12_000)
    return () => {
      if (vidLoadGuardRef.current !== undefined) {
        window.clearTimeout(vidLoadGuardRef.current)
        vidLoadGuardRef.current = undefined
      }
    }
  }, [isVideo, rawUrl, vidError, vidMetaReady, vidRetryNonce])

  const toggleVideoPlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      userPausedRef.current = false
      void v.play()
        .then(() => { if (videoRef.current === v) setVidPlaying(!v.paused) })
        .catch(() => { if (videoRef.current === v) setVidPlaying(!v.paused) })
      flashNotice(ui("播放"))
    } else {
      userPausedRef.current = true
      v.pause()
      setVidPlaying(false)
      flashNotice(ui("暂停"))
    }
  }, [flashNotice])


  const seekVideoBy = useCallback((deltaSec: number) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    const next = clamp(v.currentTime + deltaSec, 0, v.duration)
    v.currentTime = next
    setVidTime(next)
    flashNotice(`${deltaSec > 0 ? '+' : ''}${deltaSec}s · ${formatDuration(next)}`)
  }, [flashNotice])

  const stepVideoFrame = useCallback((dir: -1 | 1) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    userPausedRef.current = true
    v.pause()
    setVidPlaying(false)
    const next = clamp(v.currentTime + dir * (1 / (lab.info?.media.fps||30)), 0, v.duration)
    v.currentTime = next
    setVidTime(next)
    flashNotice(dir > 0 ? ui("步进 +1 帧") : ui("步退 -1 帧"))
  }, [flashNotice,lab.info])

  const captureVideoFrame = useCallback(() => {
    void videoSession.captureInstantScreenshot()
  }, [videoSession])

  const sendSnap = async (action:'pin'|'region'|'frame') => {
    setViewerMenu(null)
    if(!asset)return
    try {
      let png:string|undefined
      if(action==='frame'){
        const video=videoRef.current
        if(!video?.videoWidth || video.readyState<2)throw Error(ui("请等待画面加载完成"))
        const canvas=document.createElement('canvas')
        canvas.width=video.videoWidth;canvas.height=video.videoHeight
        const ctx=canvas.getContext('2d')
        if(!ctx)throw Error(ui("无法读取当前帧"))
        ctx.drawImage(video,0,0)
        png=canvas.toDataURL('image/png').split(',')[1]
      }
      await invoke('snapAction',{action,assetId:asset.id,png})
    }catch(e){showToast(e instanceof Error?e.message:ui("无法打开 IR Snap"))}
  }

  const handleCopyImage = useCallback(async () => {
    if (!asset || !isImage) return
    try {
      if(initial.external||quickEdit.hasChanges){
        const base64=await quickEdit.renderFull()
        await invoke('cutoutCopy',{base64})
      }else await copyAssetImage(asset.id)
      showToast(ui("已复制图片"))
    } catch (err) {
      showToast(err instanceof Error ? err.message : ui("复制图片失败"))
    }
  }, [asset, isImage, initial.external,quickEdit,showToast])

  // Each viewer claims its own shortcuts before the gallery can handle them.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null
      if(shelf||draft.pending||document.querySelector('[data-output-layer]'))return
      if(board){
        if(immersive&&e.key==='Escape'&&!blocked&&!tool){handleModeKey(e);return}
        if(tool&&e.key==='Escape'){panel(undefined);e.preventDefault();return}
        if(!tool&&e.key==='F11')handleModeKey(e)
        return
      }
      if(tool){if(e.key==='Escape'){e.preventDefault();panel(undefined)}return}
      const inTextInput = Boolean(targetEl?.closest?.('textarea, select, [contenteditable]:not([contenteditable="false"]), [data-hotkey-recorder], input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"])'))
      if(isImage&&!inTextInput&&!e.isComposing&&!e.defaultPrevented&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.toLowerCase()==='b'){
        e.preventDefault();look.cycle();bumpHud();return
      }
      if(canQuickEdit&&!inTextInput&&(e.ctrlKey||e.metaKey)&&e.altKey){
        if(e.key.toLowerCase()==='c'){e.preventDefault();void openBoard('size');return}
        if(e.key.toLowerCase()==='i'){e.preventDefault();panel('export');return}
      }
      if (canQuickEdit && !e.defaultPrevented && !e.isComposing && !inTextInput && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleOpenInPrism()
        return
      }
      if(isImage&&!inTextInput&&(e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
        e.preventDefault()
        if(e.shiftKey||e.key.toLowerCase()==='y')quickEdit.redo()
        else quickEdit.undo()
        return
      }
      if (bypassHotkey(e)) return
      // Keep native keyboard activation on the focused panel close button.
      if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof HTMLButtonElement &&
          e.target.matches('.cs-sv-params [data-close-button]')) return
      if (viewerMenu && e.key==='Escape') {e.preventDefault();setViewerMenu(null);return}
      if (handleModeKey(e)) return
      const match = (action: HotkeyAction) => matchesHotkey(hotkeys, action, e)
      const consume = (action: () => void, updateHud = false) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        action()
        if (updateHud) bumpHud()
      }
      if (e.key === 'Escape' || match('dismiss')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (subtitlePopoverOpen) { setSubtitlePopoverOpen(false); return }
        if (settingsPopoverOpen) { setSettingsPopoverOpen(false); return }
        if (speedMenuOpen) { setSpeedMenuOpen(false); return }
        if (viewerMenu) { setViewerMenu(null); return }
        closeStandaloneWindow()
        return
      }
      if (isVideo) {
        if (match('playPause') && !e.repeat) consume(toggleVideoPlay, true)
        else if (match('seekBackward')) consume(() => seekVideoBy(-5), true)
        else if (match('seekForward')) consume(() => seekVideoBy(5), true)
        else if (match('screenshot') && !e.repeat) consume(captureVideoFrame, true)
        else if (match('episodePrevious') && hasPrevEpisode && !e.repeat) consume(() => switchToEpisode(episodeQueue[episodeIndex - 1]), true)
        else if (match('episodeNext') && hasNextEpisode && !e.repeat) consume(() => switchToEpisode(episodeQueue[episodeIndex + 1]), true)
        else if (match('speedReset')) consume(() => videoSession.setPlaybackRate(1), true)
        else if (match('speedDown')) consume(() => videoSession.setPlaybackRate(clamp(Number((vidRate - 0.25).toFixed(2)), 0.25, 4)), true)
        else if (match('speedUp')) consume(() => videoSession.setPlaybackRate(clamp(Number((vidRate + 0.25).toFixed(2)), 0.25, 4)), true)
        else if (match('frameBackward')) consume(() => stepVideoFrame(-1), true)
        else if (match('frameForward')) consume(() => stepVideoFrame(1), true)
        return
      }
      const navigate = (delta: number) => { navigateLocal(delta) }
      if (isImage && match('copyImage') && !window.getSelection()?.toString()) {
        consume(() => { void handleCopyImage() })
      }else if(isAudio){
        const command=match('playPause')?'toggle':match('previousTrack')?'prev':match('nextTrack')?'next':null
        if(command)consume(()=>window.dispatchEvent(new CustomEvent('ir-stage-key',{detail:command})))
      }
      else if (match('imagePrevious')) consume(() => navigate(-1))
      else if (match('imageNext')) consume(() => navigate(1))
      else if (isImage && match('imageCloseSpace')) consume(closeStandaloneWindow)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [hotkeys, isVideo, isAudio, isImage, subtitlePopoverOpen, settingsPopoverOpen, speedMenuOpen,
    toggleVideoPlay, seekVideoBy, stepVideoFrame, bumpHud, captureVideoFrame, videoSession, vidRate,
    board, shelf,hasPrevEpisode, hasNextEpisode, episodeQueue, episodeIndex, switchToEpisode, viewerMenu, closeStandaloneWindow, handleCopyImage, vidFullscreen, handleModeKey, canQuickEdit, handleOpenInPrism, quickEdit,tool,look,draft.pending,navigateLocal])

  const imgScaleRef = useRef(imgScale)
  imgScaleRef.current = imgScale
  const imgPanStateRef = useRef(imgPan)
  imgPanStateRef.current = imgPan

  const imageZoomed = Math.abs(imgScale - 1) > 0.02
  const toggleActualSize = () => {
    const image = imageRef.current
    if (!image?.naturalWidth || !image.offsetWidth) return
    const next = imageZoomed ? 1 : (quickEdit.previewWidth || image.naturalWidth) / image.offsetWidth
    imgScaleRef.current = next
    imgPanStateRef.current = { x: 0, y: 0 }
    setImgScale(next)
    setImgPan({ x: 0, y: 0 })
    flashNotice(imageZoomed ? ui("适应窗口") : ui("1:1 原尺寸"))
  }

  // Native non-passive wheel listener on stage guarantees 100% reliable cursor-anchored zoom in WebView2
  useEffect(() => {
    const stageEl = stageRef.current
    if (!stageEl) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('.cs-ep-drawer, .cs-episode-drawer, .cs-gif-clip-bar, .cs-speed-popover, .cs-vid-popover, .cs-sv-params,.iv-panel,.iv-dock,.vqe-bar,[data-edit-board]')) {
        return
      }
      bumpHud()
      if (isImage) {
        e.preventDefault()
        if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return
        const rect = stageEl.getBoundingClientRect()
        if (!rect || rect.width <= 0 || rect.height <= 0) return
        const dx = e.clientX - (rect.left + rect.width * 0.5)
        const dy = e.clientY - (rect.top + rect.height * 0.5)
        const stepPower = clamp(Math.abs(e.deltaY) / 120, 0.35, 2)
        const factor = e.deltaY < 0 ? Math.pow(1.16, stepPower) : 1 / Math.pow(1.16, stepPower)

        const prevScale = Number.isFinite(imgScaleRef.current) && imgScaleRef.current > 0 ? imgScaleRef.current : 1
        const nextScale = clamp(Number((prevScale * factor).toFixed(3)), 0.1, 8)
        if (!Number.isFinite(nextScale) || Math.abs(nextScale - prevScale) < 0.001) return

        imgScaleRef.current = nextScale
        setImgScale(nextScale)
        if (Math.abs(nextScale - 1) < 0.02) {
          imgPanStateRef.current = { x: 0, y: 0 }
          setImgPan({ x: 0, y: 0 })
        } else {
          const ratio = nextScale / prevScale
          const px = Number.isFinite(imgPanStateRef.current.x) ? imgPanStateRef.current.x : 0
          const py = Number.isFinite(imgPanStateRef.current.y) ? imgPanStateRef.current.y : 0
          const nx = clamp(dx - (dx - px) * ratio, -rect.width * nextScale, rect.width * nextScale)
          const ny = clamp(dy - (dy - py) * ratio, -rect.height * nextScale, rect.height * nextScale)
          const nextPan = {
            x: Number.isFinite(nx) ? nx : 0,
            y: Number.isFinite(ny) ? ny : 0
          }
          imgPanStateRef.current = nextPan
          setImgPan(nextPan)
        }
      } else if (isVideo) {
        e.preventDefault()
        const updated = videoSession.setVolume(clamp(Number((videoSession.volume + (e.deltaY < 0 ? 0.05 : -0.05)).toFixed(2)), 0, 1), true)
        flashNotice(ui("音量 {}%", Math.round(updated.volume * 100)))
      }
    }
    stageEl.addEventListener('wheel', onWheel, { passive: false })
    return () => stageEl.removeEventListener('wheel', onWheel)
  }, [isImage, isVideo, bumpHud, flashNotice, asset?.path, videoSession])

  const handleImagePointerDown = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (e.button !== 0 || imgScale <= 1.01) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    imgPanRef.current = { active: true, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, initX: imgPan.x, initY: imgPan.y }
    setImgPanning(true)
  }

  const handleImagePointerMove = (e: ReactPointerEvent<HTMLImageElement>) => {
    const p = imgPanRef.current
    if (!p.active || e.pointerId !== p.pointerId) return
    setImgPan({ x: p.initX + (e.clientX - p.startX), y: p.initY + (e.clientY - p.startY) })
  }

  const handleImagePointerUp = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (!imgPanRef.current.active) return
    imgPanRef.current.active = false
    setImgPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const handleBlankDoubleClick = (e: ReactMouseEvent<HTMLElement>) => {
    const t = e.target as HTMLElement
    if (t.closest('.ir-stage, img, video, button, input, .cs-sv-topbar, .cs-viewer-bottom-hud, .cs-viewer-nav, .cs-sv-params, .cs-ep-drawer, .cs-gif-clip-bar, .cs-resume-banner, .cs-sv-audio-panel')) return
    e.preventDefault()
    e.stopPropagation()
    toggleFullscreen()
  }

  const floating=!board&&(look.look.layout==='floating'||immersive)
  useImageFit(imageRef,isImage,quickEdit.previewWidth,quickEdit.previewHeight)
  if (!asset) return null
  const showTopbar = !!viewerMenu||!floating||(!immersive&&!look.look.autoHide)||!!tool||draft.pending||quickEdit.open||hudVisible || hudPinnedHover || isAudio || paramsOpen || (isVideo && ((!vidPlaying && !immersive) || videoSession.gifModeOpen || speedMenuOpen || subtitlePopoverOpen || settingsPopoverOpen || episodeDrawerOpen || draggingSeek || Boolean(draggingAbHandle)))
  const vidProgress = vidDuration > 0 ? clamp(vidTime / vidDuration, 0, 1) : 0
  const pinViewer=()=>void viewerToggleTopmost().then(v=>{setTopmost(v);showToast(v?ui('已置顶'):ui('已取消置顶'))})
  const setViewerBackground=()=>{if(embedded)embedded.background();else void sendViewerAction('setBackground',{asset});showToast(ui('已设为软件背景'))}
  function openMenu(x:number,y:number,devices=false){
    setSpeedMenuOpen(false);setSubtitlePopoverOpen(false);setSettingsPopoverOpen(false)
    panel(undefined)
    void output.refresh()
    setViewerMenu({x,y,devices})
  }
  function menuAt(button:HTMLElement,devices=false){
    const rect=button.getBoundingClientRect()
    if(viewerMenu?.devices===devices){setViewerMenu(null);return}
    openMenu(rect.left,rect.top,devices)
  }
  const tools=(tab:number)=>{openTab(tab);panel('playback')}
  const devices:PlayerItem[]=output.devices.map(d=>({
    name:d.name,active:output.selected===d.id,disabled:output.busy,run:()=>void output.select(d)
  }))
  const menu:PlayerItem[]=!isVideo||!viewerMenu?[]:[
    {name:vidPlaying?ui('暂停'):ui('播放'),run:toggleVideoPlay,shortcut:'Space'},
    {name:ui('上一集'),disabled:!hasPrevEpisode,run:()=>switchToEpisode(episodeQueue[episodeIndex-1])},
    {name:ui('下一集'),disabled:!hasNextEpisode,run:()=>switchToEpisode(episodeQueue[episodeIndex+1])},
    {name:ui('播放设置'),items:[
      {name:ui('自动连播'),active:loopMode==='autoNext',run:handleToggleAutoPlayNext},
      {name:ui('单集循环'),active:singleLoop,run:()=>handleSelectLoopMode(singleLoop?'stop':'single')},
      {name:ui('连播'),run:()=>tools(2)},{name:ui('播放历史'),run:()=>tools(4)},
      {name:ui('倍速与音量'),run:()=>setSettingsPopoverOpen(true)}
    ]},
    {name:ui('音频输出设备'),items:devices},
    {name:ui('音轨与字幕'),items:[
      {name:ui('音轨与兼容播放'),run:()=>tools(0)},{name:ui('字幕'),run:()=>tools(1)},
      {name:ui('字幕设置'),run:()=>setSubtitlePopoverOpen(true)},
      {name:vidMuted?ui('取消静音'):ui('静音'),run:videoSession.toggleMute}
    ]},
    {name:ui('播放工具'),items:[
      {name:ui('原画截图'),run:captureVideoFrame,shortcut:'S'},
      {name:ui('贴出当前帧'),run:()=>void sendSnap('frame')},
      {name:ui('导出 GIF'),run:videoSession.toggleGifMode,active:videoSession.gifModeOpen},
      {name:ui('片段'),run:()=>tools(3)},{name:'IR Cut',run:sendCut}
    ]},
    {name:ui('窗口'),items:[
      embedded?{name:ui('独立窗口'),run:embedded.detach}:{name:ui('窗口置顶'),run:pinViewer,active:topmost},
      {name:ui('选集'),active:episodeDrawerOpen,run:toggleSeries,disabled:episodeQueue.length<2},
      {name:ui('窗口全屏'),run:togglePure,active:pureScreen},
      {name:ui('真全屏'),run:toggleFullscreen,active:vidFullscreen,shortcut:'F11'},
      {name:ui('查看器外观'),run:()=>panel('look')}
    ]},
    {name:ui('文件与操作'),run:()=>panel('info')}
  ]
  const allowStageNativeDrag = isAudio || (pureScreen && !vidFullscreen && !(isImage && imgScale > 1.01))

  return (
    <div
      className={`cs-sv-root is-docked-standalone ${isVideo ? 'is-video-mode' : ''} ${isImage ? 'is-image-mode' : ''} ${immersive ? 'is-immersive' : ''} ${pureScreen ? 'is-pure-screen' : ''}`}
      style={{...look.style,...embeddedFrame?.style,'--sub-font':fontStack(lab.style.font),'--sub-weight':lab.style.weight,'--sub-size':lab.style.fontSize+'px','--sub-outline':lab.style.outline+'px',
        '--sub-lift':lab.style.lift+'%','--sub-color':lab.style.color,'--sub-bg':'rgba(8,10,18,'+lab.style.box/100+')'} as React.CSSProperties}
      data-viewer-frame={!!embedded}
      data-viewer-portrait={embeddedFrame?.portrait}
      data-embedded={!!embedded}
      data-iv-layout={floating?'floating':'fixed'}
      data-iv-tone={look.dark?'dark':'light'}
      data-iv-skin={look.look.skin}
      data-iv-visible={showTopbar}
      data-iv-kind={asset.kind}
      data-photo-mode={!isImage?undefined:board?'board':'preview'}
      onPointerDownCapture={isImage?quickEdit.beginGesture:undefined}
      data-viewer-pure-mode={pureScreen ? 'true' : 'false'}
      data-viewer-fullscreen={vidFullscreen ? 'true' : 'false'}
      data-viewer-maximized={isMaximized||(embedded&&immersive)?'true':'false'}
      data-viewer-can-resize={canResize ? 'true' : 'false'}
      onMouseMove={bumpHud}
      onMouseLeave={() => {
        if (!floating) return
        if (idleTimerRef.current) {
          window.clearTimeout(idleTimerRef.current)
          idleTimerRef.current = null
        }
        setHudPinnedHover(false)
        setHudVisible(false)
      }}
    >
      <ViewerCaption name={asset.name} frameDrag={embeddedFrame?.drag} detach={embedded?()=>draft.request(embedded.detach):undefined} kind={asset.kind}
        photo={isImage?{asset,pixels,fault:draft.fault}:undefined}
        {...{canResize,showTopbar,immersive,pureScreen,isMaximized,vidFullscreen,originalLoading,
          toggleMaximize,toggleFullscreen,togglePure,closeStandaloneWindow,sendCut}}
        hover={v=>{setHudPinnedHover(v);if(!v)bumpHud()}} togglePanel={key=>{openTab(0);panel(v=>v===key?undefined:key)}}/>

      {/* PotPlayer-style strict middle partition: Left Pure Media + Docked Bottom Bar | Right External Panel */}
      <div className="cs-sv-body" inert={!!board}>
        <div className={`cs-sv-main-col ${immersive ? 'is-fullscreen-col' : ''}`}>
          {pureScreen && !vidFullscreen && (
            <div
              className="cs-sv-pure-drag-strip"
              data-viewer-pure-drag="true"
              aria-hidden="true"
              onPointerDown={nativeDrag.down}
              onPointerMove={nativeDrag.move}
              onPointerUp={nativeDrag.clear}
              onPointerCancel={nativeDrag.clear}
            />
          )}
          <div
            ref={stageRef}
            className={`cs-sv-stage is-docked-viewport ${isVideo ? 'is-video-stage' : ''} ${showTopbar ? 'hud-visible' : 'hud-hidden'}`}
            data-viewer-media-viewport="true"
            onDoubleClick={handleBlankDoubleClick}
            onPointerDown={allowStageNativeDrag ? nativeDrag.down : undefined}
            onPointerMove={allowStageNativeDrag ? nativeDrag.move : undefined}
            onPointerUp={allowStageNativeDrag ? nativeDrag.clear : undefined}
            onPointerCancel={allowStageNativeDrag ? nativeDrag.clear : undefined}
            onContextMenu={e => {
              if(isVideo){e.preventDefault();openMenu(e.clientX,e.clientY);return}
              if (!isImage) return
              e.preventDefault()
              setViewerMenu({
                x: Math.min(e.clientX, window.innerWidth - 210),
                y: Math.min(e.clientY, window.innerHeight - 230)
              })
            }}
          >
            {isVideo && immersive && <div className={`cs-video-hud-scrim ${showTopbar ? 'visible' : ''}`} aria-hidden="true" />}
          {!isAudio && (
            <button
              type="button"
              className={`cs-viewer-nav prev ${showTopbar ? 'visible' : ''}`}
              disabled={isVideo ? (!hasPrevEpisode && !payload?.hasPrev) : !payload?.hasPrev}
              onClick={() => {
                if (isVideo && hasPrevEpisode) {
                  switchToEpisode(episodeQueue[episodeIndex - 1])
                } else {
                  flushAndReleaseBeforeSwitch()
                  navigateLocal(-1)
                }
              }}
              data-tip={isVideo && hasPrevEpisode ? ui("上一集 · [") : ui("上一项 · ←")}
            >
              <ChevronLeft size={20} />
            </button>
          )}

          {hudNotice && <div className="cs-viewer-hud-toast">{hudNotice}</div>}

          {isVideo && videoSession.shutterFlash && <div className="cs-video-shutter-flash" aria-hidden="true" />}

          {isVideo && videoSession.resumePrompt && videoSession.resumePrompt.path === asset.path && (
            <div className="cs-resume-banner" role="status" onClick={e => e.stopPropagation()}>
              <span className="cs-num">{ui("已从")} {formatDuration(videoSession.resumePrompt.positionSec)} {ui("继续播放")}</span>
              <button type="button" className="cs-resume-restart-btn" onClick={videoSession.restartFromBeginning}>
                <RotateCcw size={12} />{ui("重新开始")}
              </button>
            </div>
          )}

          {isVideo && videoSession.shotToast && (
            <div className="cs-shot-toast" role="status" onClick={e => e.stopPropagation()}>
              {videoSession.shotToast.previewDataUrl && (
                <img className="cs-shot-toast-thumb" src={videoSession.shotToast.previewDataUrl} alt={ui("截图缩略图")} />
              )}
              <div className="cs-shot-toast-text">
                <strong>{videoSession.shotToast.message}</strong>
                {videoSession.shotToast.fileName && <span className="cs-num">{videoSession.shotToast.fileName}</span>}
              </div>
            </div>
          )}

          {isVideo && rawUrl ? (
            vidError ? (
              <div className="cs-viewer-fallback">
                <p>{vidErrorHint || ui("当前视频编码暂不被内置播放器直接解码，可一键交由系统默认播放器播放。")}</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="cs-ghost-btn"
                    onClick={() => {
                      setVidError(false)
                      setVidErrorHint('')
                      setVidMetaReady(false)
                      setVidRetryNonce(n => n + 1)
                    }}
                  >
                    {ui("重新尝试")}
                  </button>
                  <button className="cs-primary-btn" data-compatible-retry disabled={!!lab.job} onClick={()=>void lab.perform('compatible',()=>lab.convert(false))}>
                    {lab.job?ui('正在处理…'):ui('兼容播放')}</button>
                  <button className="cs-primary-btn" onClick={() => void invoke('viewerFileAction',{action:'openWith',path:asset.path}).catch(e=>showToast(String(e)))}>
                    <ExternalLink size={14} />{ui("用其他软件打开")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <video
                  crossOrigin="anonymous"
                  ref={videoRef}
                  key={`${asset.path}:${vidRetryNonce}`}
                  className="cs-sv-video"
                  style={{visibility:pendingList?'hidden':'visible'}}
                  src={lab.source?.url??rawUrl}
                  data-audio-stream={lab.selected}
                  data-playback-source={lab.source?lab.source.styled?'ass':'compatible':'native'}
                  autoPlay={!userPausedRef.current}
                  playsInline
                  preload="metadata"
                  onClick={e => { e.stopPropagation(); if (e.detail <= 1) toggleVideoPlay() }}
                  draggable={false}
                  onDoubleClick={e => { e.stopPropagation(); toggleFullscreen() }}
                  onDurationChange={e => syncMetadata(e.currentTarget)}
                  onLoadedMetadata={e => {
                    syncMetadata(e.currentTarget)
                    attemptAutoPlay(e.currentTarget)
                  }}
                  onCanPlay={e => {
                    syncMetadata(e.currentTarget)
                    attemptAutoPlay(e.currentTarget)
                  }}
                  onTimeUpdate={e => {
                    videoSession.handleTimeTickLoopPreview(e.currentTarget)
                    if(!videoSession.gifModeOpen&&!draggingSeek)lab.processTime(e.currentTarget,()=>{markWatched(asset.path);switchToEpisode(upNext);videoSession.clearProgressFor(asset.path,true)},continueQueue)
                    if (!draggingSeek) setVidTime(e.currentTarget.currentTime)
                    if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                      videoSession.commitProgress(asset.path, e.currentTarget.currentTime, e.currentTarget.duration, false)
                    }
                  }}
                  onPlay={e => {
                    if(!e.currentTarget.paused)userPausedRef.current=false
                    setVidPlaying(!e.currentTarget.paused)
                  }}
                  onPlaying={e => {
                    syncMetadata(e.currentTarget)
                    setVidPlaying(!e.currentTarget.paused)
                  }}
                  onPause={e => {
                    const media=e.currentTarget
                    // Frame capture, editing and media controls can all pause the player.
                    // A subsequent seek or track switch raises canplay again.
                    if(media===videoRef.current&&media.paused&&!media.ended&&media.hasAttribute('src')&&media.played.length)
                      userPausedRef.current=true
                    setVidPlaying(false)
                    if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                      videoSession.commitProgress(asset.path, e.currentTarget.currentTime, e.currentTarget.duration, true)
                    }
                  }}
                  onEnded={e => {
                    if (singleLoop) {
                      e.currentTarget.currentTime = 0
                      setVidTime(0)
                      void e.currentTarget.play()
                        .then(() => { if (videoRef.current === e.currentTarget) setVidPlaying(!e.currentTarget.paused) })
                        .catch(() => { if (videoRef.current === e.currentTarget) setVidPlaying(!e.currentTarget.paused) })
                      return
                    }
                    setVidPlaying(false)
                    markWatched(asset.path)
                    videoSession.clearProgressFor(asset.path, true)
                    if(continueQueue)switchToEpisode(upNext)
                  }}
                  onStalled={() => {
                    const v = videoRef.current
                    if (!v || v.paused || v.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return
                    if (vidLoadGuardRef.current !== undefined) window.clearTimeout(vidLoadGuardRef.current)
                    vidLoadGuardRef.current = window.setTimeout(() => {
                      vidLoadGuardRef.current = undefined
                      const cur = videoRef.current
                      if (!cur || cur.paused || cur.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return
                      try { cur.pause() } catch { /* ignore */ }
                      cur.removeAttribute('src')
                      try { cur.load() } catch { /* ignore */ }
                      setVidErrorHint(ui("视频缓冲停滞，已安全释放解码器，可尝试重播或用其他软件打开。"))
                      setVidError(true)
                    }, 8500)
                  }}
                  onError={() => {
                    const v = videoRef.current
                    if (v) {
                      try { v.pause() } catch { /* ignore */ }
                      v.removeAttribute('src')
                      try { v.load() } catch { /* ignore */ }
                    }
                    setVidError(true)
                  }}
                />

                <VideoSubtitleOverlay
                  cues={subtitle.cues}
                  currentTimeSec={vidTime}
                  enabled={subtitle.enabled&&!lab.source?.styled}
                  size={subtitle.size}
                  offsetSec={subtitle.offsetSec}
                  hudVisible={immersive && showTopbar}
                />
                {lab.second&&<div className="iv-second"><VideoSubtitleOverlay cues={lab.second.cues} currentTimeSec={vidTime} enabled size="sm" offsetSec={subtitle.offsetSec} hudVisible={false}/></div>}
                {phase==='intro'&&!lab.rule.skip&&<div className="iv-next"><button onClick={()=>{if(videoRef.current)videoRef.current.currentTime=lab.rule.intro}}>{ui('跳过片头')} ›</button></div>}
                {showNext&&upNext&&<div className="iv-next" data-next-prompt>
                  <button onClick={()=>switchToEpisode(upNext)}>{ui('下一集')} · {upNext.displayTitle}　{Math.ceil(vidDuration-vidTime)}s</button>
                  <button title={ui('本集播完停止')} onClick={()=>stopNext(true)}><X size={14}/></button>
                </div>}
              </>
            )
          ) : isAudio ? (
            <AudioStage initial={initial} items={siblings} url={rawUrl??''} theme={look.dark?'dark':'light'} audio={audioElRef}
              navigate={navigateLocal} jump={jumpLocal} notify={showToast}/>
          ) : (
            <div key={asset.path} className="cs-sv-image-frame">
            {failedImagePath === asset.path ? (
              <span className="cs-viewer-notice" role="status">{ui("无法显示此图片")}</span>
            ) : (
              <div className="vqe-img-wrap">
                <canvas ref={quickEdit.previewCanvas} className="iv-edit-canvas" aria-hidden="true"
                  hidden={!quickEdit.previewWidth} style={{transform: `translate3d(${(Number.isFinite(imgPan.x) ? imgPan.x : 0).toFixed(1)}px, ${(Number.isFinite(imgPan.y) ? imgPan.y : 0).toFixed(1)}px, 0) scale(${Number.isFinite(imgScale) ? imgScale : 1})`}}/>
                <img
                  ref={imageRef}
                  className={`cs-sv-img ${imgScale > 1.02 ? 'can-pan' : ''} ${imgPanning ? 'panning' : ''}`}
                  src={effectiveImageSrc}
                  onLoad={e=>measure(e.currentTarget.naturalWidth+' × '+e.currentTarget.naturalHeight)}
                  onError={e => {
                    if (imagePlaceholderUrl && e.currentTarget.getAttribute('src') !== imagePlaceholderUrl) {
                      e.currentTarget.src = imagePlaceholderUrl
                    } else {
                      setFailedImagePath(asset.path)
                    }
                  }}
                  alt={asset.name}
                  decoding="async"
                  draggable={false}
                  style={{
                    transform: `translate3d(${(Number.isFinite(imgPan.x) ? imgPan.x : 0).toFixed(1)}px, ${(Number.isFinite(imgPan.y) ? imgPan.y : 0).toFixed(1)}px, 0) scale(${Number.isFinite(imgScale) ? imgScale : 1})`,opacity:quickEdit.previewWidth?0:1
                  }}
                  onPointerDown={handleImagePointerDown}
                  onPointerMove={handleImagePointerMove}
                  onPointerUp={handleImagePointerUp}
                  onPointerCancel={handleImagePointerUp}
                  onDoubleClick={e => {
                    e.stopPropagation()
                    toggleFullscreen()
                  }}
                />
              </div>
            )}
            </div>
          )}

          {!isAudio && (
            <button
              type="button"
              className={`cs-viewer-nav next ${showTopbar ? 'visible' : ''}`}
              disabled={isVideo ? (!hasNextEpisode && !payload?.hasNext) : !payload?.hasNext}
              onClick={() => {
                if (isVideo && hasNextEpisode) {
                  switchToEpisode(episodeQueue[episodeIndex + 1])
                } else {
                  flushAndReleaseBeforeSwitch()
                  navigateLocal(1)
                }
              }}
              data-tip={isVideo && hasNextEpisode ? ui("下一集 · ]") : ui("下一项 · →")}
            >
              <ChevronRight size={20} />
            </button>
          )}

            {isVideo && immersive && episodeQueue.length > 0 && (
              <VideoEpisodeDrawer
                open={episodeDrawerOpen}
                docked={false}
                episodes={episodeQueue}
                currentPath={asset.path}
                progressByKey={videoSession.progressByKey}
                onSelectEpisode={ep => switchToEpisode(ep)}
                onClose={() => {
                  setEpisodeDrawerOpen(false);sessionStorage.setItem('ir.series.panel','closed')
                  setEpisodeDrawerHoverOnly(false)
                }}
                onEdgeHoverOpen={() => {
                  setEpisodeDrawerHoverOnly(true)
                  setEpisodeDrawerOpen(true)
                }}
                onDrawerMouseLeave={() => {
                  if (episodeDrawerHoverOnly) {
                    setEpisodeDrawerOpen(false);sessionStorage.setItem('ir.series.panel','closed')
                    setEpisodeDrawerHoverOnly(false)
                  }
                }}
              />
            )}
          </div>

          {/* Dedicated Docked Bottom Video Control Bar (strictly BELOW pure media viewport; floats in pure/fullscreen) */}
          {isVideo && rawUrl && !vidError && (
            <footer
              className={`cs-viewer-bottom-hud cs-video-dock-bar ${immersive ? 'is-fullscreen-hud' : ''} ${!immersive || showTopbar ? 'visible' : ''}`}
              data-video-control-capsule="true"
              data-video-dock-bar="true"
              onMouseEnter={() => setHudPinnedHover(true)}
              onMouseLeave={() => { setHudPinnedHover(false); bumpHud() }}
            >
              <VideoGifClipBar
                open={videoSession.gifModeOpen}
                durationSec={vidDuration}
                currentTimeSec={vidTime}
                pointA={videoSession.pointA}
                pointB={videoSession.pointB}
                loopPreview={videoSession.loopPreview}
                exporting={videoSession.gifExporting}
                outputDir={videoSession.gifExportDir}
                onSetPointA={videoSession.updatePointA}
                onSetPointB={videoSession.updatePointB}
                onNudgeA={videoSession.nudgePointA}
                onNudgeB={videoSession.nudgePointB}
                onToggleLoopPreview={videoSession.toggleLoopPreview}
                onJumpTo={sec => {
                  if (videoRef.current && vidDuration > 0) {
                    videoRef.current.currentTime = clamp(sec, 0, vidDuration)
                    setVidTime(clamp(sec, 0, vidDuration))
                  }
                }}
                onPickOutputDir={() => void videoSession.handlePickGifDir()}
                onExport={() => void videoSession.handleExportGif()}
                onCancelExport={videoSession.handleCancelGifExport}
                onClose={() => videoSession.setGifModeOpen(false)}
              />
              <div
                ref={seekBarRef}
                className={`cs-pot-seek-wrap ${draggingSeek ? 'is-dragging' : ''}`}
                onPointerDown={e => {
                  e.preventDefault()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  const rect = seekBarRef.current?.getBoundingClientRect()
                  const r = rect && rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : 0
                  const target = e.target as HTMLElement
                  const abRole = target.dataset.abHandle as 'a' | 'b' | undefined
                  if (abRole && videoSession.gifModeOpen && vidDuration > 0) {
                    setDraggingAbHandle(abRole)
                    if (abRole === 'a') videoSession.updatePointA(r * vidDuration)
                    else videoSession.updatePointB(r * vidDuration)
                    return
                  }
                  setDraggingSeek(true)
                  if (rect && rect.width > 0 && videoRef.current && vidDuration > 0) {
                    setHoverSeekRatio(r)
                    videoRef.current.currentTime = r * vidDuration
                    setVidTime(r * vidDuration)
                  }
                }}
                onPointerMove={e => {
                  const rect = seekBarRef.current?.getBoundingClientRect()
                  if (!rect || rect.width <= 0) return
                  const r = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                  setHoverSeekRatio(r)
                  if (draggingAbHandle && vidDuration > 0) {
                    if (draggingAbHandle === 'a') videoSession.updatePointA(r * vidDuration)
                    else videoSession.updatePointB(r * vidDuration)
                    return
                  }
                  if (draggingSeek && videoRef.current && vidDuration > 0) {
                    videoRef.current.currentTime = r * vidDuration
                    setVidTime(r * vidDuration)
                  }
                }}
                onPointerUp={e => {
                  if (draggingAbHandle) {
                    setDraggingAbHandle(null)
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                  }
                  if (draggingSeek) {
                    setDraggingSeek(false)
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                    if (videoRef.current && vidDuration > 0) {
                      videoSession.commitProgress(asset.path, videoRef.current.currentTime, vidDuration, true)
                    }
                  }
                }}
                onPointerLeave={() => { if (!draggingSeek && !draggingAbHandle) setHoverSeekRatio(null) }}
              >
                {rawUrl && vidMetaReady && vidDuration > 0 && !vidError ? (
                  <VideoSeekPreview key={rawUrl} src={rawUrl} ratio={hoverSeekRatio} duration={vidDuration} ready={vidMetaReady} />
                ) : hoverSeekRatio !== null && vidDuration > 0 ? (
                  <span className="cs-seek-bubble" style={{ left: `${clamp(hoverSeekRatio * 100, 6, 94).toFixed(1)}%` }}>
                    {formatDuration(hoverSeekRatio * vidDuration)}
                  </span>
                ) : null}
                <div className="cs-pot-seek-rail">
                  {videoSession.gifModeOpen && vidDuration > 0 && (
                    <>
                      <div
                        className="cs-pot-ab-range"
                        style={{
                          left: `${clamp((videoSession.pointA / vidDuration) * 100, 0, 100).toFixed(2)}%`,
                          width: `${clamp(((videoSession.pointB - videoSession.pointA) / vidDuration) * 100, 0, 100).toFixed(2)}%`
                        }}
                      />
                      <span
                        className="cs-pot-ab-handle is-a"
                        data-ab-handle="a"
                        style={{ left: `${clamp((videoSession.pointA / vidDuration) * 100, 0, 100).toFixed(2)}%` }}
                        title={ui("起点 A {}", formatDuration(videoSession.pointA))}
                      >A</span>
                      <span
                        className="cs-pot-ab-handle is-b"
                        data-ab-handle="b"
                        style={{ left: `${clamp((videoSession.pointB / vidDuration) * 100, 0, 100).toFixed(2)}%` }}
                        title={ui("终点 B {}", formatDuration(videoSession.pointB))}
                      >B</span>
                    </>
                  )}
                  <div className="cs-pot-seek-fill" style={{ width: `${(vidProgress * 100).toFixed(2)}%` }} />
                  <span className="cs-pot-seek-thumb" style={{ left: `${(vidProgress * 100).toFixed(2)}%` }} />
                </div>
              </div>
              <div className="cs-pot-bar-row">
                <div className="cs-pot-group iv-clock">
                  <span className="cs-pot-time cs-num">{formatDuration(vidTime)} <em>/ {formatDuration(vidDuration)}</em></span>
                  <div className="cs-vid-vol-cluster">
                    <button type="button" className="cs-sv-btn icon-only" data-tip={vidMuted ? ui("取消静音") : ui("静音")} onContextMenu={e=>{e.preventDefault();openMenu(e.clientX,e.clientY,true)}} onClick={videoSession.toggleMute}>
                      {vidMuted || vidVolume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                    </button>
                    <input
                      type="range"
                      className="cs-mini-volume"
                      min={0}
                      max={1}
                      step={0.02}
                      value={vidMuted ? 0 : vidVolume}
                      onChange={e => { videoSession.setVolume(Number(e.target.value), true) }}
                      aria-label={ui("音量")}
                    />
                    <button className="cs-sv-btn iv-speaker" aria-label={ui('音频输出设备')} data-output-select
                      data-tip={output.name} aria-pressed={!!output.selected} onClick={e=>menuAt(e.currentTarget,true)}><ChevronDown size={13}/></button>
                  </div>
                </div>
                <div className="cs-pot-group iv-transport">
                    <button
                      type="button"
                      className="cs-sv-btn icon-only"
                      aria-label={ui("上一集")}
                      data-tip={ui("上一集 · [")}
                      disabled={!hasPrevEpisode}
                      onClick={() => switchToEpisode(episodeQueue[episodeIndex - 1])}
                    >
                      <SkipBack size={18} strokeWidth={1.5} />
                    </button>
                  <button type="button" className="cs-vid-play-pill" aria-label={vidPlaying ? ui("暂停") : ui("播放")} data-tip={vidPlaying ? ui("暂停 · Space") : ui("播放 · Space")} onClick={toggleVideoPlay}>
                    {vidPlaying ? <Pause size={19} strokeWidth={1.5} /> : <Play size={19} strokeWidth={1.5} style={{ marginLeft: 1.5 }} />}
                  </button>
                    <button
                      type="button"
                      className="cs-sv-btn icon-only"
                      aria-label={ui("下一集")}
                      data-tip={ui("下一集 · ]")}
                      disabled={!hasNextEpisode}
                      onClick={() => switchToEpisode(episodeQueue[episodeIndex + 1])}
                    >
                      <SkipForward size={18} strokeWidth={1.5} />
                    </button>
                </div>
                <div className="cs-pot-group cs-pot-group-right">
                  <div className="cs-speed-picker">
                    <button
                      type="button"
                      className={`cs-sv-btn cs-num ${speedMenuOpen ? 'active' : ''}`}
                      aria-label={ui("倍速选择")}
                      aria-expanded={speedMenuOpen}
                      data-tip={ui("倍速 · Z/X/C")}
                      onClick={() => {setSettingsPopoverOpen(false);setSubtitlePopoverOpen(false);setSpeedMenuOpen(v=>!v)}}
                    >
                      {vidRate}x
                    </button>
                    {speedMenuOpen && (
                      <div className="cs-speed-popover" role="menu" aria-label={ui("播放倍速选项")}>
                        {VIDEO_SPEED_OPTIONS.map(rate => (
                          <button
                            key={rate}
                            type="button"
                            role="menuitemradio"
                            aria-checked={vidRate === rate}
                            className={`cs-speed-option cs-num ${vidRate === rate ? 'active' : ''}`}
                            onClick={() => {
                              videoSession.setPlaybackRate(rate)
                              setSpeedMenuOpen(false)
                            }}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    ref={subtitleBtnRef}
                    type="button"
                    className={`cs-sv-btn ${subtitlePopoverOpen || (subtitle.hasSubtitle && subtitle.enabled) ? 'active' : ''}`}
                    data-video-subtitle-btn="true"
                    aria-label={ui("字幕设置")}
                    aria-expanded={subtitlePopoverOpen}
                    data-tip={subtitle.hasSubtitle ? ui("外置字幕：{}", subtitle.fileName) : ui("加载外置字幕 (.srt/.vtt/.ass)")}
                    onClick={() => {
                      setSpeedMenuOpen(false)
                      setSettingsPopoverOpen(false)
                      setSubtitlePopoverOpen(v => !v)
                    }}
                  >
                    <Subtitles size={16} />

                  </button>
                  {episodeQueue.length > (initial.external?1:0) && (
                    <button
                      type="button"
                      className={`cs-sv-btn ${episodeDrawerOpen ? 'active' : ''}`}
                      aria-label={ui("选集")}
                      aria-expanded={episodeDrawerOpen}
                      data-tip={ui("剧集列表 ({}/{})", episodeIndex >= 0 ? episodeIndex + 1 : 1, episodeQueue.length)}
                      onClick={toggleSeries}
                    >
                      <ListVideo size={16}/><span className="cs-sv-btn-label">{ui('选集')}</span>
                    </button>
                  )}
                  <button ref={settingsBtnRef} type="button" className="cs-sv-btn icon-only" data-video-more
                    data-tip={ui('更多')} aria-label={ui('更多')} onClick={e=>menuAt(e.currentTarget)}><MoreHorizontal size={17}/></button>
                  <ViewerModeButtons
                    className="cs-sv-btn icon-only"
                    showMaximize={false}
                    pureScreen={pureScreen}
                    fullscreen={vidFullscreen}
                    togglePure={togglePure}
                    toggle={toggleFullscreen}
                  />
                </div>
              </div>
            </footer>
          )}

          {isVideo && rawUrl && !vidError && (
            <>
              <VideoSubtitlePopover
                open={subtitlePopoverOpen}
                anchorEl={subtitleBtnRef.current}
                fileName={subtitle.fileName}
                cueCount={subtitle.cues.length}
                enabled={subtitle.enabled}
                size={subtitle.size}
                offsetSec={subtitle.offsetSec}
                onPickFile={handlePickSubtitleFile}
                onToggleEnabled={subtitle.toggleEnabled}
                onChangeSize={subtitle.setSize}
                onNudgeOffset={subtitle.nudgeOffset}
                onResetOffset={subtitle.resetOffset}
                onClear={() => {
                  subtitle.clear()
                  flashNotice(ui("已清除外置字幕"))
                }}
                onClose={() => setSubtitlePopoverOpen(false)}
              />
              <VideoSettingsPopover
                open={settingsPopoverOpen}
                anchorEl={settingsBtnRef.current}
                playbackRate={vidRate}
                loopMode={loopMode}
                volume={vidVolume}
                muted={vidMuted}
                onSelectRate={rate => videoSession.setPlaybackRate(rate)}
                onSelectLoopMode={handleSelectLoopMode}
                onToggleMute={videoSession.toggleMute}
                onChangeVolume={vol => videoSession.setVolume(vol, true)}
                onClose={() => setSettingsPopoverOpen(false)}
              />
            </>
          )}
        </div>

        {/* Right External Docked Video Episode List (strictly outside media viewport) */}
        {isVideo && !immersive && episodeQueue.length > 0 && (
          <VideoEpisodeDrawer
            open={episodeDrawerOpen}
            docked
            episodes={episodeQueue}
            currentPath={asset.path}
            progressByKey={videoSession.progressByKey}
            onSelectEpisode={ep => switchToEpisode(ep)}
            onClose={() => {
              setEpisodeDrawerOpen(false);sessionStorage.setItem('ir.series.panel','closed')
              setEpisodeDrawerHoverOnly(false)
            }}
          />
        )}

        {/* Translucent Generation Params Drawer (below full-width topbar, NEVER squeezes topbar buttons) */}
        {isImage && paramsOpen && (
          <aside className="cs-sv-params">
            <div className="cs-inspector-head">
              <span className="cs-inspector-head-title">
                <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                {ui("生成参数")}
              </span>
              <CloseButton label={ui("关闭生成参数面板")} onClick={() => setParamsOpen(false)} />
            </div>
            <div className="cs-inspector-scroll">
              <ComfyParamsPanel
                detail={asset}
                analysis={payload?.analysis}
                onCopy={(val, label) => void invoke('copyText', { text: val }).then(() => showToast(ui("已复制 {}", label)))}
                onFilterLora={lora => embedded?draft.request(()=>embedded.filter(lora)):void sendViewerAction('filterLora', { lora })}
              />
            </div>
          </aside>
        )}
      </div>

      {viewerMenu&&isVideo&&<PlayerMenu key={String(viewerMenu.devices)+viewerMenu.x+':'+viewerMenu.y}
        point={viewerMenu} items={viewerMenu.devices?devices:menu} close={()=>setViewerMenu(null)}/>}
      {viewerMenu && isImage && (
        <div
          className="cs-context-menu cs-menu-origin-pop"
          style={{ left: viewerMenu.x, top: Math.min(viewerMenu.y,Math.max(0,window.innerHeight-322)), maxHeight:'95vh', overflowY:'auto', transformOrigin: 'top left', zIndex: 120 }}
          onClick={e => e.stopPropagation()}
        >
          <button className="cs-menu-item" onClick={()=>void sendSnap('pin')}><Pin size={14}/>{ui("贴到桌面")}</button>
          <button className="cs-menu-item" onClick={()=>void sendSnap('region')}><Camera size={14}/>{ui("局部截图")}</button>
          <button
            className="cs-menu-item"
            onClick={() => {
              setViewerMenu(null)
              void handleCopyImage()
            }}
          >
            <Copy size={14} />
            <span style={{ flex: 1 }}>{ui("复制图片")}</span>
            <span className="cs-menu-kbd">Ctrl+C</span>
          </button>
          <button
            className="cs-menu-item"
            onClick={() => {
              setViewerMenu(null)
              toggleActualSize()
            }}
          >
            {imageZoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
            {imageZoomed ? ui("适应窗口") : ui("1:1 原尺寸")}
          </button>
          <span className="cs-menu-divider" />
          <button
            className="cs-menu-item"
            onClick={() => {
              setViewerMenu(null)
              void invoke('viewerFileAction',{action:'openWith',path:asset.path}).catch(e=>showToast(String(e)))
            }}
          >
            <ExternalLink size={14} />{ui("用其他软件打开...")}
          </button>
          <button
            className="cs-menu-item"
            onClick={() => {
              setViewerMenu(null)
              void invoke('viewerFileAction',{action:'reveal',path:asset.path}).catch(e=>showToast(String(e)))
            }}
          >
            <FolderOpen size={14} />{ui("打开位置")}
          </button>
          {!initial.external&&<button
            className="cs-menu-item"
            onClick={() => {
              setViewerMenu(null)
              setViewerBackground()
            }}
          >
            <ImageIcon size={14} />{ui("设为软件背景")}
          </button>}
        </div>
      )}

      {isImage&&!immersive&&!board&&<ImageDock fileInfo={look.look.fileInfo} asset={asset}
        busy={!!tool||quickEdit.open} navigate={navigateLocal} prev={!!payload?.hasPrev} next={!!payload?.hasNext} actual={toggleActualSize}
        items={siblings} index={position} jump={jumpLocal} image={imageRef}
        scale={imgScale} pixelWidth={quickEdit.previewWidth} pixelHeight={quickEdit.previewHeight} visible={showTopbar} disabled={draft.dirty||!!board}
        turn={canQuickEdit&&!draft.loading?quickEdit.rotateCw:undefined}
        hover={v=>{setHudPinnedHover(v);if(!v)bumpHud()}}
        fit={()=>{setImgScale(1);setImgPan({x:0,y:0})}}
        zoom={by=>setImgScale(v=>clamp(v*by,.1,8))}>
          <PictureActions canQuickEdit={canQuickEdit} editing={quickEdit.open}
            openBoard={()=>void openBoard()} toggleEdit={()=>void openBoard('color')}
            handleOpenInPrism={handleOpenInPrism} sendCut={sendCut} save={()=>panel('export')}>
            <button type="button" className="cs-sv-btn iv-hide-compact" data-tip={ui('复制图片 · Ctrl+C')} onClick={()=>void handleCopyImage()}><Copy size={15}/></button>
          </PictureActions>
      </ImageDock>}
      {tool==='playback'&&isVideo&&<PlaybackPanel key={playTab} initial={playTab} output={output} lab={lab} session={videoSession} subtitle={subtitle} video={videoRef} jump={jumpLocal} close={()=>panel(undefined)} now={vidTime} length={vidDuration}/>}
      {tool==='look'&&<ViewerAppearance state={look} close={()=>panel(undefined)}/>}
      {tool==='info'&&<FileDetails asset={asset} external={!!initial.external} notify={showToast} sendCut={sendCut} close={()=>panel(undefined)} refresh={refresh}>
        <div className="iv-small-tools">
          {canQuickEdit&&<button data-viewer-drafts onClick={()=>{panel(undefined);manage(true)}}>{ui('本地草稿')}</button>}
          {canQuickEdit&&quickEdit.hasChanges&&<button data-restore-original onClick={()=>{
            panel(undefined);if(blocked)return
            showBoard(undefined);previousBoard.current=undefined;void draft.reset()
          }}>{ui('恢复原图')}</button>}
          {isImage&&<button onClick={()=>{panel(undefined);void handleCopyImage()}}><Copy size={15}/>{ui('复制图片')}</button>}
          {isImage&&<button onClick={()=>{panel(undefined);toggleActualSize()}}><ZoomIn size={15}/>{imageZoomed?ui('适应窗口'):ui('1:1 原尺寸')}</button>}
          {canQuickEdit&&<button onClick={()=>{panel(undefined);handleOpenInPrism()}}><Sparkles size={15}/>IR Prism</button>}
          {isImage&&!initial.external&&<button onClick={()=>{panel(undefined);handleToggleParams()}}><Sparkles size={15}/>{ui('生成参数')}</button>}
          {!isAudio&&!initial.external&&<button onClick={setViewerBackground}><ImageIcon size={15}/>{ui('设为软件背景')}</button>}
          {!embedded&&<button onClick={pinViewer}>{topmost?<PinOff size={15}/>:<Pin size={15}/>}{topmost?ui('取消置顶'):ui('窗口置顶')}</button>}
          <button onClick={()=>{panel(undefined);toggleFullscreen()}}><Maximize2 size={15}/>{vidFullscreen?ui('退出真全屏'):ui('真全屏')}</button>
          {!isAudio&&<button onClick={()=>{panel(undefined);togglePure()}}><Scan size={15}/>{pureScreen?ui('退出窗口全屏'):ui('窗口全屏')}</button>}
        </div>
      </FileDetails>}
      {(tool==='export'||tool==='cut')&&<ViewerOutput staticFrame={!canQuickEdit} asset={asset} renderFull={quickEdit.renderFull} cut={tool==='cut'} edited={quickEdit.hasChanges}
        close={()=>panel(undefined)} onSaved={()=>{draft.saved();showToast(ui('已保存'))}}/>}
      {shelf&&<DraftShelf kind="viewer" active={draft.key} close={()=>manage(false)} restore={async d=>{
        const info=await invoke<AssetDetail[]>('externalSiblings',{path:d.path})
        if(!info?.some(item=>item.path.toLowerCase()===d.path.toLowerCase()&&item.sizeBytes+'/'+item.modifiedAt===d.version))throw Error()
        draft.request(()=>invoke('openLocalMedia',{path:d.path}))
      }}/>}
      {board&&<CreativeBoard asset={asset} {...board}
        viewer={{start:board.start,adjust:{angle:quickEdit.angle,flipX:quickEdit.flipX,flipY:quickEdit.flipY,
          colorBasic:quickEdit.color,normalizedCrop:quickEdit.normalizedCrop},
          update:(doc,history)=>{
            previousBoard.current=history
            if(doc!==quickEdit.board)quickEdit.restore({...doc.adjust,layers:doc.layers,person:doc.person},doc)
          },guard,navigate:navigateLocal,prev:!!payload?.hasPrev,next:!!payload?.hasNext,
          save:()=>void draft.keepCopy(),openPrism:handleOpenInPrism}}
        resume={previousBoard.current?.present===quickEdit.board?previousBoard.current:undefined}
        close={()=>showBoard(undefined)}
        apply={(_doc,_history,action)=>{
          if(action==='export')panel('export')
          else{
            const rendered=document.querySelector<HTMLCanvasElement>('canvas[data-artboard]')
            if(rendered&&quickEdit.hasChanges)quickEdit.seedPreview(rendered,board.source)
            guard(false);showBoard(undefined)
          }
        }}/>}
      {draft.prompt}
      {!embedded&&canResize && (
        <div className="cs-sv-resize-edges" data-viewer-resize-edges="true" aria-hidden="true">
          {STANDALONE_RESIZE_DIRECTIONS.map(dir => (
            <div
              key={dir}
              data-resize-direction={dir}
              onMouseDown={e => {
                if (e.button !== 0) return
                e.preventDefault()
                e.stopPropagation()
              }}
              onPointerDown={e => {
                if (e.button !== 0 || !e.isPrimary) return
                e.preventDefault()
                e.stopPropagation()
                void beginWindowResize(dir).catch(() => {})
              }}
            />
          ))}
        </div>
      )}

      {toast && <div className="cs-toast cs-anim-pop">{toast}</div>}
      {!embedded&&<FrostedTooltipLayer />}
    </div>
  )
}
