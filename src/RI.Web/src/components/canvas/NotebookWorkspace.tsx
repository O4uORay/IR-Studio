import { toHdMediaUrl } from '../../utils/colorAndMedia'
import { NotePaper, noteText } from './NotePaper'
import { notebookCategoryLabel } from '../../utils/uiLanguage'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { nearestSlot } from '../../utils/notebookGrid'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlarmClock,
  ArrowDownUp,
  ArrowLeft,
  Bell,
  BookOpen,
  Calendar,
  Check,
  Eye,
  GripVertical,
  ListChecks,
  ListTodo,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
  X
} from 'lucide-react'
import type { Asset, FolderNode, SubfolderNode } from '../../types'
import type { CategoryAlbum } from '../../utils/categoryAlbums'
import { pickAlarmSound, pickNotebookRefImages } from '../../bridge'
import { createCardTiltController, type CardTiltController } from '../../utils/cardTilt3d'
import { safeGetJson, safeSetJson } from '../../utils/safeStorage'
import {
  formatAlarmDateTime,
  getNearestNoteAlarm,
  getNotebookImageRefKey,
  type NotebookAlarm,
  type NotebookAlarmRepeat,
  type NotebookImageRef,
  type NotebookNote
} from '../../utils/notebookModel'
import {
  extractTodoCandidates,
  formatNotebookProse,
  stripMarkdownToPlainSummary,
  type TodoExtractScope
} from '../../utils/notebookTextFormatter'
import {
  extractNoteDateAnchors,
  findNoteKeywordMatches,
  groupDateAnchorsByDate,
  splitContentLinesWithOffsets,
  splitTextWithKeywordHighlights,
  type NoteDateAnchor,
  type NoteKeywordMatch
} from '../../utils/notebookNavigation'
import { notebookStore } from '../../utils/notebookStore'
import { PortalPopover } from './PortalPopover'
import { NotebookAssetPickerModal } from './NotebookAssetPickerModal'
import { NotebookAlarmPicker } from './NotebookAlarmPicker'
import { NotebookDateJumpPopover } from './NotebookDateJumpPopover'
import { NoteProjects } from './NotebookProjects'
import { NotebookFindBar } from './NotebookFindBar'
import '../../styles/notebook-workspace.css'

type AlarmEditorTarget =
  | { kind: 'note'; noteId: string }
  | { kind: 'todo'; noteId: string; todoId: string }

type WallSortMode = 'manual' | 'updated' | 'title'

type NotebookContextMenuState =
  | { kind: 'wall'; x: number; y: number }
  | { kind: 'note'; x: number; y: number; note: NotebookNote }

const ASIDE_WIDTH_STORAGE_KEY = 'ir-studio-notebook-aside-width-v2'
const ASIDE_MIN_WIDTH = 280
const ASIDE_MAX_WIDTH = 460
const DRAG_THRESHOLD_PX = 6

const SPINE_PALETTE = ['#6f9c84', '#c9935a', '#7494b8', '#c4837a', '#9684b5']

function clampAsideWidth(width: number): number {
  return Math.round(Math.min(ASIDE_MAX_WIDTH, Math.max(ASIDE_MIN_WIDTH, width)))
}

function readPersistedAsideWidth(): number | null {
  const saved = safeGetJson<unknown>(ASIDE_WIDTH_STORAGE_KEY, null)
  if (typeof saved === 'number' && Number.isFinite(saved) && saved >= ASIDE_MIN_WIDTH && saved <= ASIDE_MAX_WIDTH) {
    return Math.round(saved)
  }
  return null
}

function formatShortTime(epochMs: number): string {
  const d = new Date(epochMs)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

/**
 * Measure exact wrapped vertical pixel offset of [start, end) inside a <textarea>
 * using a same-width, same-typography offscreen mirror (never coarse line-count estimation).
 */
function measureTextareaRangeOffset(
  textarea: HTMLTextAreaElement,
  start: number,
  end: number
): { top: number; height: number; left:number; right:number } {
  const cs = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  const st = mirror.style
  st.position = 'fixed'
  st.top = '-99999px'
  st.left = '-99999px'
  st.visibility = 'hidden'
  st.pointerEvents = 'none'
  st.boxSizing = cs.boxSizing
  // Match exact inner wrapping width (clientWidth excludes the vertical scrollbar)
  const borderLeft = parseFloat(cs.borderLeftWidth) || 0
  const borderRight = parseFloat(cs.borderRightWidth) || 0
  st.width = `${Math.max(1, textarea.clientWidth + (cs.boxSizing === 'border-box' ? borderLeft + borderRight : 0))}px`
  st.fontFamily = cs.fontFamily
  st.fontSize = cs.fontSize
  st.fontWeight = cs.fontWeight
  st.fontStyle = cs.fontStyle
  st.lineHeight = cs.lineHeight
  st.letterSpacing = cs.letterSpacing
  st.wordSpacing = cs.wordSpacing
  st.textIndent = cs.textIndent
  st.textTransform = cs.textTransform
  st.paddingTop = cs.paddingTop
  st.paddingRight = cs.paddingRight
  st.paddingBottom = cs.paddingBottom
  st.paddingLeft = cs.paddingLeft
  st.borderTopWidth = cs.borderTopWidth
  st.borderRightWidth = cs.borderRightWidth
  st.borderBottomWidth = cs.borderBottomWidth
  st.borderLeftWidth = cs.borderLeftWidth
  st.borderStyle = 'solid'
  st.whiteSpace = 'pre-wrap'
  st.overflowWrap = 'break-word'
  st.wordBreak = cs.wordBreak
  st.tabSize = cs.tabSize

  const text = textarea.value
  const safeStart = Math.max(0, Math.min(text.length, start))
  const safeEnd = Math.max(safeStart, Math.min(text.length, end))
  mirror.appendChild(document.createTextNode(text.slice(0, safeStart)))
  const marker = document.createElement('span')
  marker.textContent = text.slice(safeStart, safeEnd) || '\u200b'
  mirror.appendChild(marker)
  mirror.appendChild(document.createTextNode(text.slice(safeEnd) + '\n'))

  document.body.appendChild(mirror)
  const top = marker.offsetTop
  const height = marker.offsetHeight || parseFloat(cs.lineHeight) || 24
  const box = marker.getBoundingClientRect()
  const left = box.left - mirror.getBoundingClientRect().left
  mirror.remove()
  return { top, height, left, right:left+box.width }
}

function renderHighlightedSegments(
  text: string,
  displayStartOffset: number,
  matches: readonly NoteKeywordMatch[],
  activeMatchIndex: number
) {
  if (!matches.length) return text
  const segs = splitTextWithKeywordHighlights(text, displayStartOffset, matches, activeMatchIndex)
  if (segs.length === 1 && segs[0].matchIndex === null) return text
  return segs.map((seg, i) =>
    seg.matchIndex === null ? (
      <span key={i}>{seg.text}</span>
    ) : (
      <mark
        key={`m-${seg.matchIndex}-${i}`}
        className={`cs-nb-find-mark ${seg.isActive ? 'is-active' : ''}`}
        data-notebook-find-match={seg.matchIndex}
        data-active={seg.isActive ? 'true' : undefined}
      >
        {seg.text}
      </mark>
    )
  )
}

function renderTextareaBackdropContent(
  content: string,
  matches: readonly NoteKeywordMatch[],
  activeMatchIndex: number,
  pulseRange: { start: number; end: number } | null
) {
  const ranges: Array<{ start: number; end: number; kind: 'match' | 'active' | 'pulse'; key: string }> = []
  if (matches.length > 0) {
    for (const m of matches) {
      ranges.push({
        start: m.start,
        end: m.end,
        kind: m.index === activeMatchIndex ? 'active' : 'match',
        key: `m-${m.index}`
      })
    }
  } else if (pulseRange && pulseRange.end > pulseRange.start) {
    ranges.push({ start: pulseRange.start, end: pulseRange.end, kind: 'pulse', key: 'pulse' })
  }
  if (ranges.length === 0) return content

  const nodes: ReactNode[] = []
  let cursor = 0
  for (const r of ranges) {
    const s = Math.max(cursor, Math.min(content.length, r.start))
    const e = Math.max(s, Math.min(content.length, r.end))
    if (s > cursor) nodes.push(content.slice(cursor, s))
    if (e > s) {
      const cls = r.kind === 'active'
        ? 'cs-nb-mirror-mark is-active'
        : r.kind === 'pulse'
          ? 'cs-nb-mirror-mark is-pulse'
          : 'cs-nb-mirror-mark'
      nodes.push(
        <mark
          key={r.key}
          className={cls}
          data-notebook-edit-highlight={r.kind}
        >
          {content.slice(s, e)}
        </mark>
      )
      cursor = e
    }
  }
  if (cursor < content.length) nodes.push(content.slice(cursor))
  nodes.push('\n')
  return nodes
}

function renderCleanProsePreview(
  content: string,
  matches: readonly NoteKeywordMatch[],
  activeMatchIndex: number,
  pulseLineIndex: number | null
) {
  const lines = splitContentLinesWithOffsets(content)
  const hasAnyText = lines.some(l => l.text.trim().length > 0)
  if (!hasAnyText) {
    return <p className="cs-nb-preview-p" style={{ opacity: 0.45 }}>{ui("暂无正文内容，切回「编辑」即可开始书写。")}</p>
  }
  return lines.map(line => {
    const raw = line.text
    const trimmed = raw.trim()
    const leadSpaces = raw.length - raw.trimStart().length
    const isPulsing = pulseLineIndex === line.lineIndex
    const pulseCls = isPulsing ? ' cs-nb-line-pulse' : ''
    if (!trimmed) return <div key={line.lineIndex} data-note-line={line.lineIndex} style={{ height: 4 }} />

    const headingPrefix = /^#{1,3}\s+/.exec(trimmed)
    if (headingPrefix || /^(?:【.+】$|▌|▸ )/.test(trimmed)) {
      const stripLen = headingPrefix ? headingPrefix[0].length : 0
      const text = trimmed.slice(stripLen)
      const offset = line.start + leadSpaces + stripLen
      return (
        <h3 key={line.lineIndex} data-note-line={line.lineIndex} className={`cs-nb-preview-h${pulseCls}`}>
          {renderHighlightedSegments(text, offset, matches, activeMatchIndex)}
        </h3>
      )
    }
    if (trimmed.startsWith('> ')) {
      const text = trimmed.slice(2)
      const offset = line.start + leadSpaces + 2
      return (
        <blockquote key={line.lineIndex} data-note-line={line.lineIndex} className={`cs-nb-preview-quote${pulseCls}`}>
          {renderHighlightedSegments(text, offset, matches, activeMatchIndex)}
        </blockquote>
      )
    }
    const bulletPrefix = /^[-*•]\s+/.exec(trimmed)
    if (bulletPrefix) {
      const text = trimmed.slice(bulletPrefix[0].length)
      const offset = line.start + leadSpaces + bulletPrefix[0].length
      return (
        <div key={line.lineIndex} data-note-line={line.lineIndex} className={`cs-nb-preview-bullet${pulseCls}`}>
          <span>{renderHighlightedSegments(text, offset, matches, activeMatchIndex)}</span>
        </div>
      )
    }
    return (
      <p key={line.lineIndex} data-note-line={line.lineIndex} className={`cs-nb-preview-p${pulseCls}`}>
        {renderHighlightedSegments(raw, line.start, matches, activeMatchIndex)}
      </p>
    )
  })
}

const EMPTY_SUBFOLDERS: readonly SubfolderNode[] = []

export function NotebookWorkspace({
  imageAssets,
  folders,
  subfolders = EMPTY_SUBFOLDERS,
  categoryAlbums,
  recentAssetPaths,
  assetNotes,
  selectedGalleryAsset,
  onShowToast
}: {
  imageAssets: readonly Asset[]
  folders: readonly FolderNode[]
  subfolders?: readonly SubfolderNode[]
  categoryAlbums: readonly CategoryAlbum[]
  recentAssetPaths?: ReadonlySet<string>
  assetNotes?: Readonly<Record<string, string>>
  selectedGalleryAsset?: Asset | null
  onPreviewAsset: (asset: Asset) => void
  onShowToast: (msg: string) => void
}) {
  useUiLocale()

  const snap = useSyncExternalStore(notebookStore.subscribe, notebookStore.getSnapshot)
  const [newTodoText, setNewTodoText] = useState('')
  const [soundPopoverOpen, setSoundPopoverOpen] = useState(false)
  // Left note index rail collapsed by default so writing + wider right aside have ample room
  const [railOpen, setRailOpen] = useState(false)
  const [asideOpen, setAsideOpen] = useState(true)
  const [asideWidthPx, setAsideWidthPx] = useState<number | null>(() => readPersistedAsideWidth())
  const [resizingAside, setResizingAside] = useState(false)
  const [bodyMode, setBodyMode] = useState<'edit' | 'preview'>('edit')
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved')

  // Outer loose-leaf card wall filters (manual order by default)
  const [wallScopeAll, setWallScopeAll] = useState(false)
  const [wallQuery, setWallQuery] = useState('')
  const [wallAlarmOnly, setWallAlarmOnly] = useState(false)
  const [wallSort, setWallSort] = useState<WallSortMode>('manual')

  // Card wall drag-to-reorder state (geometry hit-testing + floating ghost preview)
  const [dragState, setDragState] = useState<{
    draggingId: string
    previewIds: string[]
    ghostX: number
    ghostY: number
    ghostWidth: number
    ghostHeight: number
  } | null>(null)
  const suppressClickRef = useRef(false)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  const cardGridRef = useRef<HTMLDivElement>(null)

  // Context menu, frosted delete confirm modal, rename modal, external image lightbox
  const [contextMenu, setContextMenu] = useState<NotebookContextMenuState | null>(null)
  const [deleteConfirmNote, setDeleteConfirmNote] = useState<NotebookNote | null>(null)
  const [renameNoteModal, setRenameNoteModal] = useState<{ note: NotebookNote; draft: string } | null>(null)
  const [lightboxImage, setLightboxImage] = useState<{ name: string; url: string; path: string } | null>(null)

  // Full-size centered reference image picker modal
  const [pickerModalOpen, setPickerModalOpen] = useState(false)

  // One-click format undo buffer & smart todo extraction popover
  const [undoFormat, setUndoFormat] = useState<{ noteId: string; previousContent: string } | null>(null)
  const [extractOpen, setExtractOpen] = useState(false)
  const [extractScope, setExtractScope] = useState<TodoExtractScope>('core')
  const [extractSelectedKeys, setExtractSelectedKeys] = useState<Set<string>>(() => new Set())

  // Date jump popover & Ctrl+F in-note keyword search state
  const [dateJumpOpen, setDateJumpOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findActiveIndex, setFindActiveIndex] = useState(0)
  const [findFocusToken, setFindFocusToken] = useState(0)
  const [pulseLineIndex, setPulseLineIndex] = useState<number | null>(null)
  const [pulseRange, setPulseRange] = useState<{ start: number; end: number } | null>(null)
  const [textareaClientWidth, setTextareaClientWidth] = useState<number | null>(null)

  // Alarm picker popover state (top-layer PortalPopover, immune to narrow aside clipping)
  const [alarmEditor, setAlarmEditor] = useState<{
    target: AlarmEditorTarget
    anchorEl: HTMLElement
    initialTriggerAt: number
    initialRepeat: NotebookAlarmRepeat
    hasExisting: boolean
    title: string
  } | null>(null)

  const soundBtnRef = useRef<HTMLButtonElement>(null)
  const extractBtnRef = useRef<HTMLButtonElement>(null)
  const dateJumpBtnRef = useRef<HTMLButtonElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  const tiltRef = useRef<CardTiltController | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const pulseTimerRef = useRef<number | null>(null)

  useEffect(() => {
    tiltRef.current = createCardTiltController()
    return () => {
      tiltRef.current?.dispose()
      tiltRef.current = null
      dragCleanupRef.current?.()
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    }
  }, [])

  // Sync wallScopeAll back to active category when user switches category from left sidebar
  useEffect(() => {
    setWallScopeAll(false)
    setDateJumpOpen(false)
    setFindOpen(false)
    setFindQuery('')
    setFindActiveIndex(0)
    setPulseLineIndex(null)
    setPulseRange(null)
  }, [snap.selectedCategoryId])

  // Clear note-local transient drawers when switching notes
  useEffect(() => {
    setAlarmEditor(null)
    setExtractOpen(false)
    setDateJumpOpen(false)
    setFindOpen(false)
    setFindQuery('')
    setFindActiveIndex(0)
    setPulseLineIndex(null)
    setPulseRange(null)
    setUndoFormat(null)
    setContextMenu(null)
  }, [snap.selectedNoteId])

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setContextMenu(null)
      }
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [contextMenu])

  // Escape key cancels delete confirm modal, rename modal, or external image lightbox
  useEffect(() => {
    if (!deleteConfirmNote && !renameNoteModal && !lightboxImage) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (lightboxImage) setLightboxImage(null)
      else if (deleteConfirmNote) setDeleteConfirmNote(null)
      else if (renameNoteModal) setRenameNoteModal(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [deleteConfirmNote, renameNoteModal, lightboxImage])

  const pulseSavedIndicator = () => {
    setSaveState('saving')
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      setSaveState('saved')
      saveTimerRef.current = null
    }, 360)
  }

  const activeCategory = snap.state.categories.find(c => c.id === snap.selectedCategoryId) ?? snap.state.categories[0]

  const categoryColorMap = useMemo(() => {
    const map = new Map<string, string>()
    snap.state.categories.forEach((cat, idx) => {
      map.set(cat.id, SPINE_PALETTE[idx % SPINE_PALETTE.length])
    })
    return map
  }, [snap.state.categories])

  // Left index rail follows exact manual order (first note stays #01, new notes append to bottom)
  const categoryNotes = useMemo(() => {
    return snap.state.notes
      .filter(n => n.categoryId === activeCategory.id)
      .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.createdAt - b.createdAt))
  }, [snap.state.notes, activeCategory.id])

  const activeNote = useMemo(
    () => (snap.selectedNoteId ? snap.state.notes.find(n => n.id === snap.selectedNoteId) ?? null : null),
    [snap.state.notes, snap.selectedNoteId]
  )

  // Date anchors & Ctrl+F keyword matches for the active note
  const noteDateAnchors = useMemo(
    () => (activeNote ? extractNoteDateAnchors(activeNote.content) : []),
    [activeNote?.content]
  )
  const noteDateGroups = useMemo(
    () => groupDateAnchorsByDate(noteDateAnchors),
    [noteDateAnchors]
  )
  const findMatches = useMemo(
    () => (activeNote && findOpen ? findNoteKeywordMatches(activeNote.content, findQuery) : []),
    [activeNote?.content, findOpen, findQuery]
  )
  const safeFindActiveIndex = findMatches.length > 0 ? Math.min(findActiveIndex, findMatches.length - 1) : 0

  useEffect(() => {
    setFindActiveIndex(0)
  }, [findQuery, activeNote?.id])

  const syncBackdropScroll = useCallback(() => {
    const ta = textareaRef.current
    const bd = backdropRef.current
    if (ta && bd) {
      bd.scrollTop = ta.scrollTop
    }
  }, [])

  // Keep edit-mode mirror highlight backdrop aligned with exact textarea clientWidth
  useLayoutEffect(() => {
    if (!activeNote || bodyMode !== 'edit') return
    const ta = textareaRef.current
    if (!ta) return
    const updateWidth = () => {
      setTextareaClientWidth(ta.clientWidth)
      syncBackdropScroll()
    }
    updateWidth()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateWidth)
    ro.observe(ta)
    return () => ro.disconnect()
  }, [activeNote?.id, bodyMode, asideOpen, asideWidthPx, railOpen, syncBackdropScroll])

  const triggerRangePulse = useCallback((lineIndex: number, range: { start: number; end: number }) => {
    setPulseLineIndex(lineIndex)
    setPulseRange(range)
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    pulseTimerRef.current = window.setTimeout(() => {
      setPulseLineIndex(null)
      setPulseRange(null)
      pulseTimerRef.current = null
    }, 1250)
  }, [])

  const scrollToRange = useCallback((
    start: number,
    end: number,
    lineIndex: number,
    options: { focusTextarea: boolean; smooth: boolean; matchIndex?: number }
  ) => {
    if (bodyMode === 'edit') {
      const ta = textareaRef.current
      if (!ta) return
      const { top, height } = measureTextareaRangeOffset(ta, start, end)
      const viewport = ta.closest<HTMLElement>('.nb-sheet-scroll.has-pieces') ?? ta
      const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      const targetTop = Math.max(0, Math.min(maxScroll, Math.round(top - Math.max(0, (viewport.clientHeight - height) / 2))))
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      if (options.smooth && !reducedMotion && typeof viewport.scrollTo === 'function') {
        viewport.scrollTo({ top: targetTop, behavior: 'smooth' })
      } else {
        viewport.scrollTop = targetTop
      }
      if (options.focusTextarea) {
        ta.focus({ preventScroll: true })
      }
      try {
        ta.setSelectionRange(start, end)
      } catch {
        // Ignore selection errors on detached inputs
      }
      if (backdropRef.current) {
        backdropRef.current.scrollTop = ta.scrollTop
      }
      window.requestAnimationFrame(syncBackdropScroll)
      return
    }

    // Preview mode: scroll highlighted <mark> or target [data-note-line] smoothly to center
    const container = previewRef.current
    if (!container) return
    const targetEl = (options.matchIndex !== undefined
      ? container.querySelector<HTMLElement>(`[data-notebook-find-match="${options.matchIndex}"]`)
      : null) ?? container.querySelector<HTMLElement>(`[data-note-line="${lineIndex}"]`)
    if (!targetEl) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    targetEl.scrollIntoView({
      block: 'center',
      behavior: options.smooth && !reducedMotion ? 'smooth' : 'auto'
    })
  }, [bodyMode, syncBackdropScroll])

  const handleSelectDateAnchor = useCallback((anchor: NoteDateAnchor) => {
    setDateJumpOpen(false)
    triggerRangePulse(anchor.lineIndex, { start: anchor.start, end: anchor.end })
    window.requestAnimationFrame(() => {
      scrollToRange(anchor.start, anchor.end, anchor.lineIndex, {
        focusTextarea: true,
        smooth: true
      })
    })
  }, [scrollToRange, triggerRangePulse])

  const openFindBar = useCallback((prefillSelection = false) => {
    if (!activeNote) return
    if (prefillSelection) {
      let selected = ''
      if (bodyMode === 'edit' && textareaRef.current) {
        const ta = textareaRef.current
        if (ta.selectionEnd > ta.selectionStart) {
          selected = ta.value.slice(ta.selectionStart, ta.selectionEnd)
        }
      } else {
        selected = window.getSelection()?.toString() ?? ''
      }
      const trimmed = selected.trim()
      if (trimmed.length > 0 && trimmed.length <= 60 && !trimmed.includes('\n')) {
        setFindQuery(trimmed)
      }
    }
    setFindOpen(true)
    setFindFocusToken(t => t + 1)
  }, [activeNote, bodyMode])

  const closeFindBar = useCallback(() => {
    const activeMatch = findMatches[safeFindActiveIndex]
    setFindOpen(false)
    if (bodyMode === 'edit' && textareaRef.current && activeMatch) {
      const ta = textareaRef.current
      window.requestAnimationFrame(() => {
        ta.focus({ preventScroll: true })
        try {
          ta.setSelectionRange(activeMatch.start, activeMatch.end)
        } catch {
          // Ignore
        }
      })
    }
  }, [bodyMode, findMatches, safeFindActiveIndex])

  const stepFindMatch = useCallback((delta: 1 | -1) => {
    if (findMatches.length === 0) return
    setFindActiveIndex(prev => {
      const base = prev < findMatches.length ? prev : 0
      return (base + delta + findMatches.length) % findMatches.length
    })
  }, [findMatches.length])

  // Auto-scroll to active search match whenever query, match index, or edit/preview mode changes
  useEffect(() => {
    if (!findOpen || findMatches.length === 0) return
    const match = findMatches[safeFindActiveIndex]
    if (!match) return
    const raf = window.requestAnimationFrame(() => {
      scrollToRange(match.start, match.end, match.lineIndex, {
        focusTextarea: false,
        smooth: bodyMode === 'preview',
        matchIndex: match.index
      })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [findOpen, findMatches, safeFindActiveIndex, bodyMode, scrollToRange])

  // Intercept Ctrl+F / Cmd+F strictly while inside an open note (never hijacks gallery shortcuts)
  useEffect(() => {
    if (!activeNote || deleteConfirmNote || renameNoteModal || lightboxImage || pickerModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopPropagation()
        openFindBar(true)
        return
      }
      if (e.key === 'Escape' && findOpen) {
        e.preventDefault()
        e.stopPropagation()
        closeFindBar()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [activeNote, deleteConfirmNote, renameNoteModal, lightboxImage, pickerModalOpen, findOpen, openFindBar, closeFindBar])

  const wallNotes = useMemo(() => {
    let list = wallScopeAll
      ? [...snap.state.notes]
      : snap.state.notes.filter(n => n.categoryId === activeCategory.id)

    if (wallAlarmOnly) {
      list = list.filter(n => n.unreadAlert || getNearestNoteAlarm(n) !== null)
    }

    const q = wallQuery.trim().toLowerCase()
    if (q) {
      list = list.filter(n =>
        n.title.toLowerCase().includes(q)
        || noteText(n).toLowerCase().includes(q)
        || n.todos.some(t => t.text.toLowerCase().includes(q))
      )
    }

    list.sort((a, b) => {
      if (wallSort === 'manual') {
        if (a.order !== b.order) return a.order - b.order
        return a.createdAt - b.createdAt
      }
      if (wallSort === 'title') {
        const ta = (a.title.trim() || ui("未命名笔记")).toLowerCase()
        const tb = (b.title.trim() || ui("未命名笔记")).toLowerCase()
        const cmp = ta.localeCompare(tb, 'zh-Hans-CN')
        if (cmp !== 0) return cmp
        return a.order - b.order
      }
      // 'updated'
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt
      return a.order - b.order
    })
    return list
  }, [snap.state.notes, wallScopeAll, activeCategory.id, wallAlarmOnly, wallQuery, wallSort])

  const displayedWallNotes = useMemo(() => {
    if (!dragState) return wallNotes
    const byId = new Map(wallNotes.map(n => [n.id, n]))
    const ordered: NotebookNote[] = []
    for (const id of dragState.previewIds) {
      const found = byId.get(id)
      if (found) {
        ordered.push(found)
        byId.delete(id)
      }
    }
    for (const rest of byId.values()) ordered.push(rest)
    return ordered
  }, [wallNotes, dragState])

  const canDragReorder = wallSort === 'manual' && !wallQuery.trim() && !wallAlarmOnly && wallNotes.length > 1

  const extractCandidates = useMemo(() => {
    if (!activeNote || !extractOpen) return []
    return extractTodoCandidates(activeNote.content, activeNote.todos, extractScope)
  }, [activeNote, extractOpen, extractScope])

  useEffect(() => {
    if (!extractOpen) return
    setExtractSelectedKeys(new Set(extractCandidates.filter(c => !c.alreadyExists).map(c => c.key)))
  }, [extractOpen, extractCandidates])

  const existingImageIdSet = useMemo(
    () => new Set((activeNote?.images ?? []).map(i => i.assetId).filter((id): id is number => typeof id === 'number' && id > 0)),
    [activeNote?.images]
  )

  const handleConfirmDeleteNote = () => {
    if (!deleteConfirmNote) return
    const target = deleteConfirmNote
    setDeleteConfirmNote(null)
    notebookStore.deleteNote(target.id)
    onShowToast(ui("已删除笔记「{}」", target.title.trim() || '未命名笔记'))
  }

  const handleSubmitRenameNote = () => {
    if (!renameNoteModal) return
    const { note, draft } = renameNoteModal
    notebookStore.updateNote(note.id, { title: draft.trim().slice(0, 140) })
    setRenameNoteModal(null)
    pulseSavedIndicator()
    onShowToast(ui("已更新笔记标题"))
  }

  const handleWallContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-notebook-card-slot]')) return
    e.preventDefault()
    setContextMenu({ kind: 'wall', x: e.clientX, y: e.clientY })
  }

  const handleCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, noteId: string) => {
    if (!canDragReorder || e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-card-no-drag="true"]')) return

    const cardEl = e.currentTarget
    const cardRect = cardEl.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    const offsetX = startX - cardRect.left
    const offsetY = startY - cardRect.top
    const pointerId = e.pointerId
    const initialIds = wallNotes.map(n => n.id)
    let currentIds = initialIds
    let started = false
    let lastSwapOverId = ''
    let lastSwapAt = 0

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('blur', onCancel)
      dragCleanupRef.current = null
    }

    const pickTargetSlotId = (x:number,y:number) => cardGridRef.current ? nearestSlot(cardGridRef.current,noteId,x,y) : null

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY)
      if (!started) {
        if (dist < DRAG_THRESHOLD_PX) return
        started = true
        suppressClickRef.current = true
        tiltRef.current?.reset(true)
      }
      const ghostX = ev.clientX - offsetX
      const ghostY = ev.clientY - offsetY
      const overId = pickTargetSlotId(ev.clientX, ev.clientY)
      const now = performance.now()
      if (overId && overId !== noteId && !(overId === lastSwapOverId && now - lastSwapAt < 110)) {
        const fromIdx = currentIds.indexOf(noteId)
        const toIdx = currentIds.indexOf(overId)
        if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
          const next = [...currentIds]
          next.splice(fromIdx, 1)
          next.splice(toIdx, 0, noteId)
          currentIds = next
          lastSwapOverId = overId
          lastSwapAt = now
        }
      }
      setDragState({
        draggingId: noteId,
        previewIds: currentIds,
        ghostX,
        ghostY,
        ghostWidth: cardRect.width,
        ghostHeight: cardRect.height
      })
    }

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      cleanup()
      if (started) {
        const changed = currentIds.some((id, idx) => id !== initialIds[idx])
        setDragState(null)
        if (changed) {
          notebookStore.reorderNotes(currentIds)
          onShowToast(ui("已保存新的笔记顺序"))
        }
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 60)
      }
    }

    const onCancel = () => {
      cleanup()
      if (started) {
        setDragState(null)
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 60)
      }
    }

    dragCleanupRef.current?.()
    dragCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('blur', onCancel)
  }

  const handleAsideResizerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !asideRef.current) return
    e.preventDefault()
    const startX = e.clientX
    const startWidth = asideRef.current.getBoundingClientRect().width
    let latestWidth = clampAsideWidth(startWidth)
    setResizingAside(true)

    const onMove = (ev: PointerEvent) => {
      latestWidth = clampAsideWidth(startWidth - (ev.clientX - startX))
      setAsideWidthPx(latestWidth)
    }

    const onEnd = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      setResizingAside(false)
      safeSetJson(ASIDE_WIDTH_STORAGE_KEY, latestWidth)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  const handleResetAsideWidth = () => {
    setAsideWidthPx(null)
    safeSetJson(ASIDE_WIDTH_STORAGE_KEY, null)
  }

  const insertRefs=useRef<((refs:NotebookImageRef[])=>void)|null>(null)
  const handlePickLocalComputerImages = async (): Promise<boolean> => {
    const insert=insertRefs.current
    try {
      const picked=await pickNotebookRefImages()
      if(!picked?.length||!insert||insert!==insertRefs.current)return false
      insert(picked.map(item=>({...item,external:true})))
      return true
    } catch(err){onShowToast(String(err));return false}
  }

  const openAlarmEditor = (
    target: AlarmEditorTarget,
    anchorEl: HTMLElement,
    existing?: NotebookAlarm
  ) => {
    const defaultMs = existing?.triggerAt && existing.triggerAt > Date.now()
      ? existing.triggerAt
      : Date.now() + 15 * 60 * 1000
    setAlarmEditor({
      target,
      anchorEl,
      initialTriggerAt: defaultMs,
      initialRepeat: existing?.repeat ?? 'none',
      hasExisting: Boolean(existing?.enabled),
      title: target.kind === 'note' ? ui("笔记定时提醒") : ui("待办定时提醒")
    })
  }

  const handleConfirmAlarm = (triggerAt: number, repeat: NotebookAlarmRepeat) => {
    if (!alarmEditor) return
    const nextAlarm: NotebookAlarm = {
      enabled: true,
      triggerAt,
      repeat
    }
    if (alarmEditor.target.kind === 'note') {
      notebookStore.updateNote(alarmEditor.target.noteId, { alarm: nextAlarm })
    } else {
      notebookStore.updateTodo(alarmEditor.target.noteId, alarmEditor.target.todoId, { alarm: nextAlarm })
    }
    setAlarmEditor(null)
    pulseSavedIndicator()
    onShowToast(ui("已设定提醒：{}", formatAlarmDateTime(triggerAt)))
  }

  const clearAlarmEditor = () => {
    if (!alarmEditor) return
    if (alarmEditor.target.kind === 'note') {
      notebookStore.updateNote(alarmEditor.target.noteId, { alarm: undefined })
    } else {
      notebookStore.updateTodo(alarmEditor.target.noteId, alarmEditor.target.todoId, { alarm: undefined })
    }
    setAlarmEditor(null)
    pulseSavedIndicator()
    onShowToast(ui("已取消该提醒"))
  }

  const handleAddTodo = () => {
    if (!activeNote) return
    const trimmed = newTodoText.trim()
    if (!trimmed) return
    notebookStore.addTodo(activeNote.id, trimmed)
    setNewTodoText('')
    pulseSavedIndicator()
  }

  const handleOneClickFormat = () => {
    if (!activeNote) return
    const { formatted, changed } = formatNotebookProse(activeNote.content)
    if (!changed) {
      onShowToast(ui("正文格式已经很整洁，无需调整"))
      return
    }
    const previousContent = activeNote.content
    notebookStore.updateNote(activeNote.id, { content: formatted })
    pulseSavedIndicator()
    setUndoFormat({ noteId: activeNote.id, previousContent })
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    undoTimerRef.current = window.setTimeout(() => {
      setUndoFormat(null)
      undoTimerRef.current = null
    }, 15000)
    onShowToast(ui("已完成一键排版，可点击「撤销」还原原文"))
  }

  const handleUndoFormat = () => {
    if (!activeNote || !undoFormat || undoFormat.noteId !== activeNote.id) return
    notebookStore.updateNote(activeNote.id, { content: undoFormat.previousContent })
    setUndoFormat(null)
    pulseSavedIndicator()
    onShowToast(ui("已撤销一键排版"))
  }

  const handleConfirmExtractTodos = () => {
    if (!activeNote) return
    const chosen = extractCandidates
      .filter(c => !c.alreadyExists && extractSelectedKeys.has(c.key))
      .map(c => c.text)
    if (!chosen.length) {
      setExtractOpen(false)
      return
    }
    const added = notebookStore.addTodosBatch(activeNote.id, chosen)
    setExtractOpen(false)
    setAsideOpen(true)
    pulseSavedIndicator()
    onShowToast(ui("已从正文提取 {} 条待办并自动排版", added))
  }

  const handlePickCustomSound = async () => {
    try {
      const picked = await pickAlarmSound()
      if (!picked) return
      notebookStore.setAlarmSound({
        mode: 'custom',
        customPath: picked.path,
        customName: picked.name,
        customUrl: picked.url
      })
      onShowToast(ui("已设为自定义提示音：{}", picked.name))
    } catch (err) {
      onShowToast(ui("选择提示音失败：{}", err instanceof Error ? err.message : String(err)))
    }
  }

  const handleResetDefaultSound = () => {
    notebookStore.stopPreviewAlarmSound()
    notebookStore.setAlarmSound({ mode: 'default' })
    onShowToast(ui("已恢复默认 30 秒日式渐进提示音"))
  }

  const alarmSound = snap.state.alarmSound
  const isCustomSound = alarmSound.mode === 'custom' && Boolean(alarmSound.customPath)
  const wordCount = activeNote ? noteText(activeNote).replace(/\s+/g, '').length : 0
  const doneTodos = activeNote ? activeNote.todos.filter(t => t.done).length : 0
  const totalTodos = activeNote ? activeNote.todos.length : 0
  const selectedExtractCount = extractCandidates.filter(c => !c.alreadyExists && extractSelectedKeys.has(c.key)).length

  const soundBellButton = (
    <button
      ref={soundBtnRef}
      type="button"
      className={`cs-nb-btn ${soundPopoverOpen || snap.isPreviewingSound ? 'active' : ''}`}
      aria-label={ui("闹钟提示音设置")}
      aria-haspopup="dialog"
      aria-expanded={soundPopoverOpen}
      title={ui("提醒铃声：试听默认 30 秒日式渐进提示音或替换本地音频")}
      onClick={() => setSoundPopoverOpen(v => !v)}
    >
      <Bell size={13} />
      <span>{ui("提醒铃声")}</span>
    </button>
  )

  const soundPopover = (
    <PortalPopover
      open={soundPopoverOpen}
      anchorEl={soundBtnRef.current}
      className="cs-nb-sound-popover cs-anim-pop"
      role="dialog"
      ariaLabel={ui("提醒铃声设置")}
      align="end"
      minWidth={308}
      maxWidth={340}
      onClose={() => setSoundPopoverOpen(false)}
    >
      <div data-notebook-sound-panel="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="cs-nb-sound-popover-head">
          <strong>
            <Bell size={14} style={{ color: 'var(--accent)' }} />
            <span>{isCustomSound ? ui("自定义本地提示音") : ui("默认 · 30 秒日式渐进提示音")}</span>
          </strong>
          <button
            type="button"
            className="cs-nb-btn sm ghost icon-only"
            aria-label={ui("关闭提醒铃声设置")}
            onClick={() => setSoundPopoverOpen(false)}
          >
            <X size={13} />
          </button>
        </div>
        <p className="cs-nb-sound-popover-desc">
          {isCustomSound
            ? ui("当前文件：{}（原文件失效时自动静默回退默认 30 秒乐段）", alarmSound.customName ?? alarmSound.customPath)
            : ui("温暖电钢琴和弦、轻柔拨弦与克制时钟滴答，前 6 秒柔和渐强，满 30 秒自然止音。")}
        </p>
        <div className="cs-nb-sound-popover-actions">
          {snap.isPreviewingSound ? (
            <button
              type="button"
              className="cs-nb-btn sm active"
              onClick={() => notebookStore.stopPreviewAlarmSound()}
            >
              <Square size={12} />
              <span>{ui("停止试听")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="cs-nb-btn sm primary"
              onClick={() => void notebookStore.previewAlarmSound()}
            >
              <Volume2 size={13} />
              <span>{ui("试听")}</span>
            </button>
          )}
          <button type="button" className="cs-nb-btn sm" onClick={() => void handlePickCustomSound()}>
            <Music size={12} />
            <span>{ui("选择本地音频")}</span>
          </button>
          {isCustomSound && (
            <button type="button" className="cs-nb-btn sm" onClick={handleResetDefaultSound}>
              <RotateCcw size={12} />
              <span>{ui("恢复默认提示音")}</span>
            </button>
          )}
        </div>
      </div>
    </PortalPopover>
  )

  const contextMenuPortal = contextMenu && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-context-menu cs-portal-menu cs-anim-pop"
        role="menu"
        data-notebook-context-menu={contextMenu.kind}
        style={{
          position: 'fixed',
          left: Math.min(contextMenu.x, Math.max(12, window.innerWidth - 188)),
          top: Math.min(contextMenu.y, Math.max(12, window.innerHeight - (contextMenu.kind === 'wall' ? 68 : 148))),
          zIndex: 2590
        }}
        onPointerDown={e => e.stopPropagation()}
        onContextMenu={e => e.preventDefault()}
      >
        {contextMenu.kind === 'wall' ? (
          <button
            type="button"
            role="menuitem"
            data-nb-ctx-action="create-note"
            className="cs-menu-item"
            onClick={() => {
              setContextMenu(null)
              setBodyMode('edit')
              notebookStore.createNote(activeCategory.id)
            }}
          >
            <Plus size={13} />
            <span>{ui("+ 新建笔记")}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              role="menuitem"
              data-nb-ctx-action="open-note"
              className="cs-menu-item"
              onClick={() => {
                const target = contextMenu.note
                setContextMenu(null)
                setBodyMode('edit')
                notebookStore.openNote(target.id, { markRead: true })
              }}
            >
              <BookOpen size={13} />
              <span>{ui("打开笔记")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-nb-ctx-action="rename-note"
              className="cs-menu-item"
              onClick={() => {
                const target = contextMenu.note
                setContextMenu(null)
                setRenameNoteModal({ note: target, draft: target.title })
              }}
            >
              <Pencil size={13} />
              <span>{ui("重命名")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-nb-ctx-action="delete-note"
              className="cs-menu-item danger"
              onClick={() => {
                const target = contextMenu.note
                setContextMenu(null)
                setDeleteConfirmNote(target)
              }}
            >
              <Trash2 size={13} />
              <span>{ui("删除笔记")}</span>
            </button>
          </>
        )}
      </div>,
      document.body
    )
    : null

  const deleteBackdrop = useBackdropDismissal(() => setDeleteConfirmNote(null))
  const renameBackdrop = useBackdropDismissal(() => setRenameNoteModal(null))
  const imageBackdrop = useBackdropDismissal(() => setLightboxImage(null))
  const deleteConfirmPortal = deleteConfirmNote && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-nb-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={ui("删除笔记")}
        data-notebook-delete-modal="true"
        {...deleteBackdrop}
      >
        <div className="cs-nb-modal-card cs-anim-pop">
          <h3>{ui("删除笔记")}</h3>
          <p>
            {ui("确认删除「")}<strong>{deleteConfirmNote.title.trim() || ui("未命名笔记")}</strong>{ui("」吗？删除后将同时清理关联待办闹钟与未读红点（不会删除硬盘中的参考原图）。")}
          </p>
          <div className="cs-nb-modal-actions">
            <button
              type="button"
              className="cs-nb-btn"
              data-notebook-delete-cancel="true"
              onClick={() => setDeleteConfirmNote(null)}
            >
              {ui("取消")}
            </button>
            <button
              type="button"
              className="cs-nb-btn danger-solid"
              data-notebook-delete-confirm="true"
              onClick={handleConfirmDeleteNote}
            >
              {ui("删除")}
            </button>
          </div>
        </div>
      </div>,
      document.body
    )
    : null

  const renameNotePortal = renameNoteModal && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-nb-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={ui("重命名笔记")}
        data-notebook-rename-modal="true"
        {...renameBackdrop}
      >
        <div className="cs-nb-modal-card cs-anim-pop">
          <h3>{ui("重命名笔记")}</h3>
          <input
            type="text"
            className="cs-nb-todo-input"
            autoFocus
            placeholder={ui("输入笔记标题…")}
            value={renameNoteModal.draft}
            onChange={e => setRenameNoteModal({ ...renameNoteModal, draft: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleSubmitRenameNote()
              }
            }}
          />
          <div className="cs-nb-modal-actions">
            <button type="button" className="cs-nb-btn" onClick={() => setRenameNoteModal(null)}>{ui("取消")}</button>
            <button type="button" className="cs-nb-btn primary" onClick={handleSubmitRenameNote}>{ui("保存")}</button>
          </div>
        </div>
      </div>,
      document.body
    )
    : null

  const lightboxPortal = lightboxImage && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-nb-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={ui("预览参考图 {}", lightboxImage.name)}
        data-notebook-image-lightbox="true"
        {...imageBackdrop}
      >
        <div className="cs-nb-lightbox-panel cs-anim-pop">
          <div className="cs-nb-lightbox-head">
            <div style={{ minWidth: 0 }}>
              <strong>{lightboxImage.name}</strong>
              <span title={lightboxImage.path}>{lightboxImage.path}</span>
            </div>
            <button
              type="button"
              className="cs-nb-btn sm ghost icon-only"
              aria-label={ui("关闭大图预览")}
              onClick={() => setLightboxImage(null)}
            >
              <X size={15} />
            </button>
          </div>
          <div className="cs-nb-lightbox-stage">
            <img src={lightboxImage.url} alt={lightboxImage.name} />
          </div>
        </div>
      </div>,
      document.body
    )
    : null

  const draggingGhostNote = dragState
    ? snap.state.notes.find(n => n.id === dragState.draggingId) ?? null
    : null

  const dragGhostPortal = dragState && draggingGhostNote && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-nb-drag-ghost"
        aria-hidden="true"
        style={{
          left: dragState.ghostX,
          top: dragState.ghostY,
          width: dragState.ghostWidth,
          minHeight: dragState.ghostHeight,
          '--leaf-spine': categoryColorMap.get(draggingGhostNote.categoryId) ?? SPINE_PALETTE[0]
        } as CSSProperties}
      >
        <div className="cs-nb-leaf-surface">
          <div className="cs-nb-leaf-head">
            <h3 className="cs-nb-leaf-title">{draggingGhostNote.title.trim() || ui("未命名笔记")}</h3>
          </div>
          <p className="cs-nb-leaf-summary">
            {stripMarkdownToPlainSummary(draggingGhostNote.content, 90) || ui("拖动以调整排序位置…")}
          </p>
        </div>
      </div>,
      document.body
    )
    : null

  const asideInlineStyle: CSSProperties | undefined = asideWidthPx
    ? { width: `${asideWidthPx}px`, flex: `0 0 ${asideWidthPx}px` }
    : undefined

  return (
    <div className="cs-nb-workspace" data-notebook-workspace="true">
      {!activeNote ? (
        /* === LAYER 1: High-Density Loose-Leaf Card Wall (default overview) === */
        <div className="cs-nb-wall-shell" data-notebook-card-wall="true">
          <header className="cs-nb-wall-bar">
            <div className="cs-nb-wall-tabs" role="tablist" aria-label={ui("笔记分类切换")}>
              <button
                type="button"
                role="tab"
                aria-selected={wallScopeAll}
                className={`cs-nb-wall-tab ${wallScopeAll ? 'active' : ''}`}
                onClick={() => setWallScopeAll(true)}
              >
                <span>{ui("全部笔记")}</span>
                <span className="cs-num" style={{ opacity: 0.62 }}>{snap.state.notes.length}</span>
              </button>
              {snap.state.categories.map(cat => {
                const isSelected = !wallScopeAll && cat.id === activeCategory.id
                const count = snap.state.notes.filter(n => n.categoryId === cat.id).length
                const hasUnread = (snap.unread.byCategory[cat.id] ?? 0) > 0
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`cs-nb-wall-tab ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      setWallScopeAll(false)
                      notebookStore.selectCategory(cat.id)
                    }}
                  >
                    {hasUnread && <span className="cs-nb-dot" aria-hidden="true" />}
                    <span>{notebookCategoryLabel(cat)}</span>
                    <span className="cs-num" style={{ opacity: 0.62 }}>{count}</span>
                  </button>
                )
              })}
            </div>

            <div className="cs-nb-wall-tools">
              <NoteProjects state={snap.state} categoryId={activeCategory.id} toast={onShowToast}
                onImported={()=>{setBodyMode('edit');setWallQuery('');setWallAlarmOnly(false)}}/>
              <div className="cs-nb-search-box">
                <Search size={13} style={{ opacity: 0.55, flexShrink: 0 }} />
                <input
                  type="text"
                  aria-label={ui("搜索笔记")}
                  placeholder={ui("搜索标题、正文或待办…")}
                  value={wallQuery}
                  onChange={e => setWallQuery(e.target.value)}
                />
                {wallQuery && (
                  <button type="button" className="cs-nb-search-clear" aria-label={ui("清空笔记搜索")} onClick={() => setWallQuery('')}>
                    <X size={11} />
                  </button>
                )}
              </div>

              <button
                type="button"
                className={`cs-nb-btn ${wallAlarmOnly ? 'active' : ''}`}
                aria-pressed={wallAlarmOnly}
                title={ui("仅显示设置了闹钟或有未读提醒的笔记")}
                onClick={() => setWallAlarmOnly(v => !v)}
              >
                <AlarmClock size={13} />
                <span>{ui("仅看有提醒")}</span>
              </button>

              <select
                className="cs-nb-select"
                aria-label={ui("笔记排序方式")}
                value={wallSort}
                onChange={e => setWallSort(e.target.value as WallSortMode)}
              >
                <option value="manual">{ui("手动顺序")}</option>
                <option value="updated">{ui("最近更新")}</option>
                <option value="title">{ui("标题")}</option>
              </select>

              <button
                type="button"
                className="cs-nb-btn primary"
                aria-label={ui("新建笔记")}
                onClick={() => {
                  setBodyMode('edit')
                  notebookStore.createNote(activeCategory.id)
                }}
              >
                <Plus size={14} />
                <span>{ui("新建笔记")}</span>
              </button>

              {soundBellButton}
            </div>
          </header>

          <div
            className="cs-nb-wall-scroll"
            data-notebook-wall-canvas="true"
            onContextMenu={handleWallContextMenu}
          >
            {displayedWallNotes.length > 0 ? (
              <div ref={cardGridRef} className={`cs-nb-card-grid ${dragState ? 'is-reordering' : ''}`}>
                {displayedWallNotes.map((note, idx) => {
                  const summary = stripMarkdownToPlainSummary(noteText(note), 110)
                  const done = note.todos.filter(t => t.done).length
                  const total = note.todos.length
                  const nearestAlarm = getNearestNoteAlarm(note)
                  const noteCategory = snap.state.categories.find(c => c.id === note.categoryId)
                  const catName = noteCategory && notebookCategoryLabel(noteCategory)
                  const spineColor = categoryColorMap.get(note.categoryId) ?? SPINE_PALETTE[0]
                  const photos = note.pieces?.filter(p=>p.kind==='image').filter(p=>!p.source.key.startsWith('ref:')) ?? []
                  const shown = photos.slice(0,3)
                  const visibleImgs = note.images.slice(0, 3-shown.length)
                  const extraImgs = Math.max(0, photos.length+note.images.length-3)
                  const isDragging = dragState?.draggingId === note.id
                  const seqNum = String(idx + 1).padStart(2, '0')

                  return (
                    <div
                      key={note.id}
                      role="button"
                      tabIndex={0}
                      draggable={false}
                      data-notebook-note-id={note.id}
                      data-notebook-card-slot={note.id}
                      data-dragging={isDragging ? 'true' : undefined}
                      className={`cs-nb-leaf-card ${note.unreadAlert ? 'has-unread' : ''} ${canDragReorder ? 'draggable' : ''} ${isDragging ? 'is-dragging' : ''}`}
                      style={{ '--leaf-spine': spineColor } as CSSProperties}
                      onDragStart={e => e.preventDefault()}
                      onPointerDown={e => handleCardPointerDown(e, note.id)}
                      onPointerMove={e => {
                        if (dragState) return
                        const surface = e.currentTarget.querySelector('.cs-nb-leaf-surface') as HTMLElement | null
                        if (surface) tiltRef.current?.move(e.currentTarget, surface, e.clientX, e.clientY)
                      }}
                      onPointerLeave={e => {
                        const surface = e.currentTarget.querySelector('.cs-nb-leaf-surface') as HTMLElement | null
                        tiltRef.current?.leave(surface)
                      }}
                      onClick={() => {
                        if (suppressClickRef.current) return
                        setBodyMode('edit')
                        notebookStore.openNote(note.id, { markRead: true })
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setBodyMode('edit')
                          notebookStore.openNote(note.id, { markRead: true })
                        }
                      }}
                      onContextMenu={e => {
                        e.preventDefault()
                        e.stopPropagation()
                        setContextMenu({ kind: 'note', x: e.clientX, y: e.clientY, note })
                      }}
                    >
                      <div className="cs-nb-leaf-surface">
                        <div className="cs-nb-leaf-head">
                          <div className="cs-nb-leaf-title-wrap">
                            <span className="cs-nb-leaf-seq cs-num">{seqNum}</span>
                            <h3 className="cs-nb-leaf-title">{note.title.trim() || ui("未命名笔记")}</h3>
                          </div>
                          <div className="cs-nb-leaf-head-right">
                            {note.unreadAlert && (
                              <span
                                className="cs-nb-dot"
                                data-notebook-unread-note={note.id}
                                aria-label={ui("未读提醒")}
                              />
                            )}
                            {canDragReorder && (
                              <span className="cs-nb-leaf-drag-hint" title={ui("按住拖动可调整笔记顺序")} aria-hidden="true">
                                <GripVertical size={12} />
                              </span>
                            )}
                            <button
                              type="button"
                              className="cs-nb-leaf-quick-del"
                              data-card-no-drag="true"
                              data-card-quick-delete={note.id}
                              aria-label={ui("删除笔记 {}", note.title.trim() || '未命名笔记')}
                              title={ui("删除笔记")}
                              onClick={e => {
                                e.stopPropagation()
                                setDeleteConfirmNote(note)
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        <p className="cs-nb-leaf-summary">
                          {summary || (photos.length ? ui('笔记插图') : total > 0 ? ui("包含 {} 条待办事项，点击展开查看与编辑…", total) : ui("空白随手记，点击展开内页开始书写…"))}
                        </p>

                        {visibleImgs.length + shown.length > 0 && (
                          <div className="cs-nb-leaf-thumbs">
                            {shown.map(p=><span key={p.id} className="cs-nb-leaf-thumb">
                              <img loading="lazy" alt={ui('笔记插图')} src={toHdMediaUrl('https://ir-media.local/book-image/'+p.source.key,480)}/>
                            </span>)}
                            {visibleImgs.map(img => {
                              const refKey = getNotebookImageRefKey(img)
                              const matched = img.assetId ? imageAssets.find(a => a.id === img.assetId || a.path === img.path) : undefined
                              const thumb = matched?.thumbUrl ?? img.thumbUrl ?? img.url
                              return (
                                <span key={refKey} className="cs-nb-leaf-thumb">
                                  {thumb && <img src={thumb} alt={img.name} loading="lazy" />}
                                </span>
                              )
                            })}
                            {extraImgs > 0 && <span className="cs-nb-leaf-thumb-more cs-num">+{extraImgs}</span>}
                          </div>
                        )}

                        <div className="cs-nb-leaf-foot cs-num">
                          <div className="cs-nb-leaf-pills">
                            {wallScopeAll && catName && <span className="cs-nb-leaf-pill">{catName}</span>}
                            {total > 0 && (
                              <span className="cs-nb-leaf-pill">
                                <ListTodo size={10} />
                                {done}/{total}
                              </span>
                            )}
                            {nearestAlarm && (
                              <span className="cs-nb-alarm-chip">
                                <AlarmClock size={9} />
                                {formatAlarmDateTime(nearestAlarm).slice(5)}
                              </span>
                            )}
                          </div>
                          <span>{formatShortTime(note.updatedAt)}</span>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="cs-nb-paper" style={{ minHeight: 360 }}>
                <div className="cs-nb-empty">
                  <BookOpen size={30} style={{ opacity: 0.42 }} />
                  <span>
                    {wallQuery || wallAlarmOnly
                      ? ui("没有符合当前筛选条件的笔记")
                      : ui("「{}」还没有活页笔记（可右键空白处或点击下方按钮新建）", wallScopeAll ? ui('全部笔记') : notebookCategoryLabel(activeCategory))}
                  </span>
                  <button
                    type="button"
                    className="cs-nb-btn primary"
                    onClick={() => {
                      setBodyMode('edit')
                      notebookStore.createNote(activeCategory.id)
                    }}
                  >
                    <Plus size={14} />
                    <span>{ui("新建第一篇笔记")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* === LAYER 2: High-Opacity Washi Paper Detail Sheet === */
        <div className={`cs-nb-paper ${resizingAside ? 'is-resizing' : ''}`} data-notebook-detail-sheet="true">
          <header className="cs-nb-header">
            <div className="cs-nb-header-left">
              <button
                type="button"
                className="cs-nb-btn"
                aria-label={ui("返回列表")}
                title={ui("返回活页卡片墙列表")}
                onClick={() => notebookStore.closeNote()}
              >
                <ArrowLeft size={14} />
                <span>{ui("返回列表")}</span>
              </button>

              <button
                type="button"
                className="cs-nb-btn ghost icon-only"
                aria-label={railOpen ? ui("收起笔记索引栏") : ui("展开笔记索引栏")}
                title={railOpen ? ui("收起左侧同分类切篇栏") : ui("展开左侧同分类切篇栏")}
                onClick={() => setRailOpen(v => !v)}
              >
                {railOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
              </button>

              <span className="cs-nb-cat-pill" title={ui("当前分类：{}", notebookCategoryLabel(activeCategory))}>
                <BookOpen size={13} />
                <span>{notebookCategoryLabel(activeCategory)}</span>
                <em className="cs-nb-cat-count cs-num" style={{ fontStyle: 'normal' }}>{categoryNotes.length} {ui("篇")}</em>
              </span>

              <span className="cs-nb-header-meta cs-num">
                <span>{wordCount} {ui("字")}</span>
                <span>·</span>
                <span>{ui("待办")} {doneTodos}/{totalTodos}</span>
                <span>·</span>
                <span className="cs-nb-save-pill">
                  <span className="cs-nb-save-dot" aria-hidden="true" />
                  <span>{saveState === 'saving' ? ui("正在保存…") : ui("已保存")}</span>
                </span>
              </span>
            </div>

            <div className="cs-nb-header-actions">
              <NoteProjects state={snap.state} categoryId={activeCategory.id} note={activeNote} toast={onShowToast}/>
              <button
                type="button"
                className={`cs-nb-btn ${activeNote.alarm?.enabled ? 'active' : ''}`}
                aria-label={ui("设置笔记闹钟")}
                title={ui("为当前整篇笔记设定定时提醒")}
                onClick={e => openAlarmEditor({ kind: 'note', noteId: activeNote.id }, e.currentTarget, activeNote.alarm)}
              >
                <AlarmClock size={13} />
                <span className="cs-num">
                  {activeNote.alarm?.enabled
                    ? formatAlarmDateTime(activeNote.alarm.triggerAt).slice(5)
                    : ui("设提醒")}
                </span>
              </button>

              <button
                type="button"
                className="cs-nb-btn primary"
                aria-label={ui("新建笔记")}
                title={ui("在当前分类末尾新建一篇笔记")}
                onClick={() => {
                  setBodyMode('edit')
                  notebookStore.createNote(activeCategory.id)
                }}
              >
                <Plus size={14} />
                <span>{ui("新建笔记")}</span>
              </button>

              <button
                type="button"
                className={`cs-nb-btn ghost ${asideOpen ? '' : 'active'}`}
                aria-label={asideOpen ? ui("收起右侧辅助栏") : ui("展开右侧辅助栏")}
                title={asideOpen ? ui("收起待办清单") : ui("展开待办清单")}
                onClick={() => setAsideOpen(v => !v)}
              >
                {asideOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                <span>{asideOpen ? ui("全宽写作") : ui("待办清单")}</span>
              </button>

              {soundBellButton}
            </div>
          </header>

          <div className="cs-nb-sheet">
            {/* Collapsible Left Vertical Note Index Rail (collapsed by default) */}
            {railOpen && (
              <nav className="cs-nb-index-rail" aria-label={ui("笔记页签列表")}>
                <div className="cs-nb-rail-head">
                  <span>{ui("同分类切篇")}</span>
                  <button
                    type="button"
                    className="cs-nb-btn sm ghost icon-only"
                    title={ui("新建笔记")}
                    aria-label={ui("在索引栏新建笔记")}
                    onClick={() => {
                      setBodyMode('edit')
                      notebookStore.createNote(activeCategory.id)
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <div className="cs-nb-rail-scroll">
                  {categoryNotes.map((note, idx) => {
                    const isSelected = activeNote.id === note.id
                    const done = note.todos.filter(t => t.done).length
                    const total = note.todos.length
                    const nearestAlarm = getNearestNoteAlarm(note)
                    const num = String(idx + 1).padStart(2, '0')
                    return (
                      <button
                        key={note.id}
                        type="button"
                        data-notebook-note-id={note.id}
                        className={`cs-nb-note-item ${isSelected ? 'active' : ''}`}
                        onClick={() => notebookStore.openNote(note.id, { markRead: true })}
                        onContextMenu={e => {
                          e.preventDefault()
                          e.stopPropagation()
                          setContextMenu({ kind: 'note', x: e.clientX, y: e.clientY, note })
                        }}
                      >
                        <div className="cs-nb-note-item-head">
                          {note.unreadAlert && (
                            <span
                              className="cs-nb-dot"
                              data-notebook-unread-note={note.id}
                              aria-label={ui("未读提醒")}
                            />
                          )}
                          <span className="cs-nb-note-index cs-num">{num} ·</span>
                          <span className="cs-nb-note-item-title">{note.title.trim() || ui("未命名笔记")}</span>
                        </div>
                        <div className="cs-nb-note-item-meta cs-num">
                          {total > 0 && <span>{ui("待办")} {done}/{total}</span>}
                          {note.images.length > 0 && <span>{note.images.length} {ui("图")}</span>}
                          {nearestAlarm && (
                            <span className="cs-nb-alarm-chip">
                              <AlarmClock size={9} />
                              {formatAlarmDateTime(nearestAlarm).slice(5)}
                            </span>
                          )}
                          {total === 0 && note.images.length === 0 && !nearestAlarm && (
                            <span>{formatShortTime(note.updatedAt)}</span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </nav>
            )}

            <div className="cs-nb-columns">
              {/* Main Writing Canvas */}
              <section className="cs-nb-editor-main" aria-label={ui("笔记正文区")}>
                <div className="cs-nb-title-row">
                  <input
                    type="text"
                    className="cs-nb-title-input"
                    aria-label={ui("笔记标题")}
                    placeholder={ui("输入标题…")}
                    value={activeNote.title}
                    onChange={e => {
                      notebookStore.updateNote(activeNote.id, { title: e.target.value })
                      pulseSavedIndicator()
                    }}
                  />

                  <button
                    type="button"
                    className="cs-nb-btn sm"
                    aria-label={ui("一键排版正文")}
                    title={ui("一键清理多余 Markdown 符号（**、>、`、---）并规整标题与列表间距")}
                    onClick={handleOneClickFormat}
                  >
                    <Sparkles size={12} />
                    <span>{ui("一键排版")}</span>
                  </button>

                  {undoFormat && undoFormat.noteId === activeNote.id && (
                    <button
                      type="button"
                      className="cs-nb-btn sm active"
                      aria-label={ui("撤销一键排版")}
                      onClick={handleUndoFormat}
                    >
                      <Undo2 size={12} />
                      <span>{ui("撤销")}</span>
                    </button>
                  )}

                  <button
                    ref={extractBtnRef}
                    type="button"
                    className={`cs-nb-btn sm ${extractOpen ? 'active' : ''}`}
                    aria-label={ui("提取待办")}
                    aria-haspopup="dialog"
                    aria-expanded={extractOpen}
                    title={ui("从正文智能识别编号任务、复选框或清单项并批量加入右侧待办")}
                    onClick={() => setExtractOpen(v => !v)}
                  >
                    <ListChecks size={12} />
                    <span>{ui("提取待办")}</span>
                  </button>

                  <button
                    ref={dateJumpBtnRef}
                    type="button"
                    className={`cs-nb-btn sm ${dateJumpOpen ? 'active' : ''}`}
                    aria-label={ui("日期定位")}
                    aria-haspopup="dialog"
                    aria-expanded={dateJumpOpen}
                    data-notebook-date-btn="true"
                    title={noteDateGroups.length > 0
                      ? ui("识别到 {} 个日期记录，点击按日历或目录快速定位", noteDateGroups.length)
                      : ui("按日期快速定位正文记录")}
                    onClick={() => {
                      if (noteDateGroups.length === 0) {
                        onShowToast(ui("当前笔记暂未包含日期记录"))
                        return
                      }
                      setDateJumpOpen(v => !v)
                    }}
                  >
                    <Calendar size={12} />
                    <span>{ui("日期定位")}</span>
                    {noteDateGroups.length > 0 && (
                      <span className="cs-nb-btn-badge cs-num" data-notebook-date-count="true">
                        {noteDateGroups.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    className={`cs-nb-btn sm ghost icon-only ${findOpen ? 'active' : ''}`}
                    aria-label={ui("搜索笔记正文")}
                    data-notebook-find-trigger="true"
                    title={ui("在当前笔记中搜索关键词 (Ctrl+F)")}
                    onClick={() => {
                      if (findOpen) closeFindBar()
                      else openFindBar(true)
                    }}
                  >
                    <Search size={13} />
                  </button>

                  <div className="cs-nb-mode-switch" role="tablist" aria-label={ui("编辑与预览切换")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={bodyMode === 'edit'}
                      className={`cs-nb-mode-btn ${bodyMode === 'edit' ? 'active' : ''}`}
                      onClick={() => setBodyMode('edit')}
                    >
                      <Pencil size={11} />
                      <span>{ui("编辑")}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={bodyMode === 'preview'}
                      className={`cs-nb-mode-btn ${bodyMode === 'preview' ? 'active' : ''}`}
                      onClick={() => setBodyMode('preview')}
                    >
                      <Eye size={11} />
                      <span>{ui("阅读")}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    className="cs-nb-btn sm ghost danger icon-only"
                    aria-label={ui("删除当前笔记")}
                    title={ui("删除当前笔记（不会删除本地参考原图）")}
                    onClick={() => setDeleteConfirmNote(activeNote)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div className="cs-nb-content-wrap">
                  <NotebookFindBar
                    open={findOpen}
                    query={findQuery}
                    totalMatches={findMatches.length}
                    activeIndex={safeFindActiveIndex}
                    focusToken={findFocusToken}
                    onQueryChange={setFindQuery}
                    onPrev={() => stepFindMatch(-1)}
                    onNext={() => stepFindMatch(1)}
                    onClose={closeFindBar}
                  />
                  <NotePaper openPicker={()=>setPickerModalOpen(true)} insertRefs={insertRefs}
                    lightbox={(name,url)=>setLightboxImage({name,url,path:''})}
                    assetUrl={ref=>ref.assetId?imageAssets.find(a=>a.id===ref.assetId)?.thumbUrl:ref.url??ref.thumbUrl}
                    measure={measureTextareaRangeOffset} key={activeNote.id} note={activeNote} edit={bodyMode==='edit'} toast={onShowToast} saved={pulseSavedIndicator}>
                  {bodyMode === 'edit' ? (
                    <div className="cs-nb-edit-stage">
                      {((findOpen && findMatches.length > 0) || pulseRange !== null) && (
                        <div
                          ref={backdropRef}
                          className="cs-nb-textarea-backdrop"
                          aria-hidden="true"
                          data-notebook-edit-backdrop="true"
                        >
                          <div
                            className="cs-nb-textarea-mirror"
                            style={textareaClientWidth ? { width: `${textareaClientWidth}px` } : undefined}
                          >
                            {renderTextareaBackdropContent(
                              activeNote.content,
                              findOpen ? findMatches : [],
                              safeFindActiveIndex,
                              pulseRange
                            )}
                          </div>
                        </div>
                      )}
                      <textarea
                        ref={textareaRef}
                        className="cs-nb-content-input"
                        aria-label={ui("笔记正文")}
                        placeholder={activeNote.pieces?.length ? "" : ui("在这里轻松记下灵感、粘贴规划长文或随手备忘…（可用顶部「一键排版」去除多余符号，或「提取待办」一键划入右侧待办）")}
                        value={activeNote.content}
                        onScroll={syncBackdropScroll}
                        onChange={e => {
                          notebookStore.updateNote(activeNote.id, { content: e.target.value })
                          pulseSavedIndicator()
                        }}
                      />
                    </div>
                  ) : (
                    <div ref={previewRef} className="cs-nb-content-preview" data-notebook-preview="true">
                      {renderCleanProsePreview(
                        activeNote.content,
                        findOpen ? findMatches : [],
                        safeFindActiveIndex,
                        pulseLineIndex
                      )}
                    </div>
                  )}
                  </NotePaper>
                </div>

                <div className="cs-nb-editor-footer cs-num">
                  <span>{saveState === 'saving' ? ui("正在自动保存…") : ui("内容已自动保存")}</span>
                  <span>{wordCount} {ui("字 · 更新于")} {formatShortTime(activeNote.updatedAt)}</span>
                </div>
              </section>

              {/* Draggable Divider + Enlarged Right Aside (40% default, 380-520px draggable) */}
              {asideOpen && (
                <>
                  <div
                    className={`cs-nb-resizer ${resizingAside ? 'active' : ''}`}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={ui("拖动调整待办栏宽度")}
                    title={ui("左右拖动调整辅助栏宽度，双击恢复默认宽度")}
                    data-notebook-aside-resizer="true"
                    onPointerDown={handleAsideResizerPointerDown}
                    onDoubleClick={handleResetAsideWidth}
                  />
                  <aside
                    ref={asideRef}
                    className="cs-nb-aside"
                    style={asideInlineStyle}
                    aria-label={ui("待办清单")}
                    data-notebook-aside="true"
                  >
                    {/* Block 2: Todo Checklist + Auto-Format */}
                    <div className="cs-nb-aside-block cs-nb-aside-todos">
                      <div className="cs-nb-block-head">
                        <span className="cs-nb-block-title">
                          <ListTodo size={14} style={{ color: 'var(--nb-sage)' }} />
                          <span>{ui("待办清单")}</span>
                          <span className="cs-nb-block-count cs-num">({doneTodos}/{totalTodos})</span>
                        </span>
                        <div className="cs-nb-block-actions">
                          <label className="cs-nb-toggle-label" title={ui("开启后每次添加、勾选或改闹钟时自动整理排序")}>
                            <input
                              type="checkbox"
                              checked={activeNote.autoSortTodos}
                              onChange={e => {
                                notebookStore.updateNote(activeNote.id, { autoSortTodos: e.target.checked })
                                pulseSavedIndicator()
                              }}
                            />
                            <span>{ui("自动整理")}</span>
                          </label>
                          <button
                            type="button"
                            className="cs-nb-btn sm"
                            aria-label={ui("自动排版待办")}
                            title={ui("按规则整理：未完成带闹钟（近→远）置顶 → 普通未完成居中 → 已完成沉底")}
                            onClick={() => {
                              notebookStore.autoFormatTodos(activeNote.id)
                              pulseSavedIndicator()
                              onShowToast(ui("已按提醒时间与完成状态自动排版待办"))
                            }}
                          >
                            <ArrowDownUp size={11} />
                            <span>{ui("自动排版")}</span>
                          </button>
                        </div>
                      </div>

                      <p className="cs-nb-block-hint">
                        {ui("排版规则：未完成带闹钟（近→远）置顶 · 普通未完成居中 · 已完成沉底")}
                      </p>

                      <div className="cs-nb-todo-input-row">
                        <input
                          type="text"
                          className="cs-nb-todo-input"
                          aria-label={ui("新增待办事项")}
                          placeholder={ui("输入待办，按回车添加…")}
                          value={newTodoText}
                          onChange={e => setNewTodoText(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault()
                              handleAddTodo()
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="cs-nb-btn sm primary icon-only"
                          title={ui("添加待办")}
                          aria-label={ui("添加待办按钮")}
                          onClick={handleAddTodo}
                        >
                          <Plus size={13} />
                        </button>
                      </div>

                      <div className="cs-nb-todo-list" role="list">
                        {activeNote.todos.map(todo => {
                          return (
                            <div key={todo.id} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                              <div
                                role="listitem"
                                data-notebook-todo-id={todo.id}
                                data-todo-done={todo.done ? 'true' : 'false'}
                                className={`cs-nb-todo-row ${todo.done ? 'is-done' : ''}`}
                              >
                                <button
                                  type="button"
                                  className={`cs-nb-todo-check ${todo.done ? 'checked' : ''}`}
                                  aria-label={todo.done ? ui("取消完成 {}", todo.text) : ui("完成 {}", todo.text)}
                                  onClick={() => {
                                    notebookStore.toggleTodo(activeNote.id, todo.id)
                                    pulseSavedIndicator()
                                  }}
                                >
                                  {todo.done && <Check size={11} strokeWidth={2.6} />}
                                </button>

                                <div className="cs-nb-todo-main">
                                  <span className="cs-nb-todo-text">{todo.text}</span>
                                  {todo.alarm?.enabled && (
                                    <div>
                                      <span className={`cs-nb-alarm-chip cs-num ${todo.done ? 'muted' : ''}`}>
                                        <AlarmClock size={9} />
                                        {formatAlarmDateTime(todo.alarm.triggerAt).slice(5)}
                                        {todo.alarm.repeat === 'daily' ? ui(" · 每日") : ''}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="cs-nb-todo-actions">
                                  <button
                                    type="button"
                                    className={`cs-nb-btn sm ghost icon-only ${todo.alarm?.enabled ? 'active' : ''}`}
                                    aria-label={ui("设置待办闹钟 {}", todo.text)}
                                    title={ui("为此条待办设定闹钟提醒")}
                                    onClick={e => openAlarmEditor({ kind: 'todo', noteId: activeNote.id, todoId: todo.id }, e.currentTarget, todo.alarm)}
                                  >
                                    <AlarmClock size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="cs-nb-btn sm ghost danger icon-only"
                                    aria-label={ui("删除待办 {}", todo.text)}
                                    title={ui("删除此条待办")}
                                    onClick={() => {
                                      notebookStore.deleteTodo(activeNote.id, todo.id)
                                      pulseSavedIndicator()
                                    }}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </aside>
                </>
              )}
            </div>
          </div>

          {/* Smart Todo Extraction Confirmation Popover */}
          <PortalPopover
            open={extractOpen}
            anchorEl={extractBtnRef.current}
            className="cs-nb-extract-popover cs-anim-pop"
            role="dialog"
            ariaLabel={ui("智能提取待办确认")}
            align="end"
            minWidth={356}
            maxWidth={410}
            onClose={() => setExtractOpen(false)}
          >
            <div data-notebook-extract-popover="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="cs-nb-sound-popover-head">
                <strong>
                  <ListChecks size={14} style={{ color: 'var(--accent)' }} />
                  <span>{ui("从正文提取待办事项")}</span>
                </strong>
                <button
                  type="button"
                  className="cs-nb-btn sm ghost icon-only"
                  aria-label={ui("关闭提取待办")}
                  onClick={() => setExtractOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>

              <div className="cs-nb-extract-scope" role="tablist" aria-label={ui("提取范围")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={extractScope === 'core'}
                  className={extractScope === 'core' ? 'active' : ''}
                  onClick={() => setExtractScope('core')}
                >
                  {ui("仅提取核心任务（编号/复选框）")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={extractScope === 'all'}
                  className={extractScope === 'all' ? 'active' : ''}
                  onClick={() => setExtractScope('all')}
                >
                  {ui("提取全部列表项")}
                </button>
              </div>

              {extractCandidates.length > 0 ? (
                <div className="cs-nb-extract-list">
                  {extractCandidates.map(item => {
                    const checked = !item.alreadyExists && extractSelectedKeys.has(item.key)
                    return (
                      <label key={item.key} className={`cs-nb-extract-row ${item.alreadyExists ? 'exists' : ''}`}>
                        <input
                          type="checkbox"
                          disabled={item.alreadyExists}
                          checked={checked}
                          onChange={() => {
                            setExtractSelectedKeys(prev => {
                              const next = new Set(prev)
                              if (next.has(item.key)) next.delete(item.key)
                              else next.add(item.key)
                              return next
                            })
                          }}
                        />
                        <span style={{ flex: 1 }}>
                          {item.text}
                          {item.alreadyExists && <em style={{ marginLeft: 6, fontStyle: 'normal', opacity: 0.7 }}>{ui("（已在待办）")}</em>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="cs-nb-sound-popover-desc">
                  {ui("当前正文未检测到可提取的编号任务或清单项（可尝试切换到「提取全部列表项」）。")}
                </p>
              )}

              <div className="cs-nb-extract-foot">
                <span style={{ fontSize: 11.5, opacity: 0.7 }}>{ui("加入后自动整理排序")}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="cs-nb-btn sm" onClick={() => setExtractOpen(false)}>{ui("取消")}</button>
                  <button
                    type="button"
                    className="cs-nb-btn sm primary"
                    disabled={selectedExtractCount === 0}
                    onClick={handleConfirmExtractTodos}
                  >
                    {ui("加入待办清单 (")}{selectedExtractCount})
                  </button>
                </div>
              </div>
            </div>
          </PortalPopover>

          {/* Date Jump Popover (Mini Calendar + Date-Grouped Directory) */}
          <NotebookDateJumpPopover
            open={dateJumpOpen}
            anchorEl={dateJumpBtnRef.current}
            groups={noteDateGroups}
            onSelectAnchor={handleSelectDateAnchor}
            onClose={() => setDateJumpOpen(false)}
          />

          {/* Large Centered Categorized Asset Picker Modal */}
          <NotebookAssetPickerModal
            open={pickerModalOpen}
            imageAssets={imageAssets}
            folders={folders}
            subfolders={subfolders}
            categoryAlbums={categoryAlbums}
            recentAssetPaths={recentAssetPaths}
            assetNotes={assetNotes}
            existingAssetIds={existingImageIdSet}
            selectedGalleryAsset={selectedGalleryAsset}
            onPickLocalComputerImages={handlePickLocalComputerImages}
            onClose={() => setPickerModalOpen(false)}
            onConfirm={refs=>insertRefs.current?.(refs)}
          />
        </div>
      )}

      {soundPopover}
      <NotebookAlarmPicker
        open={Boolean(alarmEditor)}
        anchorEl={alarmEditor?.anchorEl ?? null}
        initialTriggerAt={alarmEditor?.initialTriggerAt ?? Date.now() + 15 * 60 * 1000}
        initialRepeat={alarmEditor?.initialRepeat ?? 'none'}
        hasExisting={alarmEditor?.hasExisting ?? false}
        title={alarmEditor?.title}
        onConfirm={handleConfirmAlarm}
        onClear={clearAlarmEditor}
        onClose={() => setAlarmEditor(null)}
      />
      {contextMenuPortal}
      {deleteConfirmPortal}
      {renameNotePortal}
      {lightboxPortal}
      {dragGhostPortal}
    </div>
  )
}
