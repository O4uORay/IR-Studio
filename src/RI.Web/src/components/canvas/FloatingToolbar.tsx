import {AssistantTrigger} from '../../assistant/Island'
import {useStudioFeature} from '../../hooks/useStudioFeature.ts'
import {fitToolbar,type BarPoint} from '../../utils/toolbarPosition'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import {
  GripVertical, RotateCcw, ArrowDownUp, ArrowLeft, ArrowRight, AudioLines, Captions, Check, ChevronDown,
  FileImage, Film, Grid3X3, Heart, LayoutGrid, List,
  Minimize2, Minus, MoreHorizontal, Orbit, PanelLeft, PanelRight, Plus,
  ScanSearch, Search, SlidersHorizontal, Sparkles, X
} from 'lucide-react'
import { PortalPopover } from './PortalPopover'
import '../../styles/gallery-workspace.css'

export type GalleryViewMode = 'masonry' | 'list' | 'wall3d'
export type SortMode = 'date' | 'created' | 'name' | 'size' | 'custom' | 'recent'
export type SortDirection = 'desc' | 'asc'
export type MediaKindFilter = 'image' | 'video' | 'audio'
export type GalleryArrangeMode = 'compact' | 'smart' | 'time'

const SORT_OPTIONS: readonly { key: SortMode; label: string }[] = [
  { key: 'date', get label() { return ui("素材时间") } },
  { key: 'recent', get label() { return ui("最近浏览时间") } },
  { key: 'created', get label() { return ui("创建时间") } },
  { key: 'name', get label() { return ui("名称") } },
  { key: 'size', get label() { return ui("文件大小") } },
  { key: 'custom', get label() { return ui("手动排序") } }
]

const ORB_SIZE = 44
const EDGE_PAD = 14
const TOP_SAFE_PAD = 42
const SNAP_THRESHOLD = 30
const DRAG_THRESHOLD = 5
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

type DockEdge = 'left' | 'right' | 'bottom' | null

type FloatingToolbarProps = {
  searchRef: RefObject<HTMLInputElement | null>
  orbRef: RefObject<HTMLDivElement | null>
  orbDropActive: boolean
  collapsed: boolean
  toolbarPosition?:BarPoint
  onBarMove?:(point?:BarPoint)=>void
  onSetCollapsed: (collapsed: boolean) => void
  search: string
  previousDisabled: boolean
  nextDisabled: boolean
  showLibraryControls: boolean
  phoneOverview?: boolean
  aiOnly: boolean
  mediaFilters: Set<MediaKindFilter>
  sortMode: SortMode
  sortDirection: SortDirection
  sortLabel: string
  viewMode: GalleryViewMode
  showCaptions: boolean
  scale: number
  rescanning: boolean
  inspectorOpen: boolean
  sidebarOpen: boolean
  canArrange: boolean
  onPrevious: () => void
  onNext: () => void
  onSearchChange: (val: string) => void
  onToggleAiOnly: () => void
  onToggleMediaFilter: (kind: MediaKindFilter) => void
  onSelectSortMode: (mode: SortMode) => void
  onSelectSortDirection: (dir: SortDirection) => void
  onSetViewMode: (mode: GalleryViewMode) => void
  onToggleCaptions: () => void
  onScaleChange: (val: number) => void
  onRescan: () => void
  onRefresh: () => void
  onToggleInspector: () => void
  onToggleSidebar: () => void
  onArrange: (mode: GalleryArrangeMode) => void
  onAddResource: () => void
  extraBadges?: ReactNode
}

export const FloatingToolbar = memo(function FloatingToolbar({
  searchRef,
  orbRef,
  orbDropActive,
  collapsed,
  onSetCollapsed, toolbarPosition, onBarMove,
  search,
  previousDisabled,
  nextDisabled,
  showLibraryControls,
  phoneOverview = false,
  aiOnly,
  mediaFilters,
  sortMode,
  sortDirection,
  sortLabel,
  viewMode,
  showCaptions,
  scale,
  rescanning,
  inspectorOpen,
  sidebarOpen,
  canArrange,
  onPrevious,
  onNext,
  onSearchChange,
  onToggleAiOnly,
  onToggleMediaFilter,
  onSelectSortMode,
  onSelectSortDirection,
  onSetViewMode,
  onToggleCaptions,
  onScaleChange,
  onRescan,
  onToggleInspector,
  onToggleSidebar,
  onArrange,
  onAddResource,
  extraBadges
}: FloatingToolbarProps) {
  useUiLocale()
  const assistantEnabled=useStudioFeature('assistant')

  const wrapRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const sortBtnRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const arrangeBtnRef = useRef<HTMLButtonElement>(null)
  const searchBtnRef = useRef<HTMLButtonElement>(null)
  const [arrangeOpen, setArrangeOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [sortAnchor, setSortAnchor] = useState<HTMLButtonElement | null>(null)
  const [bounds, setBounds] = useState({ width: 960, height: 640 })
  const [overflowTier, setOverflowTier] = useState<0 | 1 | 2 | 3>(0)

  // Multi-stage responsive breakpoints tuned for both single-drawer and dual-drawer stage widths
  const compactSearch = bounds.width < 920
  const showQuickMediaPills = bounds.width >= 960 && overflowTier < 1
  const narrow = bounds.width < 800 || overflowTier >= 1
  const showInlineArrange = bounds.width >= 680 && overflowTier < 2
  const veryNarrow = bounds.width < 620 || overflowTier >= 2
  const compactControls = bounds.width < 460 || overflowTier >= 3
  const canStretchSearch = !compactSearch && !narrow && bounds.width >= 1040 && overflowTier === 0

  // Reset fallback overflow tier whenever container width or layout-affecting props change
  useLayoutEffect(() => {
    setOverflowTier(0)
  }, [bounds.width, showLibraryControls, phoneOverview, viewMode, canArrange, sortLabel])

  useEffect(() => {
    if (collapsed || !canArrange) setArrangeOpen(false)
    if (collapsed) {
      setOverflowOpen(false)
      setSearchOpen(false)
      setSortMenuOpen(false)
    }
  }, [collapsed, canArrange])

  const openSortMenu = () => {
    if (sortMenuOpen) {
      setSortMenuOpen(false)
      return
    }
    const anchor = sortBtnRef.current?.getClientRects().length ? sortBtnRef.current : moreBtnRef.current
    setSortAnchor(anchor)
    setOverflowOpen(false)
    setArrangeOpen(false)
    setSearchOpen(false)
    setSortMenuOpen(true)
  }

  const [expandedWidth, setExpandedWidth] = useState(680)
  const [orbPos, setOrbPos] = useState<{ x: number; y: number } | null>(null)
  const [dockEdge, setDockEdge] = useState<DockEdge>(null)
  const [orbHovered, setOrbHovered] = useState(false)
  const [dragging, setDragging] = useState(false)

  const dragRef = useRef<{
    active: boolean
    moved: boolean
    pointerId: number
    startX: number
    startY: number
    initX: number
    initY: number
  }>({ active: false, moved: false, pointerId: -1, startX: 0, startY: 0, initX: 0, initY: 0 })

  const boundsRef = useRef(bounds)
  boundsRef.current = bounds

  const [room,setRoom]=useState({left:12,right:944,below:42})
  const [draft,project]=useState<BarPoint>()
  const gesture=useRef<{id:number;dx:number;dy:number;start:BarPoint;point?:BarPoint}|undefined>(undefined)
  // Track stage viewport bounds
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const left=document.querySelector('.cs-titlebar-left')
    const right=document.querySelector('.cs-titlebar-right')
    const update = () => {
      const stage=el.getBoundingClientRect(),l=left?.getBoundingClientRect(),r=right?.getBoundingClientRect()
      const next={left:(l?.right??0)-stage.left+10,right:(r?.left??innerWidth)-stage.left-10,
        below:Math.max(42,Math.ceil(Math.max(l?.bottom??0,r?.bottom??0)-stage.top+6))}
      setRoom(old=>old.left===next.left&&old.right===next.right&&old.below===next.below?old:next)
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0 && h > 0) setBounds(prev => prev.width === w && prev.height === h ? prev : { width: w, height: h })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if(left)ro.observe(left)
    if(right)ro.observe(right)
    return () => ro.disconnect()
  }, [])

  // Measure expanded bar natural width cleanly and step down secondary items if content would clip
  useLayoutEffect(() => {
    if (collapsed) return
    const el = contentRef.current
    if (!el) return
    const maxW = Math.max(1, bounds.width - 24)
    const natural = Math.ceil(el.scrollWidth) + 16
    if (natural > maxW && overflowTier < 3) {
      setOverflowTier(prev => (prev < 3 ? ((prev + 1) as 0 | 1 | 2 | 3) : prev))
      return
    }
    setExpandedWidth(Math.min(natural, maxW))
  }, [
    collapsed, bounds.width, overflowTier, showLibraryControls, viewMode, assistantEnabled,
    search, searchFocused, rescanning, aiOnly, sortLabel, canArrange, phoneOverview, extraBadges
  ])

  // Global window pointer listeners for silky, never-sticky orb dragging
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d.active || e.pointerId !== d.pointerId) return
      if ((e.buttons & 1) === 0 && d.moved) {
        finishDrag()
        return
      }
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        d.moved = true
        setDragging(true)
      }
      const maxX = Math.max(EDGE_PAD, boundsRef.current.width - ORB_SIZE - EDGE_PAD)
      const maxY = Math.max(TOP_SAFE_PAD, boundsRef.current.height - ORB_SIZE - EDGE_PAD)
      setOrbPos({
        x: clamp(d.initX + dx, EDGE_PAD, maxX),
        y: clamp(d.initY + dy, TOP_SAFE_PAD, maxY)
      })
    }

    const finishDrag = () => {
      const d = dragRef.current
      if (!d.active) return
      const wasMoved = d.moved
      d.active = false
      d.moved = false
      d.pointerId = -1
      setDragging(false)

      if (wasMoved) {
        setOrbPos(curr => {
          if (!curr) return curr
          const maxX = Math.max(EDGE_PAD, boundsRef.current.width - ORB_SIZE - EDGE_PAD)
          const maxY = Math.max(EDGE_PAD, boundsRef.current.height - ORB_SIZE - EDGE_PAD)
          let nx = clamp(curr.x, EDGE_PAD, maxX)
          let ny = clamp(curr.y, EDGE_PAD, maxY)
          let edge: DockEdge = null

          if (nx <= EDGE_PAD + SNAP_THRESHOLD) {
            nx = 0
            edge = 'left'
          } else if (maxX - nx <= SNAP_THRESHOLD) {
            nx = boundsRef.current.width - ORB_SIZE
            edge = 'right'
          } else if (maxY - ny <= SNAP_THRESHOLD) {
            ny = boundsRef.current.height - ORB_SIZE
            edge = 'bottom'
          }
          setDockEdge(edge)
          return { x: nx, y: ny }
        })
      } else {
        setDockEdge(null)
        onSetCollapsed(false)
      }
    }

    const onUp = (e: PointerEvent) => {
      if (dragRef.current.active && (e.pointerId === dragRef.current.pointerId || e.button === 0)) {
        finishDrag()
      }
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', finishDrag)
    window.addEventListener('blur', finishDrag)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', finishDrag)
      window.removeEventListener('blur', finishDrag)
    }
  }, [onSetCollapsed])

  const defaultOrbX = Math.max(EDGE_PAD, bounds.width - ORB_SIZE - EDGE_PAD - 4)
  const defaultOrbY = TOP_SAFE_PAD
  let safeOrbX = clamp(orbPos?.x ?? defaultOrbX, 0, Math.max(0, bounds.width - ORB_SIZE))
  let safeOrbY = clamp(orbPos?.y ?? defaultOrbY, TOP_SAFE_PAD, Math.max(TOP_SAFE_PAD, bounds.height - ORB_SIZE))

  const isTucked = collapsed && Boolean(dockEdge) && !orbHovered && !dragging && !orbDropActive
  if (isTucked) {
    if (dockEdge === 'left') safeOrbX = -ORB_SIZE * 0.52
    else if (dockEdge === 'right') safeOrbX = bounds.width - ORB_SIZE * 0.48
    else if (dockEdge === 'bottom') safeOrbY = bounds.height - ORB_SIZE * 0.48
  }

  const safeExpandedWidth = Math.min(expandedWidth, Math.max(1, bounds.width - 24))
  const area={...bounds,...room}
  const expanded=fitToolbar(area,safeExpandedWidth,draft??toolbarPosition)
  const barX = collapsed ? safeOrbX : expanded.x
  const barY = collapsed ? safeOrbY : expanded.y
  const control='button,input,textarea,select,a,label,[role="button"],.cs-zoom-inline,.cs-search-box,[contenteditable]'
  const finishBar=(save:boolean)=>{
    const moved=gesture.current?.point
    gesture.current=undefined
    project(undefined)
    if(save&&moved)onBarMove?.(fitToolbar(area,safeExpandedWidth,moved))
  }
  useEffect(()=>{
    const abort=()=>{gesture.current=undefined;project(undefined)}
    window.addEventListener('blur',abort)
    return ()=>window.removeEventListener('blur',abort)
  },[])
  const moveBar=(e:ReactPointerEvent<HTMLDivElement>)=>{
    const d=gesture.current
    if(!d||e.pointerId!==d.id)return
    if(!(e.buttons&1)){finishBar(true);return}
    const x=e.clientX-d.dx,y=e.clientY-d.dy
    if(!d.point&&Math.hypot(x-d.start.x,y-d.start.y)<DRAG_THRESHOLD)return
    d.point=fitToolbar(area,safeExpandedWidth,{x,y})
    project(d.point)
  }
  const handleOrbPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    if (!collapsed) {
      if((e.target as Element).closest(control))return
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      gesture.current={id:e.pointerId,dx:e.clientX-barX,dy:e.clientY-barY,start:expanded}
      setOverflowOpen(false);setArrangeOpen(false);setSortMenuOpen(false);setSearchOpen(false)
      return
    }
    e.preventDefault()
    setDockEdge(null)
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initX: clamp(orbPos?.x ?? defaultOrbX, EDGE_PAD, Math.max(EDGE_PAD, bounds.width - ORB_SIZE - EDGE_PAD)),
      initY: clamp(orbPos?.y ?? defaultOrbY, TOP_SAFE_PAD, Math.max(TOP_SAFE_PAD, bounds.height - ORB_SIZE - EDGE_PAD))
    }
  }

  const dockClass = collapsed && dockEdge ? `dock-${dockEdge}` : ''
  const searchPlaceholder = compactSearch && !searchOpen ? ui("搜索标题、标签…") : ui("搜索标题、角色、标签、提示词…")
  const searchBox = (
    <div
      className={`cs-search-box ${searchFocused ? 'is-focused' : ''} ${canStretchSearch ? 'is-stretchable' : ''}`}
      onClick={e => e.stopPropagation()}
    >
      <Search size={13.5} className="cs-search-icon" />
      <input
        ref={searchRef}
        value={search}
        onChange={e => onSearchChange(e.target.value)}
        onFocus={() => {
          setSearchFocused(true)
          if (narrow) setSearchOpen(true)
        }}
        onBlur={() => setSearchFocused(false)}
        tabIndex={narrow && !searchOpen ? -1 : 0}
        placeholder={searchPlaceholder}
        title={ui("搜索标题、标签、提示词或模型 (Ctrl+K)")}
        aria-label={ui("搜索标题、标签、提示词或模型")}
      />
      {search && (
        <button
          type="button"
          className="cs-icon-btn cs-search-clear-btn"
          onClick={() => onSearchChange('')}
          aria-label={ui("清除搜索")}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )

  const zoomPercent = clamp(((scale - 150) / (270 - 150)) * 100, 0, 100)
  const zoomControl = phoneOverview || (showLibraryControls && viewMode === 'masonry') ? (
    <div className="cs-zoom-inline" title={ui("缩放画廊卡片 (Ctrl+滚轮)")}>
      <button type="button" className="cs-icon-btn cs-zoom-step-btn" disabled={scale <= 150} onClick={() => onScaleChange(Math.max(150, scale - 10))} aria-label={ui("缩小卡片")}>
        <Minus size={11.5} />
      </button>
      <input
        type="range"
        className="cs-zoom-slider"
        min={150}
        max={270}
        step={10}
        value={scale}
        style={{ '--slider-pct': `${zoomPercent.toFixed(1)}%` } as CSSProperties}
        onChange={e => onScaleChange(Number(e.target.value))}
        aria-label={ui("缩略图大小")}
      />
      <button type="button" className="cs-icon-btn cs-zoom-step-btn" disabled={scale >= 270} onClick={() => onScaleChange(Math.min(270, scale + 10))} aria-label={ui("放大卡片")}>
        <Plus size={11.5} />
      </button>
    </div>
  ) : null

  return (
    <div className="cs-floating-bar-wrap" ref={wrapRef}>
      <div
        ref={orbRef}
        className={`cs-floating-bar ${compactSearch ? 'cs-bar-compact' : ''} ${narrow ? 'cs-bar-narrow' : ''} ${veryNarrow ? 'cs-bar-very-narrow' : ''} ${collapsed ? 'collapsed' : ''} ${dragging ? 'dragging' : ''} ${dockClass} ${orbDropActive ? 'drop-active' : ''}`}
        style={{
          width: collapsed ? ORB_SIZE : safeExpandedWidth,
          maxWidth: 'calc(100% - 24px)',
          transform: `translate3d(${barX}px, ${barY}px, 0)${orbDropActive && collapsed ? ' scale(1.18)' : ''}`
        }}
        data-no-drag
        data-bar-moving={draft?'true':undefined}
        onPointerDown={handleOrbPointerDown}
        onPointerMove={moveBar}
        onPointerUp={e=>{if(gesture.current?.id===e.pointerId)finishBar(true)}}
        onPointerCancel={e=>{if(gesture.current?.id===e.pointerId)finishBar(false)}}
        onLostPointerCapture={e=>{if(gesture.current?.id===e.pointerId)finishBar(false)}}
        onDoubleClick={e => {
          if (collapsed) return
          if ((e.target as HTMLElement).closest(control)) return
          setOverflowOpen(false)
          onSetCollapsed(true)
        }}
        onMouseEnter={() => setOrbHovered(true)}
        onMouseLeave={() => setOrbHovered(false)}
        title={collapsed ? ui("点击展开工具栏 · 按住拖动可贴边半隐 · 拖入卡片一键收藏") : ui("双击空白处或按 \\ 键收起为悬浮球")}
      >
        <div className="cs-bar-content" ref={contentRef}>
          <span className="ir-bar-grip" title={ui("拖动工具栏 · 在更多菜单复位")}><GripVertical size={15}/></span>
          {narrow ? (
            <button
              ref={searchBtnRef}
              className={`cs-icon-btn cs-compact-search-button ${searchOpen || search ? 'active' : ''}`}
              aria-label={ui("搜索")}
              aria-expanded={searchOpen}
              onClick={e => {
                e.stopPropagation()
                setOverflowOpen(false)
                setArrangeOpen(false)
                setSortMenuOpen(false)
                if (searchOpen) {
                  searchRef.current?.blur()
                  setSearchOpen(false)
                } else {
                  setSearchOpen(true)
                  requestAnimationFrame(() => searchRef.current?.focus())
                }
              }}
            ><Search size={15} /></button>
          ) : searchBox}
          {assistantEnabled&&<AssistantTrigger beforeOpen={()=>{
            setSearchOpen(false)
            setSortMenuOpen(false)
            setOverflowOpen(false)
            setArrangeOpen(false)
          }}/>}

          {showLibraryControls && (
            <>
              {showQuickMediaPills && (
                <>
                  <span className="cs-bar-sep" />
                  <div className="cs-media-filter-group" role="group" aria-label={ui("媒体类型多选筛选")}>
                    <button
                      type="button"
                      className={`cs-media-pill ${mediaFilters.has('image') ? 'active' : ''}`}
                      title={ui("筛选图片（支持多选组合）")}
                      aria-pressed={mediaFilters.has('image')}
                      onClick={() => onToggleMediaFilter('image')}
                    >
                      <FileImage size={13} />
                    </button>
                    <button
                      type="button"
                      className={`cs-media-pill ${mediaFilters.has('video') ? 'active' : ''}`}
                      title={ui("筛选视频（支持多选组合）")}
                      aria-pressed={mediaFilters.has('video')}
                      onClick={() => onToggleMediaFilter('video')}
                    >
                      <Film size={13} />
                    </button>
                    <button
                      type="button"
                      className={`cs-media-pill ${mediaFilters.has('audio') ? 'active' : ''}`}
                      title={ui("筛选音频（支持多选组合）")}
                      aria-pressed={mediaFilters.has('audio')}
                      onClick={() => onToggleMediaFilter('audio')}
                    >
                      <AudioLines size={13} />
                    </button>
                  </div>
                </>
              )}

              {!compactControls && (
                <button
                  ref={sortBtnRef}
                  className={`cs-ghost-btn cs-bar-sort-btn ${sortMenuOpen ? 'active' : ''}`}
                  title={ui("选择排序方式与升降序")}
                  aria-haspopup="menu"
                  aria-expanded={sortMenuOpen}
                  onClick={e => {
                    e.stopPropagation()
                    openSortMenu()
                  }}
                >
                  <ArrowDownUp size={13} />
                  {!veryNarrow && <span>{sortLabel}</span>}
                  <ChevronDown size={11} style={{ opacity: 0.72 }} />
                </button>
              )}
            </>
          )}

          {!compactControls && zoomControl}

          <span className="cs-bar-sep" />

          <button
            ref={moreBtnRef}
            className={`cs-icon-btn ${overflowOpen || aiOnly || (!showQuickMediaPills && mediaFilters.size > 0) ? 'active' : ''}`}
            title={ui("更多视图、筛选与工具")}
            aria-label={ui("更多工具操作")}
            aria-haspopup="menu"
            aria-expanded={overflowOpen}
            onClick={e => {
              e.stopPropagation()
              setArrangeOpen(false)
              setSortMenuOpen(false)
              setSearchOpen(false)
              setOverflowOpen(v => !v)
            }}
          ><MoreHorizontal size={15} /></button>

          {canArrange && showInlineArrange && (
            <button
              ref={arrangeBtnRef}
              className={`cs-icon-btn ${arrangeOpen ? 'active' : ''}`}
              data-tip={ui("一键整理画廊")}
              aria-label={ui("整理画廊")}
              aria-haspopup="menu"
              aria-expanded={arrangeOpen}
              onClick={e => {
                e.stopPropagation()
                setOverflowOpen(false)
                setSortMenuOpen(false)
                setSearchOpen(false)
                setArrangeOpen(v => !v)
              }}
            >
              <Sparkles size={14} />
            </button>
          )}

          {!veryNarrow && extraBadges}

          {!compactControls && (
            <button
              className={`cs-icon-btn ${sidebarOpen ? 'active' : ''}`}
              title={ui("展开/收起左侧抽屉 ([)")}
              aria-label={ui("切换左侧抽屉")}
              onClick={onToggleSidebar}
            ><PanelLeft size={15} /></button>
          )}

          {!compactControls && (
            <button
              className={`cs-icon-btn ${inspectorOpen ? 'active' : ''}`}
              title={ui("展开/收起右侧检查抽屉 (])")}
              aria-label={ui("切换检查抽屉")}
              onClick={onToggleInspector}
            >
              <PanelRight size={15} />
            </button>
          )}

          <button className="cs-primary-btn cs-bar-add-btn" onClick={onAddResource} aria-label={ui("添加")} title={ui("添加素材")}>
            <Plus size={13} />
            <span>{ui("添加")}</span>
          </button>

          <button
            className="cs-icon-btn cs-toolbar-collapse"
            title={ui("收起为可拖动悬浮球")}
            aria-label={ui("收起悬浮工具栏")}
            onClick={() => {
              setOverflowOpen(false)
              onSetCollapsed(true)
            }}
          >
            <Minimize2 size={13} />
          </button>
        </div>

        <div className="cs-orb-trigger" aria-hidden={!collapsed}>
          {orbDropActive ? <Heart size={18} fill="currentColor" /> : <SlidersHorizontal size={17} />}
        </div>
      </div>

      {/* Narrow-window search popover (Portal + 4-edge viewport clamped) */}
      <PortalPopover
        open={!collapsed && narrow && searchOpen}
        anchorEl={searchBtnRef.current}
        className="cs-toolbar-search-sheet open cs-portal-menu cs-anim-pop"
        align="start"
        minWidth={260}
        maxWidth={320}
        onClose={() => setSearchOpen(false)}
      >
        {searchBox}
      </PortalPopover>

      {/* Overflow menu (Portal + 4-edge viewport clamped, no redundant buttons) */}
      <PortalPopover
        open={!collapsed && overflowOpen}
        anchorEl={moreBtnRef.current}
        className="cs-toolbar-popup cs-portal-menu cs-anim-pop"
        role="menu"
        ariaLabel={ui("更多工具操作")}
        align="start"
        minWidth={210}
        maxWidth={240}
        onClose={() => setOverflowOpen(false)}
      >
        <div onClick={() => setOverflowOpen(false)}>
          <button type="button" data-toolbar-reset onClick={()=>onBarMove?.(undefined)}><RotateCcw size={14}/>{ui("复位工具栏位置")}</button>
          {showLibraryControls && (
            <>
              <div className="cs-toolbar-menu-navigation" role="group" aria-label={ui("历史导航")}>
                <button className="cs-icon-btn" title={ui("后退")} disabled={previousDisabled} onClick={onPrevious}><ArrowLeft size={15} /></button>
                <button className="cs-icon-btn" title={ui("前进")} disabled={nextDisabled} onClick={onNext}><ArrowRight size={15} /></button>
                {!showQuickMediaPills && (['image', 'video', 'audio'] as const).map((kind, index) => {
                  const Icon = [FileImage, Film, AudioLines][index]
                  const label = [ui("图片"), ui("视频"), ui("音频")][index]
                  return (
                    <button
                      key={kind}
                      className="cs-icon-btn"
                      title={ui("筛选{}", label)}
                      aria-pressed={mediaFilters.has(kind)}
                      onClick={e => { e.stopPropagation(); onToggleMediaFilter(kind) }}
                    >
                      <Icon size={15} />
                    </button>
                  )
                })}
              </div>
              <button className="cs-menu-item" role="menuitem" onClick={onToggleAiOnly}>
                <Sparkles size={14} />{aiOnly ? ui("显示全部素材") : ui("仅看 AI 素材")}
              </button>
              {compactControls && (
                <button className="cs-menu-item" role="menuitem" onClick={e => { e.stopPropagation(); openSortMenu() }}>
                  <ArrowDownUp size={14} />{ui("排序：")}{sortLabel}
                </button>
              )}
              <button className="cs-menu-item" role="menuitem" onClick={() => onSetViewMode(viewMode === 'list' ? 'masonry' : 'list')}>
                {viewMode === 'list' ? <Grid3X3 size={14} /> : <List size={14} />}
                {viewMode === 'list' ? ui("切回瀑布流视图") : ui("切到列表视图")}
              </button>
              <button className="cs-menu-item" role="menuitem" onClick={() => onSetViewMode('wall3d')}>
                <Orbit size={14} />{ui("进入 3D 照片墙")}
              </button>
              {viewMode === 'masonry' && (
                <button className="cs-menu-item" role="menuitem" onClick={onToggleCaptions}>
                  <Captions size={14} />{showCaptions ? ui("切回纯图模式") : ui("显示卡片标题")}
                </button>
              )}
              {canArrange && !showInlineArrange && (
                <>
                  <button className="cs-menu-item" role="menuitem" onClick={() => onArrange('compact')}><Grid3X3 size={14} />{ui("一键紧凑去空洞")}</button>
                  <button className="cs-menu-item" role="menuitem" onClick={() => onArrange('smart')}><LayoutGrid size={14} />{ui("按分辨率智能重排")}</button>
                  <button className="cs-menu-item" role="menuitem" onClick={() => onArrange('time')}><ArrowDownUp size={14} />{ui("按时间整理")}</button>
                </>
              )}
              <span className="cs-menu-divider" />
            </>
          )}
          {compactControls && (
            <>
              {zoomControl && <div className="cs-toolbar-menu-zoom" onClick={event => event.stopPropagation()}>{zoomControl}</div>}
              <button className="cs-menu-item" role="menuitem" onClick={onToggleSidebar}><PanelLeft size={14} />{ui("切换左侧抽屉")}</button>
              <button className="cs-menu-item" role="menuitem" onClick={onToggleInspector}><PanelRight size={14} />{ui("切换检查抽屉")}</button>
            </>
          )}
          {phoneOverview && (
            <button className="cs-menu-item" role="menuitem" onClick={() => onSetViewMode(viewMode === 'list' ? 'masonry' : 'list')}>
              {viewMode === 'list' ? <Grid3X3 size={14} /> : <List size={14} />}
              {viewMode === 'list' ? ui("相册网格视图") : ui("相册列表视图")}
            </button>
          )}
          {veryNarrow && extraBadges && <div className="cs-toolbar-overflow-badges">{extraBadges}</div>}
          <button className="cs-menu-item" role="menuitem" disabled={rescanning} onClick={onRescan}>
            <ScanSearch size={14} />{ui("重新扫描目录")}
          </button>
          {veryNarrow && (
            <button className="cs-menu-item" role="menuitem" onClick={() => onSetCollapsed(true)}>
              <Minimize2 size={14} />{ui("收起悬浮工具栏")}
            </button>
          )}
        </div>
      </PortalPopover>

      {/* Arrange gallery popover (Portal + 4-edge viewport clamped) */}
      <PortalPopover
        open={!collapsed && arrangeOpen}
        anchorEl={arrangeBtnRef.current}
        className="cs-toolbar-popup cs-portal-menu cs-anim-pop"
        role="menu"
        ariaLabel={ui("整理画廊")}
        align="start"
        minWidth={240}
        maxWidth={270}
        onClose={() => setArrangeOpen(false)}
      >
        <button className="cs-menu-item" role="menuitem" onClick={() => { onArrange('compact'); setArrangeOpen(false) }}>
          <Grid3X3 size={14} />{ui("一键紧凑去空洞（保留大卡尺寸）")}
        </button>
        <button className="cs-menu-item" role="menuitem" onClick={() => { onArrange('smart'); setArrangeOpen(false) }}>
          <LayoutGrid size={14} />{ui("按分辨率智能重排（大图前置）")}
        </button>
        <button className="cs-menu-item" role="menuitem" onClick={() => { onArrange('time'); setArrangeOpen(false) }}>
          <ArrowDownUp size={14} />{ui("按时间整理")}
        </button>
      </PortalPopover>

      {/* Frosted Sort Dropdown Menu (Portal + 4-edge viewport clamped) */}
      <PortalPopover
        open={!collapsed && sortMenuOpen}
        anchorEl={sortAnchor ?? sortBtnRef.current ?? moreBtnRef.current}
        className="cs-sort-menu open cs-portal-menu cs-anim-pop"
        role="menu"
        ariaLabel={ui("选择排序方式")}
        align="start"
        minWidth={192}
        maxWidth={228}
        onClose={() => setSortMenuOpen(false)}
      >
        {SORT_OPTIONS.map(opt => (
          <button
            key={opt.key}
            role="menuitemradio"
            aria-checked={sortMode === opt.key}
            className={`cs-sort-item ${sortMode === opt.key ? 'active' : ''}`}
            onClick={() => {
              onSelectSortMode(opt.key)
              setSortMenuOpen(false)
            }}
          >
            <span className="cs-sort-check">{sortMode === opt.key ? <Check size={13} strokeWidth={2.4} /> : null}</span>
            <span>{opt.label}</span>
          </button>
        ))}
        <span className="cs-menu-divider" />
        <button
          role="menuitemradio"
          aria-checked={sortDirection === 'desc'}
          className={`cs-sort-item ${sortDirection === 'desc' ? 'active' : ''}`}
          onClick={() => {
            onSelectSortDirection('desc')
            setSortMenuOpen(false)
          }}
        >
          <span className="cs-sort-check">{sortDirection === 'desc' ? <Check size={13} strokeWidth={2.4} /> : null}</span>
          <span>{ui("降序（从新到旧 / 大到小）")}</span>
        </button>
        <button
          role="menuitemradio"
          aria-checked={sortDirection === 'asc'}
          className={`cs-sort-item ${sortDirection === 'asc' ? 'active' : ''}`}
          onClick={() => {
            onSelectSortDirection('asc')
            setSortMenuOpen(false)
          }}
        >
          <span className="cs-sort-check">{sortDirection === 'asc' ? <Check size={13} strokeWidth={2.4} /> : null}</span>
          <span>{ui("升序（从旧到新 / 小到大）")}</span>
        </button>
      </PortalPopover>
    </div>
  )
})
