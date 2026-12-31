import { hasComfyInfo } from '../../utils/comfyVisibility'
import { ImageAssistant } from '../../assistant/ImageAssistant'
import type { ImageActions } from '../../assistant/imageTypes'
import {ImageAnnotations} from './ImageAnnotations'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AudioLines, Check, Clipboard, Copy, Crosshair, EyeOff, FileImage, FileJson, Film, FolderOpen, Heart,
  ImagePlus, Maximize2, Pause, Pencil, Pin, PinOff, Play, Plus, RotateCcw, Search,
  Sparkles, Volume2, VolumeX, X
} from 'lucide-react'
import type { AssetDetail, CardSizeOverride, ComfyWorkflowAnalysis, FocalPoint } from '../../types'
import {
  type GridGeometry
} from '../../utils/masonryEngine'
import { formatBytes } from '../../utils/formatBytes'
import {
  compressImageFileToDataUrl,
  extractDominantPalette,
  formatDuration,
  resolveAssetTimeInfo,
  toRawMediaUrl,
  toVideoPlaybackUrl
} from '../../utils/colorAndMedia'
import { resolveInspectorHdPreview, resolveInspectorInstantThumb } from '../../utils/inspectorInstant'
import { DRAWER_TRAVEL_MS } from '../../utils/drawerInteraction'
import { resetArtDrawerWidth, setArtRightSlotEl, startArtDrawerResize } from '../../utils/artWorkspaceStore'
import { useMediaSurfaceClick } from '../../hooks/useMediaSurfaceClick'
import type { GlobalAudioController } from './GlobalAudioDock'
import { VinylDisc } from './VinylDisc'
import { audioCoverUrl, normalizeAudioTrackInfo, type AudioMetaEntry } from '../../utils/audioLibraryAggregation'
import {
  formatAudioSubtitleLine,
  sanitizeAudioMetadataPatch,
  type AudioMetadataPatch
} from '../../utils/audioMetadataEdit'
import '../../styles/technical-values.css'

const MODEL_KIND_LABELS = { checkpoint: 'Checkpoint', unet: 'UNET', clip: 'CLIP', vae: 'VAE' } as const
const PROMPT_ROLE_LABELS = { get positive() { return ui("正向提示词") }, get negative() { return ui("负向提示词") }, get unknown() { return ui("未分类提示词") } } as const

function CopyField({
  label,
  value,
  technical = false,
  onCopy
}: {
  label: string
  value?: string | number | null
  technical?: boolean
  onCopy: (val: string, label: string) => void
}) {
  useUiLocale()

  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
  }, [])
  if (value === undefined || value === null || value === '') return null
  const str = String(value)
  return (
    <button
      type="button"
      className={`cs-copy-field ${copied ? 'copied' : ''}`}
      title={ui("点击复制 {}：{}", label, str)}
      onClick={() => {
        onCopy(str, label)
        setCopied(true)
        if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = undefined
          setCopied(false)
        }, 1200)
      }}
    >
      <span className="cs-copy-field-label">{label}</span>
      <span className={technical || str.includes('\\') ? 'cs-copy-field-val cs-technical-value' : 'cs-copy-field-val'}>{str}</span>
      <span className="cs-copy-field-icon">{copied ? <Check size={13} /> : <Copy size={12} />}</span>
    </button>
  )
}

export function ComfyParamsPanel({
  detail,
  analysis,
  analysisLoading = false,
  analysisError = '',
  hideWhenEmpty = false,
  onCopy,
  onFilterLora
}: {
  detail: AssetDetail
  analysis?: ComfyWorkflowAnalysis
  analysisLoading?: boolean
  analysisError?: string
  hideWhenEmpty?: boolean
  onCopy: (val: string, label: string) => void
  onFilterLora?: (loraName: string) => void
}) {
  useUiLocale()

  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyKeyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    if (copyKeyTimerRef.current !== undefined) window.clearTimeout(copyKeyTimerRef.current)
  }, [])
  const hasStructured = analysis?.isValidApiPrompt === true
  const invalidJson = analysis?.warnings.some(w => w.code === 'invalid_json') === true

  const copyWithKey = (key: string, val: string, label: string) => {
    onCopy(val, label)
    setCopiedKey(key)
    if (copyKeyTimerRef.current !== undefined) window.clearTimeout(copyKeyTimerRef.current)
    copyKeyTimerRef.current = window.setTimeout(() => {
      copyKeyTimerRef.current = undefined
      setCopiedKey(curr => (curr === key ? null : curr))
    }, 1200)
  }

  const positiveText = hasStructured
    ? analysis.prompts.find(p => p.role === 'positive')?.text ?? detail.prompt
    : detail.prompt
  const negativeText = hasStructured
    ? analysis.prompts.find(p => p.role === 'negative')?.text ?? detail.negativePrompt
    : detail.negativePrompt
  const dualPromptText = positiveText
    ? `${positiveText}${negativeText ? `\nNegative: ${negativeText}` : ''}`
    : ''

  const allSummary = [
    detail.model ? `Model: ${detail.model}` : '',
    detail.loras ? `LoRA: ${detail.loras}` : '',
    detail.sampler ? `Sampler: ${detail.sampler} / ${detail.scheduler ?? ''}` : '',
    detail.steps ? `Steps: ${detail.steps}, CFG: ${detail.cfg ?? ''}, Seed: ${detail.seed ?? ''}` : '',
    detail.prompt ? `Prompt: ${detail.prompt}` : ''
  ].filter(Boolean).join('\n')

  if (hideWhenEmpty && !hasComfyInfo(detail, analysis)) return null

  if (analysisLoading && !hideWhenEmpty) {
    return (
      <section className="cs-info-section">
        <div className="cs-comfy-card" style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          {ui("正在读取 ComfyUI 生成信息…")}
        </div>
      </section>
    )
  }

  if (analysisError && !hideWhenEmpty) {
    return (
      <section className="cs-info-section">
        <div className="cs-comfy-card" style={{ color: 'var(--semantic-danger)', fontSize: 'var(--text-sm)' }}>
          {analysisError}
        </div>
      </section>
    )
  }

  if (!hasStructured && !detail.hasAi) {
    if (hideWhenEmpty) return null
    return (
      <div className="cs-comfy-card" style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        {invalidJson ? ui("ComfyUI 元数据无法解析") : ui("未检测到 ComfyUI 生成信息")}
      </div>
    )
  }

  return (
    <section className="cs-info-section">
      <div className="cs-section-head">
        <span className="cs-section-head-left">
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
          {ui("ComfyUI 生成信息")}
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          {dualPromptText && (
            <button
              className={`cs-mini-action ${copiedKey === 'dual' ? 'copied' : ''}`}
              title={ui("按「正向 + 换行 + Negative: 反向」格式一键复制")}
              onClick={() => copyWithKey('dual', dualPromptText, ui("双拼 Prompt"))}
            >
              {copiedKey === 'dual' ? <Check size={12} /> : <Copy size={12} />}
              {copiedKey === 'dual' ? ui("已复制") : ui("双拼")}
            </button>
          )}
          {allSummary && (
            <button
              className={`cs-mini-action ${copiedKey === 'all' ? 'copied' : ''}`}
              onClick={() => copyWithKey('all', allSummary, ui("全部生成参数"))}
            >
              {copiedKey === 'all' ? <Check size={12} /> : <Clipboard size={12} />}
              {copiedKey === 'all' ? ui("已复制") : ui("全部")}
            </button>
          )}
        </div>
      </div>

      {hasStructured ? (
        <div className="cs-comfy-group">
          {analysis.models.length > 0 && (
            <>
              <span className="cs-comfy-sublabel">{ui("模型")}</span>
              <div className="cs-comfy-card">
                {analysis.models.map((m, i) => (
                  <CopyField key={`${m.sourceNodeId}-${i}`} label={MODEL_KIND_LABELS[m.kind]} technical value={m.name} onCopy={onCopy} />
                ))}
              </div>
            </>
          )}

          {analysis.loras.length > 0 && (
            <>
              <span className="cs-comfy-sublabel">LoRA ({analysis.loras.length}{ui(") · 点击反查全库同款")}</span>
              {analysis.loras.map((l, i) => (
                <div className="cs-comfy-card" key={`${l.sourceNodeId}-${i}`}>
                  <div className="cs-lora-chip-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <CopyField label={ui("名称")} technical value={l.name} onCopy={onCopy} />
                    </div>
                    {onFilterLora && (
                      <button
                        type="button"
                        className="cs-lora-lookup-btn"
                        title={ui("在全库筛选所有使用 {} 的素材", l.name)}
                        onClick={() => onFilterLora(l.name.replace(/\.safetensors$/i, ''))}
                      >
                        <Search size={10} />{ui("反查")}
                      </button>
                    )}
                  </div>
                  <CopyField
                    label={ui("强度")}
                    value={`Model ${l.modelStrength?.toFixed(2) ?? '—'} · CLIP ${l.clipStrength?.toFixed(2) ?? '—'}`}
                    onCopy={onCopy}
                  />
                </div>
              ))}
            </>
          )}

          {analysis.samplers.length > 0 && (
            <>
              <span className="cs-comfy-sublabel">{ui("采样参数（悬停单项点击即复制）")}</span>
              {analysis.samplers.map((s, i) => (
                <div className="cs-comfy-card" key={`${s.sourceNodeId}-${i}`}>
                  <CopyField label="Seed" technical value={s.seed} onCopy={onCopy} />
                  <CopyField label="Sampler" value={s.samplerName} onCopy={onCopy} />
                  <CopyField label="Scheduler" value={s.scheduler} onCopy={onCopy} />
                  <CopyField label="Steps" value={s.steps} onCopy={onCopy} />
                  <CopyField label="CFG" value={s.cfg} onCopy={onCopy} />
                  <CopyField label="Denoise" value={s.denoise} onCopy={onCopy} />
                </div>
              ))}
            </>
          )}

          {analysis.prompts.length > 0 && (
            <>
              <span className="cs-comfy-sublabel">{ui("提示词")}</span>
              {analysis.prompts.map((p, i) => {
                const k = `prompt-${i}`
                return (
                  <div className="cs-comfy-card" key={`${p.sourceNodeId}-${i}`}>
                    <div className="cs-section-head" style={{ marginBottom: 4 }}>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                        {PROMPT_ROLE_LABELS[p.role]}
                      </span>
                      <button
                        className={`cs-mini-action ${copiedKey === k ? 'copied' : ''}`}
                        onClick={() => copyWithKey(k, p.text, PROMPT_ROLE_LABELS[p.role])}
                      >
                        {copiedKey === k ? <Check size={12} /> : <Copy size={12} />}
                        {copiedKey === k ? ui("已复制") : ui("复制")}
                      </button>
                    </div>
                    <div className={`cs-prompt-box ${p.role === 'negative' ? 'negative' : ''}`}>{p.text}</div>
                  </div>
                )
              })}
            </>
          )}

          {analysis.resolutions.length > 0 && (
            <div className="cs-comfy-card">
              {analysis.resolutions.map((r, i) => (
                <CopyField key={`${r.sourceNodeId}-${i}`} label={ui("生成尺寸")} value={`${r.width} × ${r.height}`} onCopy={onCopy} />
              ))}
            </div>
          )}

          {(analysis.unknownNodes.length > 0 || analysis.warnings.length > 0) && (
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              {analysis.unknownNodes.length > 0 ? ui("有 {} 个节点暂未识别", analysis.unknownNodes.length) : ''}
              {analysis.unknownNodes.length > 0 && analysis.warnings.length > 0 ? ' · ' : ''}
              {analysis.warnings.length > 0 ? ui("部分 ComfyUI 信息可能不完整") : ''}
            </span>
          )}
        </div>
      ) : (
        <div className="cs-comfy-card">
          <CopyField label={ui("大模型")} technical value={detail.model} onCopy={onCopy} />
          <CopyField label="LoRA" technical value={detail.loras} onCopy={onCopy} />
          <CopyField label="VAE" technical value={detail.vae} onCopy={onCopy} />
          <CopyField label="Seed" technical value={detail.seed} onCopy={onCopy} />
          <CopyField label="Steps" value={detail.steps} onCopy={onCopy} />
          <CopyField label="CFG" value={detail.cfg} onCopy={onCopy} />
          <CopyField label="Sampler" value={detail.sampler} onCopy={onCopy} />
          <CopyField label="Scheduler" value={detail.scheduler} onCopy={onCopy} />
          <CopyField label="Denoise" value={detail.denoise} onCopy={onCopy} />
          {detail.prompt && (
            <div style={{ marginTop: 6 }}>
              <div className="cs-section-head" style={{ marginBottom: 4 }}>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{ui("正向提示词")}</span>
                <button className="cs-mini-action" onClick={() => copyWithKey('fallback-p', detail.prompt!, ui("正向提示词"))}>
                  <Copy size={12} />{ui("复制")}
                </button>
              </div>
              <div className="cs-prompt-box">{detail.prompt}</div>
            </div>
          )}
          {detail.negativePrompt && (
            <div style={{ marginTop: 6 }}>
              <div className="cs-section-head" style={{ marginBottom: 4 }}>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{ui("负向提示词")}</span>
                <button className="cs-mini-action" onClick={() => copyWithKey('fallback-n', detail.negativePrompt!, ui("负向提示词"))}>
                  <Copy size={12} />{ui("复制")}
                </button>
              </div>
              <div className="cs-prompt-box negative">{detail.negativePrompt}</div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export function createInspectorGridSource() {
  let grid: GridGeometry | undefined
  const listeners = new Set<() => void>()
  return {
    read: () => grid,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(next: GridGeometry) {
      if (grid?.colCount === next.colCount && Math.abs(grid.colWidth - next.colWidth) < .5 &&
          grid.rowUnit === next.rowUnit && grid.gap === next.gap) return
      grid = next
      for (const listener of listeners) listener()
    }
  }
}


export const InspectorDrawer = memo(function InspectorDrawer({
  open,
  artMode = false,
  preparePreview,
  backdropImage,
  detail,
  analysis,
  analysisLoading,
  analysisError,
  pinned,
  pauseMedia = false,
  cardSize,
  focalPoint,
  note = '', annotations, imageActions,
  activeDateFilter = null,
  audio,
  audioMeta,
  customCoverUrl,
  onTogglePin,
  onClose,
  onOpenViewer,
  onReveal,
  onFavorite,
  onCopy,
  onEditTags,
  onUpdateNote,
  onFilterByDate,
  onSaveWorkflow,
  onFilterLora,
  onUpdateFocalPoint,
  onPickAudioCover,
  onSetAudioCoverDataUrl,
  onResetAudioCover,
  onUpdateAudioMetadata
}: {
  open: boolean
  artMode?: boolean
  preparePreview?: boolean
  backdropImage?: string
  detail?: AssetDetail
  analysis?: ComfyWorkflowAnalysis
  analysisLoading: boolean
  analysisError?: string
  pinned: boolean
  pauseMedia?: boolean
  selectedColor?: string
  cardSize?: CardSizeOverride
  focalPoint?: FocalPoint
  annotations?: Omit<Parameters<typeof ImageAnnotations>[0],"note"|"onNote">
  imageActions?: ImageActions
  note?: string
  activeDateFilter?: string | null
  audio?: GlobalAudioController
  audioMeta?: AudioMetaEntry
  customCoverUrl?: string
  onTogglePin: () => void
  onClose: () => void
  onOpenViewer: () => void
  onReveal?: () => void
  onFavorite: () => void
  onColor?: (color: string) => void
  onCopy: (val: string, label: string) => void
  onEditTags: () => void
  onUpdateNote?: (text: string) => void
  onFilterByDate?: (ym: string, label: string) => void
  onSaveWorkflow: () => void
  onSetBackground?: () => void
  onFilterLora: (loraName: string) => void
  onUpdateFocalPoint?: (fp: FocalPoint | null) => void
  onPickAudioCover?: (detail: AssetDetail) => void
  onSetAudioCoverDataUrl?: (assetId: number, dataUrl: string) => void
  onResetAudioCover?: (assetId: number) => void
  onUpdateAudioMetadata?: (assetId: number, patch: AudioMetadataPatch) => Promise<boolean | void> | void
}) {
  const language=useUiLocale()

  const panel = useRef<HTMLElement>(null)
  const prepared = useRef(false)
  useLayoutEffect(() => {
    if (open) prepared.current = true
    if (prepared.current || !preparePreview || detail || !window.requestIdleCallback ||
        document.documentElement.dataset.motionOff === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Rasterize the inert, empty panel once without changing the gallery width.
    // Cancelling before paint on a real open preserves the CSS slide transition.
    let layer: Animation | undefined
    const idle = window.requestIdleCallback(() => {
      if (!panel.current || document.hidden) return
      prepared.current = true
      const frame = { transform: 'none', visibility: 'visible', opacity: 0.002 }
      layer = panel.current.animate([frame, frame], { duration: 64 })
      layer.onfinish = () => { layer = undefined }
    })
    return () => { window.cancelIdleCallback(idle); layer?.cancel() }
  }, [open, preparePreview, detail])
  const [assistOpen,setAssistOpen] = useState(false)
  const showImageTools = !artMode && detail?.kind === 'image' && !!imageActions
  const imageKey = detail && [detail.id, detail.modifiedAt, detail.sizeBytes, detail.path].join(':')
  // A previous image's swatches must never be copied to a new asset while it decodes.
  const [swatches, setSwatches] = useState<{key?:string;source?:string; colors:string[]}>({colors:[]})
  const palette=swatches.key===imageKey?swatches.colors:[]
  useEffect(()=>{if(!showImageTools)setAssistOpen(false)},[showImageTools])

  const [hdPreview, setHdPreview] = useState<{ key: string; src: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const previewImgRef = useRef<HTMLImageElement>(null)
  const [draggingFocal, setDraggingFocal] = useState(false)
  const [hideFocalOverlay, setHideFocalOverlay] = useState(false)
  const [vidPlaying, setVidPlaying] = useState(false)
  const [vidTime, setVidTime] = useState(0)
  const [vidDuration, setVidDuration] = useState(0)
  const [vidMuted, setVidMuted] = useState(false)
  const [editingAudioMeta, setEditingAudioMeta] = useState(false)
  const [metaTitleInput, setMetaTitleInput] = useState('')
  const [metaArtistInput, setMetaArtistInput] = useState('')
  const [metaAlbumInput, setMetaAlbumInput] = useState('')
  const [savingAudioMeta, setSavingAudioMeta] = useState(false)

  useEffect(() => {
    setEditingAudioMeta(false)
    setSavingAudioMeta(false)
  }, [detail?.id])

  const { cancel: cancelVideoClick, ...videoSurface } = useMediaSurfaceClick<HTMLVideoElement>(open ? detail?.path : undefined, () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  })

  const stopInspectorMedia = (resetTime = true) => {
    const v = videoRef.current
    if (v) {
      try {
        v.pause()
        if (resetTime) {
          v.currentTime = 0
        }
      } catch { /* ignore */ }
    }
    setVidPlaying(false)
    if (resetTime) setVidTime(0)
  }

  // Release inspector video decoder when switching video, collapsing drawer, or unmounting
  useEffect(() => {
    const v = videoRef.current
    return () => {
      if (v) {
        try { v.pause() } catch { /* ignore */ }
        v.removeAttribute('src')
        try { v.load() } catch { /* ignore */ }
      }
    }
  }, [detail?.path, open])

  // Stop & release inspector video decoder when collapsing drawer or pausing media
  useEffect(() => {
    if (!open) {
      const v = videoRef.current
      if (v) {
        try { v.pause() } catch { /* ignore */ }
        v.removeAttribute('src')
        try { v.load() } catch { /* ignore */ }
      }
      setVidPlaying(false)
      setVidTime(0)
      return
    }
    if (pauseMedia) {
      stopInspectorMedia(true)
    }
  }, [open, pauseMedia])

  useEffect(() => {
    setVidPlaying(false)
    setVidTime(0)
    setVidDuration(0)
    return () => {
      stopInspectorMedia(true)
    }
  }, [detail?.path])

  const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
  const instantThumbSrc = detail && detail.kind !== 'audio'
    ? resolveInspectorInstantThumb(detail, dpr)
    : undefined
  const hdTargetSrc = detail && detail.kind === 'image'
    ? resolveInspectorHdPreview(detail)
    : undefined

  // Record one deadline for a real open. Re-renders from selection, metadata,
  // toolbars and panel state must not shorten the animation's quiet period.
  const quietUntil=useRef(0)
  useLayoutEffect(()=>{
    quietUntil.current=open && document.documentElement.dataset.motionOff!=='true' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? performance.now()+DRAWER_TRAVEL_MS : 0
  },[open])
  const hdReady=!!hdPreview&&hdPreview.key===imageKey&&hdPreview.src===hdTargetSrc
  useEffect(()=>{
    if(!open||!imageKey||!hdTargetSrc||hdReady||hdTargetSrc===instantThumbSrc)return
    let active=true,loader:HTMLImageElement|undefined
    const timer=window.setTimeout(()=>{
      const image=loader=new Image()
      image.decoding='async'
      image.onload=async()=>{
        try{await image.decode()}catch{if(!image.naturalWidth)return}
        if(active)setHdPreview({key:imageKey,src:hdTargetSrc})
      }
      image.src=hdTargetSrc
    },Math.max(0,quietUntil.current+40-performance.now()))
    return ()=>{active=false;window.clearTimeout(timer);if(loader)loader.onload=null}
  },[open,imageKey,hdTargetSrc,instantThumbSrc,hdReady])

  // Mapped thumbnails cannot be read by a canvas. Ask for the authorized
  // image stream only after the slide, and reuse a completed palette on reopen.
  const paletteSource=detail?.kind==='audio'?customCoverUrl:
    (instantThumbSrc?.startsWith('https://ir-thumbnails-')?hdTargetSrc:instantThumbSrc)??detail?.thumbUrl??detail?.previewUrl
  const havePalette=swatches.key===imageKey&&swatches.source===paletteSource
  useEffect(()=>{
    if(!open||!paletteSource||havePalette)return
    let active=true
    const timer=window.setTimeout(()=>{
      void extractDominantPalette(paletteSource).then(colors=>{
        if(active)setSwatches({key:imageKey,source:paletteSource,colors})
      })
    },Math.max(70,quietUntil.current+60-performance.now()))
    return ()=>{active=false;window.clearTimeout(timer)}
  },[open,imageKey,paletteSource,havePalette])

  const handleCoverPaste = async (e: ReactClipboardEvent<HTMLDivElement>) => {
    if (!detail || detail.kind !== 'audio' || !onSetAudioCoverDataUrl) return
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile()
        if (file) {
          e.preventDefault()
          try {
            const dataUrl = await compressImageFileToDataUrl(file)
            onSetAudioCoverDataUrl(detail.id, dataUrl)
          } catch { /* ignore */ }
          return
        }
      }
    }
  }

  const applyFocalFromPointer = (clientX: number, clientY: number) => {
    if (!onUpdateFocalPoint) return
    const imgEl = previewImgRef.current
    if (!imgEl) return
    const rect = imgEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = Math.min(100, Math.max(0, Number((((clientX - rect.left) / rect.width) * 100).toFixed(1))))
    const y = Math.min(100, Math.max(0, Number((((clientY - rect.top) / rect.height) * 100).toFixed(1))))
    onUpdateFocalPoint({ x, y })
  }

  const handleFocalPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (hideFocalOverlay || e.button !== 0 || !onUpdateFocalPoint || detail?.kind !== 'image') return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    e.stopPropagation()
    const stageEl = e.currentTarget
    const pointerId = e.pointerId
    try { stageEl.setPointerCapture(pointerId) } catch { /* ignore */ }
    setDraggingFocal(true)
    applyFocalFromPointer(e.clientX, e.clientY)
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if ((ev.buttons & 1) === 0) { onUp(); return }
      applyFocalFromPointer(ev.clientX, ev.clientY)
    }
    const onUp = () => {
      try { stageEl.releasePointerCapture(pointerId) } catch { /* ignore */ }
      setDraggingFocal(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const mediaUrl = detail?.kind === 'video' ? toVideoPlaybackUrl(detail.previewUrl ?? detail.thumbUrl)
    : (detail?.previewUrl ?? toRawMediaUrl(detail?.thumbUrl))
  const previewImageSrc = detail
    ? (hdReady && hdPreview
      ? hdPreview.src
      : (instantThumbSrc ?? detail.thumbUrl ?? detail.previewUrl))
    : undefined
  const canOpenLightbox = detail?.kind === 'image' || detail?.kind === 'video' || detail?.kind === 'audio'
  const isCurrentAudio = Boolean(detail && detail.kind === 'audio' && audio?.track?.path === detail.path)
  const audioPlaying = Boolean(isCurrentAudio && audio?.playing)
  const audioTime = isCurrentAudio && audio ? audio.currentTime : 0
  const audioDuration = isCurrentAudio && audio ? audio.duration : 0
  const audioProgress = audioDuration > 0 ? Math.min(1, Math.max(0, audioTime / audioDuration)) : 0
  const vidProgress = vidDuration > 0 ? Math.min(1, Math.max(0, vidTime / vidDuration)) : 0
  const effectiveAudioCover = detail?.kind === 'audio' ? audioCoverUrl(detail.thumbUrl, audioMeta, customCoverUrl) : undefined

  if (artMode) {
    return (
      <aside
        className={`cs-inspector cs-inspector-art ${pinned ? 'pinned' : 'overlay'} ${open ? 'open' : ''}`}
        aria-hidden={!open}
        ref={panel}
        aria-label={ui("绘画属性与图层抽屉")}
      >
        <button
          type="button"
          className="cs-drawer-handle"
          title={ui("收起右侧绘画抽屉 (])")}
          aria-label={ui("收起右侧绘画抽屉")}
          onClick={onClose}
        />
        <div
          className="cs-art-resize-edge right"
          role="separator"
          aria-orientation="vertical"
          aria-label={ui("拖动调整右侧绘画抽屉宽度")}
          title={ui("拖动调整宽度 · 双击复位")}
          onPointerDown={e => startArtDrawerResize('right', e)}
          onDoubleClick={() => resetArtDrawerWidth('right')}
        />
        <div className="cs-inspector-head">
          <span className="cs-inspector-head-title">{ui("绘画与图层")}</span>
          <div className="cs-inspector-head-actions">
            <button
              type="button"
              className={`cs-icon-btn ${pinned ? 'active' : ''}`}
              title={pinned ? ui("切换为悬浮覆盖模式（不挤压画布）") : ui("切换为固定分栏模式（不遮挡画布）")}
              aria-label={pinned ? ui("取消固定右侧抽屉") : ui("固定右侧抽屉")}
              onClick={onTogglePin}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
            <button type="button" className="cs-icon-btn" title={ui("收起绘画抽屉 (])")} aria-label={ui("收起绘画抽屉")} onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </div>
        <div className="cs-art-drawer-slot" ref={setArtRightSlotEl} />
        {backdropImage && (
          <div className="cs-drawer-static-blur" aria-hidden="true">
            <div className="cs-drawer-static-blur-img" style={{ backgroundImage: backdropImage }} />
          </div>
        )}
      </aside>
    )
  }

  return (
    <aside
      className={`cs-inspector ${pinned ? 'pinned' : 'overlay'} ${open ? 'open' : ''}`}
      aria-hidden={!open}
      ref={panel}
      aria-label={ui("资源检查器")}
    >
      <button
        type="button"
        className="cs-drawer-handle"
        title={ui("收起右侧检查抽屉 (])")}
        aria-label={ui("收起右侧检查抽屉")}
        onClick={() => { stopInspectorMedia(true); onClose() }}
      />
      <div className="cs-inspector-head">
        <span className="cs-inspector-head-title">{ui("检视")}
          {showImageTools&&<button type="button" className="ir-image-toggle" data-image-ai-toggle
            aria-label={language==='en'?'Image assistant':'图片助手'} aria-expanded={assistOpen} title={language==='en'?'Image assistant':'图片助手'}
            onClick={()=>setAssistOpen(value=>!value)}>
            <Sparkles size={13} strokeWidth={1.8}/>AI
          </button>}
        </span>
        <div className="cs-inspector-head-actions">
          {detail && detail.kind === 'image' && onUpdateFocalPoint && (
            <button
              type="button"
              className={`cs-icon-btn ${hideFocalOverlay ? 'active' : ''}`}
              title={hideFocalOverlay ? ui("显示/隐藏焦点准星（当前已隐藏，点击恢复悬停调焦）") : ui("显示/隐藏焦点准星（点击隐藏，悬停预览图时不再遮挡）")}
              aria-label={ui("显示/隐藏焦点准星")}
              aria-pressed={hideFocalOverlay}
              onClick={() => setHideFocalOverlay(prev => !prev)}
            >
              {hideFocalOverlay ? <EyeOff size={15} /> : <Crosshair size={15} />}
            </button>
          )}
          {detail && (
            <button
              className="cs-icon-btn"
              style={{ color: detail.favorite ? 'var(--semantic-favorite)' : undefined }}
              title={detail.favorite ? ui("取消收藏") : ui("收藏")}
              onClick={onFavorite}
            >
              <Heart size={15} fill={detail.favorite ? 'currentColor' : 'none'} />
            </button>
          )}
          <button
            className={`cs-icon-btn ${pinned ? 'active' : ''}`}
            title={pinned ? ui("切换为悬浮覆盖模式（不挤压画布）") : ui("切换为默认分栏挤压模式（不遮挡右侧卡片）")}
            onClick={onTogglePin}
          >
            {pinned ? <PinOff size={15} /> : <Pin size={15} />}
          </button>
          <button className="cs-icon-btn" title={ui("收起检查抽屉 (])")} onClick={() => { stopInspectorMedia(true); onClose() }}>
            <X size={15} />
          </button>
        </div>
      </div>

      {!detail ? (
        <div className="cs-state-box" style={{ padding: 24 }}>
          <div className="cs-state-icon"><FileImage size={24} /></div>
          <h2>{ui("选择一项素材")}</h2>
          <p>{ui("点击任意画廊素材，即可在此查看文件信息、标签与一键可复制的 ComfyUI 生成参数。")}</p>
        </div>
      ) : (
        <>
          <div className="cs-inspector-scroll">
            <div
              className={`cs-inspector-preview ${
                detail.kind === 'video'
                  ? 'is-video'
                  : detail.kind === 'audio'
                    ? 'is-audio'
                    : (detail.previewUrl || detail.thumbUrl)
                      ? 'is-image'
                      : ''
              } ${focalPoint ? 'has-custom-focal' : ''} ${draggingFocal ? 'is-dragging-focal' : ''}`}
              tabIndex={detail.kind === 'audio' ? 0 : undefined}
              onPaste={handleCoverPaste}
              onDoubleClick={() => {
                if (detail.kind === 'image') {
                  stopInspectorMedia(true)
                  onOpenViewer()
                }
              }}
            >
              {detail.kind === 'video' && mediaUrl ? (
                <div className="cs-inspector-video-wrap">
                  <div className="cs-inspector-video-stage">
                    <video
                      crossOrigin="anonymous"
                      ref={videoRef}
                      key={detail.path}
                      className="cs-inspector-video"
                      playsInline
                      preload="none"
                      poster={detail.thumbUrl}
                      src={open ? mediaUrl : undefined}
                      muted={vidMuted}
                      {...videoSurface}
                      draggable={false}
                      onDoubleClick={event => { event.stopPropagation(); cancelVideoClick() }}
                      onLoadedMetadata={e => setVidDuration(e.currentTarget.duration || 0)}
                      onTimeUpdate={e => setVidTime(e.currentTarget.currentTime)}
                      onPlay={() => setVidPlaying(true)}
                      onPause={() => setVidPlaying(false)}
                      onEnded={() => setVidPlaying(false)}
                    />
                    {canOpenLightbox && (
                      <button
                        type="button"
                        className="cs-preview-expand-btn"
                        title={ui("独立大窗播放")}
                        aria-label={ui("独立大窗播放")}
                        onPointerDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation()
                          stopInspectorMedia(true)
                          onOpenViewer()
                        }}
                      >
                        <Maximize2 size={12} />
                      </button>
                    )}
                  </div>
                  <div className="cs-insp-minimal-deck">
                    <div
                      className="cs-insp-minimal-seek"
                      role="slider"
                      tabIndex={0}
                      aria-label={ui("视频播放进度")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(vidProgress * 100)}
                      onKeyDown={e => {
                        const v = videoRef.current
                        if (!v || !vidDuration || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                        e.preventDefault()
                        const next = Math.min(vidDuration, Math.max(0, vidTime + (e.key === 'ArrowRight' ? 5 : -5)))
                        v.currentTime = next
                        setVidTime(next)
                      }}
                      onPointerDown={e => {
                        e.preventDefault()
                        const rect = e.currentTarget.getBoundingClientRect()
                        const v = videoRef.current
                        if (!v || !vidDuration || rect.width <= 0) return
                        const seek = (clientX: number) => {
                          const r = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
                          v.currentTime = r * vidDuration
                          setVidTime(r * vidDuration)
                        }
                        seek(e.clientX)
                        const onMove = (ev: PointerEvent) => seek(ev.clientX)
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove)
                          window.removeEventListener('pointerup', onUp)
                        }
                        window.addEventListener('pointermove', onMove)
                        window.addEventListener('pointerup', onUp)
                      }}
                    >
                      <div className="cs-insp-minimal-rail">
                        <div className="cs-insp-minimal-fill" style={{ width: `${(vidProgress * 100).toFixed(2)}%` }}>
                          <span className="cs-insp-minimal-thumb" aria-hidden="true" />
                        </div>
                      </div>
                    </div>
                    <div className="cs-insp-minimal-video-bar">
                      <button
                        type="button"
                        className={`cs-insp-minimal-play is-sm ${vidPlaying ? 'is-playing' : ''}`}
                        aria-label={vidPlaying ? ui("暂停") : ui("播放")}
                        data-tip={vidPlaying ? ui("暂停") : ui("播放")}
                        onClick={() => {
                          const v = videoRef.current
                          if (!v) return
                          if (v.paused) { void v.play().catch(() => {}); setVidPlaying(true) }
                          else { v.pause(); setVidPlaying(false) }
                        }}
                      >
                        {vidPlaying ? <Pause size={12} strokeWidth={1.9} /> : <Play size={12} strokeWidth={1.9} style={{ marginLeft: 1 }} />}
                      </button>
                      <span className="cs-insp-minimal-time cs-num">
                        <span>{formatDuration(vidTime)}</span>
                        <span className="cs-insp-time-sep">/</span>
                        <span>{formatDuration(vidDuration)}</span>
                      </span>
                      <div className="cs-insp-minimal-side-actions">
                        <button
                          type="button"
                          className={`cs-insp-minimal-icon-btn ${vidMuted ? 'active' : ''}`}
                          aria-label={vidMuted ? ui("取消静音") : ui("静音")}
                          data-tip={vidMuted ? ui("取消静音") : ui("静音")}
                          onClick={() => setVidMuted(m => !m)}
                        >
                          {vidMuted ? <VolumeX size={13} strokeWidth={1.7} /> : <Volume2 size={13} strokeWidth={1.7} />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : detail.kind === 'audio' && mediaUrl ? (
                <div className="cs-inspector-audio-box">
                  <div className="cs-inspector-audio-stage">
                    <button
                      type="button"
                      className={`cs-inspector-vinyl-trigger ${audioPlaying ? 'is-playing' : ''}`}
                      data-tip={ui("点击更换封面 · 选中后可 Ctrl+V 粘贴图片")}
                      aria-label={ui("更换音频封面")}
                      onClick={() => onPickAudioCover?.(detail)}
                    >
                      <VinylDisc
                        key={detail.path}
                        size="inspector"
                        src={effectiveAudioCover}
                        alt={detail.name}
                        kind="audio"
                        playing={audioPlaying}
                      />
                      {onPickAudioCover && (
                        <span className="cs-inspector-vinyl-badge" aria-hidden="true">
                          <ImagePlus size={11} strokeWidth={1.8} />
                        </span>
                      )}
                    </button>
                  </div>

                  <div className="cs-insp-minimal-deck">
                    <div
                      className="cs-insp-minimal-seek"
                      role="slider"
                      tabIndex={0}
                      aria-label={ui("音频播放进度")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(audioProgress * 100)}
                      onKeyDown={e => {
                        if (!audio || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                        e.preventDefault()
                        const delta = e.key === 'ArrowRight' ? 0.05 : -0.05
                        const next = Math.min(1, Math.max(0, audioProgress + delta))
                        if (!isCurrentAudio) audio.playTrack(detail, next)
                        else audio.seekRatio(next)
                      }}
                      onPointerDown={e => {
                        if (!audio) return
                        e.preventDefault()
                        const rect = e.currentTarget.getBoundingClientRect()
                        if (rect.width <= 0) return
                        const seek = (clientX: number) => {
                          const r = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
                          if (!isCurrentAudio) audio.playTrack(detail, r)
                          else audio.seekRatio(r)
                        }
                        seek(e.clientX)
                        const onMove = (ev: PointerEvent) => seek(ev.clientX)
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove)
                          window.removeEventListener('pointerup', onUp)
                        }
                        window.addEventListener('pointermove', onMove)
                        window.addEventListener('pointerup', onUp)
                      }}
                    >
                      <div className="cs-insp-minimal-rail">
                        <div className="cs-insp-minimal-fill" style={{ width: `${(audioProgress * 100).toFixed(2)}%` }}>
                          <span className="cs-insp-minimal-thumb" aria-hidden="true" />
                        </div>
                      </div>
                    </div>
                    <div className="cs-insp-minimal-timestamps cs-num">
                      <span>{formatDuration(audioTime)}</span>
                      <span>{formatDuration(audioDuration)}</span>
                    </div>

                    <div className="cs-insp-minimal-controls">
                      <div className="cs-insp-minimal-side-actions">
                        {customCoverUrl && onResetAudioCover && (
                          <button
                            type="button"
                            className="cs-insp-minimal-icon-btn"
                            aria-label={ui("恢复默认封面")}
                            data-tip={ui("恢复默认封面")}
                            onClick={() => onResetAudioCover(detail.id)}
                          >
                            <RotateCcw size={12} strokeWidth={1.7} />
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        className={`cs-insp-minimal-play ${audioPlaying ? 'is-playing' : ''}`}
                        aria-label={audioPlaying ? ui("暂停") : ui("播放")}
                        data-tip={audioPlaying ? ui("暂停") : ui("播放")}
                        onClick={() => {
                          if (!audio) return
                          if (isCurrentAudio) audio.togglePlay()
                          else audio.playTrack(detail)
                        }}
                      >
                        {audioPlaying ? <Pause size={14} strokeWidth={1.85} /> : <Play size={14} strokeWidth={1.85} style={{ marginLeft: 1.5 }} />}
                      </button>

                      <div className="cs-insp-minimal-side-actions is-right">
                        {audio && (
                          <button
                            type="button"
                            className={`cs-insp-minimal-icon-btn ${audio.muted ? 'active' : ''}`}
                            aria-label={audio.muted ? ui("取消静音") : ui("静音")}
                            data-tip={audio.muted ? ui("取消静音") : ui("静音")}
                            onClick={() => audio.toggleMute()}
                          >
                            {audio.muted || audio.volume === 0 ? <VolumeX size={13} strokeWidth={1.7} /> : <Volume2 size={13} strokeWidth={1.7} />}
                          </button>
                        )}
                        {canOpenLightbox && (
                          <button
                            type="button"
                            className="cs-insp-minimal-icon-btn"
                            aria-label={ui("独立大窗播放")}
                            data-tip={ui("独立大窗播放")}
                            onClick={() => onOpenViewer()}
                          >
                            <Maximize2 size={12.5} strokeWidth={1.7} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : previewImageSrc ? (
                <div
                  className={`cs-inspector-focal-stage ${draggingFocal ? 'is-dragging' : ''} ${hideFocalOverlay ? 'focal-overlay-hidden' : ''}`}
                  data-tip={
                    hideFocalOverlay
                      ? ui("双击大图预览（焦点准星已隐藏，点击顶栏图标可恢复）")
                      : ui("点击或拖动准星调整画廊构图焦点 · 双击大图预览")
                  }
                  onPointerDown={handleFocalPointerDown}
                >
                  <img
                    ref={previewImgRef}
                    src={previewImageSrc}
                    alt={detail.name}
                    loading="eager"
                    decoding="sync"
                    draggable={false}
                    data-inspector-preview-path={detail.path}
                    data-inspector-hd={hdReady ? '1' : '0'}
                  />
                  {canOpenLightbox && (
                    <button
                      type="button"
                      className="cs-preview-expand-btn"
                      title={ui("大图预览")}
                      aria-label={ui("大图预览")}
                      onPointerDown={e => e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation()
                        stopInspectorMedia(true)
                        onOpenViewer()
                      }}
                    >
                      <Maximize2 size={12} />
                    </button>
                  )}
                  {detail.kind === 'image' && onUpdateFocalPoint && !hideFocalOverlay && (
                    <span
                      className={`cs-focal-crosshair ${focalPoint ? 'is-custom' : ''} ${draggingFocal ? 'active' : ''}`}
                      style={{
                        left: `${focalPoint ? focalPoint.x : 50}%`,
                        top: `${focalPoint ? focalPoint.y : 50}%`
                      }}
                      aria-hidden="true"
                    />
                  )}
                  {detail.kind === 'image' && focalPoint && onUpdateFocalPoint && !hideFocalOverlay && (
                    <button
                      type="button"
                      className="cs-focal-reset-btn"
                      onPointerDown={e => e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation()
                        onUpdateFocalPoint(null)
                      }}
                    >
                      <RotateCcw size={11} />{ui("恢复默认构图")}
                    </button>
                  )}
                </div>
              ) : (
                detail.kind === 'video' ? <Film size={36} /> : detail.kind === 'audio' ? <AudioLines size={36} /> : <FileImage size={36} />
              )}
            </div>

            {detail.kind === 'image' && !hideFocalOverlay && draggingFocal && (() => {
              const hasCustomShape = Boolean(
                cardSize && (
                  cardSize.customWidth != null ||
                  cardSize.customHeight != null ||
                  cardSize.heightRatio != null ||
                  cardSize.colSpan != null ||
                  cardSize.featured
                )
              )
              const ratio = detail.width && detail.height ? detail.width / detail.height : 1
              const likelyUncropped = !hasCustomShape && ratio >= 0.5 && ratio <= 2.3
              if (!likelyUncropped) return null
              return (
                <p className="cs-focal-full-ratio-note">
                  {ui("当前卡片为原图完整比例，拉动卡片边缘改变比例后将按此焦点实时裁切")}
                </p>
              )
            })()}

            {/* Single-line clean filename with reveal & copy-name micro icon actions (no raw local path) */}
            <div className="cs-inspector-name-row">
              <strong className="cs-inspector-filename" title={`${detail.name}\n${detail.path}`}>
                {detail.name}
              </strong>
              <div className="cs-inspector-name-actions">
                {onReveal && (
                  <button
                    type="button"
                    className="cs-inspector-micro-btn"
                    title={ui("定位到文件夹")}
                    aria-label={ui("定位到文件夹")}
                    onClick={onReveal}
                  >
                    <FolderOpen size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="cs-inspector-micro-btn"
                  title={ui("复制文件名")}
                  aria-label={ui("复制文件名")}
                  onClick={() => onCopy(detail.name, ui("文件名"))}
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>

            {detail.kind === 'audio' && (() => {
              const info = normalizeAudioTrackInfo(detail, audioMeta ? { [String(detail.id)]: audioMeta } : undefined)
              const subtitle = formatAudioSubtitleLine(info)
              const beginEdit = () => {
                setMetaTitleInput(audioMeta?.title?.trim() || info.title)
                setMetaArtistInput(audioMeta?.artist?.trim() || (info.artist === '未知歌手' ? '' : info.artist))
                setMetaAlbumInput(audioMeta?.album?.trim() || (info.album === '未知专辑' ? '' : info.album))
                setEditingAudioMeta(true)
              }
              const submitEdit = async () => {
                if (!onUpdateAudioMetadata || savingAudioMeta) return
                const clean = sanitizeAudioMetadataPatch({
                  title: metaTitleInput,
                  artist: metaArtistInput,
                  album: metaAlbumInput
                })
                setSavingAudioMeta(true)
                try {
                  if (await onUpdateAudioMetadata(detail.id, clean) !== false) setEditingAudioMeta(false)
                } finally {
                  setSavingAudioMeta(false)
                }
              }
              return (
                <div className="cs-inspector-audio-meta-card" data-inspector-audio-meta="true">
                  {!editingAudioMeta ? (
                    <div className="cs-inspector-audio-meta-view">
                      <div className="cs-inspector-audio-meta-text">
                        <span className="cs-inspector-audio-meta-title" title={info.title}>{info.title}</span>
                        <span className="cs-inspector-audio-meta-sub" title={subtitle}>{subtitle}</span>
                      </div>
                      {onUpdateAudioMetadata && (
                        <button
                          type="button"
                          className="cs-inspector-micro-btn"
                          data-inspector-edit-audio-meta="true"
                          title={ui("编辑歌曲信息（歌名 / 歌手 / 专辑）")}
                          aria-label={ui("编辑歌曲信息")}
                          onClick={beginEdit}
                        >
                          <Pencil size={12} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="cs-inspector-audio-meta-form" data-inspector-audio-meta-form="true">
                      <div className="cs-inspector-audio-meta-form-head">
                        <span>{ui("编辑歌曲信息")}</span>
                      </div>
                      <label className="cs-inspector-audio-field">
                        <span>{ui("歌名")}</span>
                        <input
                          type="text"
                          value={metaTitleInput}
                          onChange={e => setMetaTitleInput(e.target.value)}
                          placeholder={ui("输入歌名")}
                          onKeyDown={e => { if (e.key === 'Enter') void submitEdit(); if (e.key === 'Escape') setEditingAudioMeta(false) }}
                        />
                      </label>
                      <label className="cs-inspector-audio-field">
                        <span>{ui("歌手")}</span>
                        <input
                          type="text"
                          value={metaArtistInput}
                          onChange={e => setMetaArtistInput(e.target.value)}
                          placeholder={ui("如：周杰伦")}
                          onKeyDown={e => { if (e.key === 'Enter') void submitEdit(); if (e.key === 'Escape') setEditingAudioMeta(false) }}
                        />
                      </label>
                      <label className="cs-inspector-audio-field">
                        <span>{ui("专辑")}</span>
                        <input
                          type="text"
                          value={metaAlbumInput}
                          onChange={e => setMetaAlbumInput(e.target.value)}
                          placeholder={ui("如：叶惠美")}
                          onKeyDown={e => { if (e.key === 'Enter') void submitEdit(); if (e.key === 'Escape') setEditingAudioMeta(false) }}
                        />
                      </label>
                      <div className="cs-inspector-audio-meta-actions">
                        <button
                          type="button"
                          className="cs-mini-action"
                          onClick={() => setEditingAudioMeta(false)}
                          disabled={savingAudioMeta}
                        >
                          {ui("取消")}
                        </button>
                        <button
                          type="button"
                          className="cs-mini-action is-primary"
                          data-inspector-save-audio-meta="true"
                          onClick={() => void submitEdit()}
                          disabled={savingAudioMeta}
                        >
                          {savingAudioMeta ? ui("保存中…") : ui("保存")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Single-row 6 refined circular color orbs */}
            {palette.length > 0 && (
              <div className="cs-palette-orbs" role="group" aria-label={ui("灵感主色")}>
                {palette.slice(0, 6).map((hex, i) => {
                  const upper = hex.toUpperCase()
                  return (
                    <button
                      key={`${hex}-${i}`}
                      type="button"
                      className="cs-palette-orb"
                      style={{ backgroundColor: hex }}
                      data-tip={ui("{} · 点击复制", upper)}
                      aria-label={ui("复制主色 {}", upper)}
                      onClick={() => onCopy(upper, ui("主色 {}", upper))}
                    />
                  )
                })}
              </div>
            )}

            {showImageTools&&imageActions&&assistOpen&&open&&<ImageAssistant key={imageKey}
              detail={detail} actions={imageActions} palette={palette} onCopy={onCopy}
              note={note} people={annotations?.rows}/>}
            {onUpdateNote&&<ImageAnnotations key={detail.id+':'+(imageActions?.revision??0)} note={note} onNote={onUpdateNote}
              rows={detail.kind==='image'?annotations?.rows:undefined} onRows={annotations?.onRows}
              save={annotations?.save??'idle'} retry={annotations?.retry??(()=>{})}/>}
            {/* ComfyUI parameters: strictly hidden (0px) when no ComfyUI metadata exists */}
            <ComfyParamsPanel
              detail={detail}
              analysis={analysis}
              analysisLoading={analysisLoading}
              analysisError={analysisError}
              hideWhenEmpty
              onCopy={onCopy}
              onFilterLora={onFilterLora}
            />

            {/* Lightweight translucent tag chips with inline + trigger */}
            <div className="cs-inspector-tags-row">
              {detail.tags.map(t => (
                <span className="cs-tag-chip" key={t}>{t}</span>
              ))}
              <button
                type="button"
                className="cs-tag-add-chip"
                title={detail.tags.length ? ui("编辑标签") : ui("添加标签")}
                onClick={onEditTags}
              >
                <Plus size={11} />
                {detail.tags.length === 0 && <span>{ui("标签")}</span>}
              </button>
            </div>

            {/* Compact single-line micro typography metadata + clickable date filter */}
            {(() => {
              const timeInfo = resolveAssetTimeInfo(detail)
              const ext = detail.extension.replace('.', '').toUpperCase()
              const isDateActive = Boolean(timeInfo && activeDateFilter === timeInfo.ym)
              const sourceLabel = timeInfo?.source === 'exif'
                ? ui("拍摄时间")
                : timeInfo?.source === 'indexed'
                  ? ui("入库时间")
                  : ui("修改时间")
              return (
                <div className="cs-inspector-micro-meta cs-num">
                  {detail.width && detail.height ? (
                    <>
                      <span>{detail.width} × {detail.height}</span>
                      <span className="cs-meta-dot">·</span>
                    </>
                  ) : null}
                  <span>{formatBytes(detail.sizeBytes)}</span>
                  <span className="cs-meta-dot">·</span>
                  <span>{ext}</span>
                  {timeInfo && (
                    <>
                      <span className="cs-meta-dot">·</span>
                      <button
                        type="button"
                        className={`cs-meta-date-btn ${isDateActive ? 'active' : ''}`}
                        title={`${sourceLabel}：${timeInfo.fullDateTime}\n${isDateActive ? ui("点击取消时间筛选") : ui("点击按 {} 筛选画廊", timeInfo.labelYm)}`}
                        onClick={() => onFilterByDate?.(timeInfo.ym, timeInfo.labelYm)}
                      >
                        {timeInfo.shortDate}
                      </button>
                    </>
                  )}
                </div>
              )
            })()}

          </div>

          {detail.workflowJson && hasComfyInfo(detail, analysis) && (
            <div className="cs-inspector-footer">
              <button className="cs-ghost-btn" style={{ justifyContent: 'center' }} disabled={!detail.workflowJson} onClick={onSaveWorkflow}>
                <FileJson size={13} />{ui("保存工作流")}
              </button>
              <button className="cs-ghost-btn" style={{ justifyContent: 'center' }} disabled={!detail.workflowJson}
                onClick={() => detail.workflowJson && onCopy(detail.workflowJson, ui("工作流 JSON"))}>
                <Copy size={13} />{ui("复制工作流")}
              </button>
            </div>
          )}
        </>
      )}
      {backdropImage && (
        <div className="cs-drawer-static-blur" aria-hidden="true">
          <div className="cs-drawer-static-blur-img" style={{ backgroundImage: backdropImage }} />
        </div>
      )}
    </aside>
  )
})
