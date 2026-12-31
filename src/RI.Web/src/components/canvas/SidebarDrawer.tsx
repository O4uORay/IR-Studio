import { tr as ui, useInterfaceLanguage as useUiLocale, inEnglish } from '../../utils/uiLanguage.ts'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Camera, ScanLine, Paintbrush, Check, ChevronRight, CircleHelp, Disc3, Eye, EyeOff, Film, Filter,
  Folder, FolderHeart, LockKeyhole, Menu, Pencil, Plus, RefreshCw, RotateCcw, Settings, SlidersHorizontal, UserRound
} from 'lucide-react'
import type { Section } from '../../App'
import type { CustomSidebarFilter, FolderNode, SubfolderNode } from '../../types'
import { MUSIC_GROUP_LABELS, MUSIC_ROOT_ID, type CategoryAlbum, type MusicGroupType } from '../../utils/categoryAlbums'
import { iconFor } from '../../utils/iconFor'
import { PHONE_ROOT } from '../../utils/phoneVisibility'
import { normalizePath } from '../../utils/normalizePath'
import { PortalPopover } from './PortalPopover'
import { SidebarNotebookSection } from './SidebarNotebookSection'
import { resetArtDrawerWidth, setArtLeftSlotEl, startArtDrawerResize } from '../../utils/artWorkspaceStore'

export type NavTuple = readonly [Section, ReactNode, string, number | undefined]

import { HearthSceneWidget } from '../../themes/HearthSceneWidget'
import type { GeminiSkinId, ThemeDecorIntensity } from '../../themes/geminiSkins'

type SidebarDrawerProps = {
  skin?: GeminiSkinId
  themeDecor?: ThemeDecorIntensity
  windowActive?: boolean
  motionOff?: boolean
  open: boolean
  artMode?: boolean
  backdropImage?: string
  nav: readonly NavTuple[]
  hiddenSections: Set<string>
  customFilters: CustomSidebarFilter[]
  activeCustomFilterId?: string
  categoryAlbums: readonly CategoryAlbum[]
  categoryAlbumCounts: ReadonlyMap<string, number>
  activeCategoryAlbumId?: string
  section: Section
  folderId?: number
  activeSubfolderPath?: string
  folders: FolderNode[]
  phoneFolderIds: Set<number>
  onPhoneImport: () => void
  subfolders: SubfolderNode[]
  mutedFolderPaths: Set<string>
  appMenuOpen: boolean
  onToggleAppMenu: () => void
  onCloseAppMenu: () => void
  onNavigate: (section: Section) => void
  onSelectFolder: (id: number, subfolderPath?: string) => void
  onToggleMuteFolderPath: (path: string) => void
  onFolderContext: (x: number, y: number, node: FolderNode) => void
  onToggleHideSection: (key: Section) => void
  onResetDefaultSections: (group: 'library' | 'ai') => void
  onAddCustomFilter: (group: 'library' | 'ai') => void
  onSelectCustomFilter: (filter: CustomSidebarFilter) => void
  onCustomFilterContext: (x: number, y: number, filter: CustomSidebarFilter) => void
  collapsedCategoryIds: ReadonlySet<string>
  onToggleCategoryCollapsed: (id: string) => void
  onAddMediaCategory: (mediaType: NonNullable<CategoryAlbum['mediaType']>, parentId?: string) => void
  onAddCategoryAlbum: () => void
  onSmartMusic: () => void
  smartMusic: boolean
  onAddMusicGroup?: (kind: MusicGroupType) => void
  onSelectCategoryAlbum: (album: CategoryAlbum) => void
  onCategoryAlbumContext: (x: number, y: number, album: CategoryAlbum) => void
  onSnap: () => void
  onAddResource: () => void
  onAddCollection: () => void
  onForge?: () => void
  onOpenCutout?: () => void
  onOpenImageStudio?: () => void
  onOpenVideoStudio?: () => void
  onOpenSettings: () => void
  onDedupe?: () => void
  onOpenAbout: () => void
  onRandomBrowse: () => void
  onClose: () => void
}

// Keep the grid wrapper for both directions of the existing collapse transition.
function LazyFolderContents({ open, children }: { open: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(open)
  useEffect(() => { if (open) setVisited(true) }, [open])
  return <div className="cs-collapse-inner">{(open || visited) && children}</div>
}

function SubfolderBranch({
  workspaceNodeId,
  allSubfolders,
  parentPath,
  depth,
  activeSubfolderPath,
  openSubPaths,
  mutedPaths,
  onToggleSubOpen,
  onSelectSubfolder,
  onToggleMute
}: {
  workspaceNodeId: number
  allSubfolders: SubfolderNode[]
  parentPath: string | null
  depth: number
  activeSubfolderPath?: string
  openSubPaths: Set<string>
  mutedPaths: Set<string>
  onToggleSubOpen: (path: string) => void
  onSelectSubfolder: (workspaceNodeId: number, path: string) => void
  onToggleMute: (path: string) => void
}) {
  useUiLocale()

  const parentKey = parentPath == null ? null : normalizePath(parentPath)
  const children = allSubfolders.filter(
    s => s.workspaceNodeId === workspaceNodeId && (s.parentPath ? normalizePath(s.parentPath) : null) === parentKey
  )
  if (!children.length) return null

  return (
    <>
      {children.map(sub => {
        const key = normalizePath(sub.path)
        const hasChildren = allSubfolders.some(
          c => c.workspaceNodeId === workspaceNodeId && Boolean(c.parentPath && normalizePath(c.parentPath) === key)
        )
        const isOpen = openSubPaths.has(key)
        const isActive = Boolean(activeSubfolderPath && normalizePath(activeSubfolderPath) === key)
        const isMuted = mutedPaths.has(key)

        return (
          <div key={sub.id}>
            <div
              className={`cs-folder-row ${isActive ? 'active' : ''} ${isMuted ? 'is-muted' : ''}`}
              style={{ paddingLeft: 6 + Math.min(depth, 4) * 6 }}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSubfolder(workspaceNodeId, sub.path)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onSelectSubfolder(workspaceNodeId, sub.path) }}
            >
              <span
                className={`cs-folder-chevron ${isOpen ? 'open' : ''}`}
                onClick={e => {
                  if (!hasChildren) return
                  e.stopPropagation()
                  onToggleSubOpen(key)
                }}
              >
                {hasChildren ? <ChevronRight size={13} /> : null}
              </span>
              <span className="cs-side-icon">
                <Folder size={14} />
              </span>
              <span className="cs-side-label" title={sub.name}>{sub.name}</span>
              <span className="cs-side-count">{sub.totalCount}</span>
              <button
                type="button"
                className={`cs-folder-eye ${isMuted ? 'muted' : ''}`}
                aria-label={isMuted ? ui("已隐藏，点击恢复显示") : ui("隐藏此文件夹素材")}
                data-tip={isMuted ? ui("已隐藏，点击恢复显示") : ui("隐藏此文件夹素材")}
                onKeyDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation()
                  onToggleMute(sub.path)
                }}
              >
                {isMuted ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
            {hasChildren && (
              <div className={`cs-collapse-wrap ${isOpen ? 'open' : ''}`} aria-hidden={!isOpen}>
                <LazyFolderContents open={isOpen}>
                  <SubfolderBranch
                    workspaceNodeId={workspaceNodeId}
                    allSubfolders={allSubfolders}
                    parentPath={sub.path}
                    depth={depth + 1}
                    activeSubfolderPath={activeSubfolderPath}
                    openSubPaths={openSubPaths}
                    mutedPaths={mutedPaths}
                    onToggleSubOpen={onToggleSubOpen}
                    onSelectSubfolder={onSelectSubfolder}
                    onToggleMute={onToggleMute}
                  />
                </LazyFolderContents>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

function FolderBranch({
  nodes,
  subfolders,
  parentId,
  depth,
  activeId,
  activeSubfolderPath,
  openIds,
  openSubPaths,
  mutedPaths,
  onToggleOpen,
  onToggleSubOpen,
  onSelect,
  onToggleMute,
  onContext
}: {
  nodes: FolderNode[]
  subfolders: SubfolderNode[]
  parentId?: number
  depth: number
  activeId?: number
  activeSubfolderPath?: string
  openIds: Set<number>
  openSubPaths: Set<string>
  mutedPaths: Set<string>
  onToggleOpen: (id: number) => void
  onToggleSubOpen: (path: string) => void
  onSelect: (id: number, subfolderPath?: string) => void
  onToggleMute: (path: string) => void
  onContext: (x: number, y: number, node: FolderNode) => void
}) {
  useUiLocale()

  const children = nodes.filter(n => (n.parentId ?? undefined) === parentId)
  if (!children.length) return null
  return (
    <>
      {children.map(node => {
        const hasChildNodes = nodes.some(n => n.parentId === node.id)
        const hasSubfolders = subfolders.some(s => s.workspaceNodeId === node.id && !s.parentPath)
        const hasChildren = hasChildNodes || hasSubfolders
        const isOpen = openIds.has(node.id)
        const rootKey = node.rootPath ? normalizePath(node.rootPath) : undefined
        const isMuted = Boolean(rootKey && mutedPaths.has(rootKey))
        const isActive = activeId === node.id && !activeSubfolderPath

        return (
          <div key={node.id}>
            <div
              className={`cs-folder-row ${isActive ? 'active' : ''} ${isMuted ? 'is-muted' : ''}`}
              style={{ paddingLeft: 6 + Math.min(depth, 4) * 6 }}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(node.id, undefined)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onSelect(node.id, undefined) }}
              onContextMenu={e => {
                e.preventDefault()
                onContext(e.clientX, e.clientY, node)
              }}
            >
              <span
                className={`cs-folder-chevron ${isOpen ? 'open' : ''}`}
                onClick={e => {
                  if (!hasChildren) return
                  e.stopPropagation()
                  onToggleOpen(node.id)
                }}
              >
                {hasChildren ? <ChevronRight size={13} /> : null}
              </span>
              <span className="cs-side-icon" style={{ color: node.color }}>
                {iconFor(node.icon, 15)}
              </span>
              <span className="cs-side-label" title={node.name}>{node.name}</span>
              {node.count > 0 && <span className="cs-side-count">{node.count}</span>}
              {node.rootPath && (
                <button
                  type="button"
                  className={`cs-folder-eye ${isMuted ? 'muted' : ''}`}
                  aria-label={isMuted ? ui("已隐藏，点击恢复显示") : ui("隐藏此文件夹素材")}
                  data-tip={isMuted ? ui("已隐藏，点击恢复显示") : ui("隐藏此文件夹素材")}
                  onKeyDown={e => e.stopPropagation()}
                  onClick={e => {
                    e.stopPropagation()
                    onToggleMute(node.rootPath!)
                  }}
                >
                  {isMuted ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              )}
            </div>

            {hasChildren && (
              <div className={`cs-collapse-wrap ${isOpen ? 'open' : ''}`} aria-hidden={!isOpen}>
                <LazyFolderContents open={isOpen}>
                  {hasChildNodes && (
                    <FolderBranch
                      nodes={nodes}
                      subfolders={subfolders}
                      parentId={node.id}
                      depth={depth + 1}
                      activeId={activeId}
                      activeSubfolderPath={activeSubfolderPath}
                      openIds={openIds}
                      openSubPaths={openSubPaths}
                      mutedPaths={mutedPaths}
                      onToggleOpen={onToggleOpen}
                      onToggleSubOpen={onToggleSubOpen}
                      onSelect={onSelect}
                      onToggleMute={onToggleMute}
                      onContext={onContext}
                    />
                  )}

                  {hasSubfolders && (
                    <SubfolderBranch
                      workspaceNodeId={node.id}
                      allSubfolders={subfolders}
                      parentPath={null}
                      depth={depth + 1}
                      activeSubfolderPath={activeSubfolderPath}
                      openSubPaths={openSubPaths}
                      mutedPaths={mutedPaths}
                      onToggleSubOpen={onToggleSubOpen}
                      onSelectSubfolder={onSelect}
                      onToggleMute={onToggleMute}
                    />
                  )}
                </LazyFolderContents>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

export const SidebarDrawer = memo(function SidebarDrawer({
  open,
  artMode = false,
  skin,
  themeDecor = 'gentle',
  windowActive = true,
  motionOff = false,
  backdropImage,
  nav,
  hiddenSections,
  customFilters,
  activeCustomFilterId,
  categoryAlbums,
  categoryAlbumCounts,
  activeCategoryAlbumId,
  section,
  folderId,
  activeSubfolderPath,
  folders,
  subfolders,
  mutedFolderPaths,
  appMenuOpen,
  onToggleAppMenu,
  onCloseAppMenu,
  onNavigate,
  onSelectFolder,
  onToggleMuteFolderPath,
  onFolderContext,
  onToggleHideSection,
  onResetDefaultSections,
  onAddCustomFilter,
  onSelectCustomFilter,
  onCustomFilterContext,
  onAddCategoryAlbum,
  smartMusic, onSmartMusic,
  onAddMusicGroup,
  collapsedCategoryIds,
  onToggleCategoryCollapsed,
  onAddMediaCategory,
  onSelectCategoryAlbum,
  onCategoryAlbumContext,
  phoneFolderIds,
  onPhoneImport,
  onSnap, onAddResource,
  onAddCollection,
  onForge,
  onOpenCutout, onOpenImageStudio,
  onOpenVideoStudio,
  onOpenSettings,
  onDedupe, onOpenAbout,
  onRandomBrowse,
  onClose
}: SidebarDrawerProps) {
  useUiLocale()

  const [openIds, setOpenIds] = useState<Set<number>>(() => new Set())
  const [openSubPaths, setOpenSubPaths] = useState<Set<string>>(() => new Set())
  const [manageMenu, setManageMenu] = useState<{ group: 'library'; anchor: HTMLButtonElement } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<'library' | 'albums' | 'notebook' | 'folders'>>(() => new Set())
  const appMenuBtnRef = useRef<HTMLButtonElement>(null)

  const toggleGroup = (g: 'library' | 'albums' | 'notebook' | 'folders') => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(g)) next.delete(g)
      else next.add(g)
      return next
    })
  }

  useEffect(() => {
    if (!open) setManageMenu(null)
  }, [open])

  // Auto-expand active folder when selecting a subfolder
  useEffect(() => {
    if (folderId != null && activeSubfolderPath) {
      setOpenIds(prev => (prev.has(folderId) ? prev : new Set(prev).add(folderId)))
    }
  }, [folderId, activeSubfolderPath])

  const toggleOpen = (id: number) => {
    setOpenIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSubOpen = (pathKey: string) => {
    setOpenSubPaths(prev => {
      const next = new Set(prev)
      if (next.has(pathKey)) next.delete(pathKey)
      else next.add(pathKey)
      return next
    })
  }

  const folderActions = useRef({ onSelectFolder, onToggleMuteFolderPath, onFolderContext })
  folderActions.current = { onSelectFolder, onToggleMuteFolderPath, onFolderContext }
  const folderTree = useMemo(() => (
    <FolderBranch
      nodes={folders.filter(node => node.linkedFolderId == null || !phoneFolderIds.has(node.linkedFolderId))}
      subfolders={subfolders}
      depth={0}
      activeId={folderId}
      activeSubfolderPath={activeSubfolderPath}
      openIds={openIds}
      openSubPaths={openSubPaths}
      mutedPaths={mutedFolderPaths}
      onToggleOpen={toggleOpen}
      onToggleSubOpen={toggleSubOpen}
      onSelect={(id, path) => folderActions.current.onSelectFolder(id, path)}
      onToggleMute={path => folderActions.current.onToggleMuteFolderPath(path)}
      onContext={(x, y, node) => folderActions.current.onFolderContext(x, y, node)}
    />
  ), [folders, phoneFolderIds, subfolders, folderId, activeSubfolderPath, openIds, openSubPaths, mutedFolderPaths])

  const libraryNav = nav
  const phoneHidden = mutedFolderPaths.has(PHONE_ROOT)
  const phoneLabel = phoneHidden ? ui("显示手机素材") : ui("隐藏手机素材")
  const visibleNav = libraryNav.filter(([key]) => !hiddenSections.has(key))
  const libraryCustom = customFilters.filter(f => f.group === 'library')
  const ordinaryAlbums = categoryAlbums.filter(album => !album.mediaType)
  const mediaChildren = useMemo(() => {
    const children = new Map<string, CategoryAlbum[]>()
    for (const album of categoryAlbums) {
      if (!album.mediaType || album.id === MUSIC_ROOT_ID) continue
      const parent = album.parentId ? `album:${album.parentId}` : `root:${album.mediaType}`
      const siblings = children.get(parent)
      if (siblings) siblings.push(album)
      else children.set(parent, [album])
    }
    return children
  }, [categoryAlbums])

  const [manualOpen,setManualOpen] = useState(false)
  function renderMediaRow(sectionKey: NonNullable<CategoryAlbum['mediaType']> | 'music', icon: ReactNode, label: string,
    count: number | undefined, depth: number, album?: CategoryAlbum): ReactNode {
    const isMusic = sectionKey === 'music'
    const id = album?.id ?? (isMusic ? MUSIC_ROOT_ID : sectionKey)
    const children = mediaChildren.get(album || isMusic ? `album:${id}` : `root:${id}`)
    const expanded = !collapsedCategoryIds.has(id)
    const active = album ? activeCategoryAlbumId === id
      : !smartMusic && section === sectionKey && !folderId && !activeCustomFilterId && !activeCategoryAlbumId
    return (
      <div key={id}>
        <div className={`cs-folder-row cs-media-category-row ${active ? 'active' : ''}`}
          style={{ paddingLeft: 4 + Math.min(depth, 5) * 10 }}
          onContextMenu={album ? event => {
            event.preventDefault()
            onCategoryAlbumContext(event.clientX, event.clientY, album)
          } : undefined}>
          {!album || children?.length ? (
            <button type="button" className={`cs-folder-chevron ${expanded ? 'open' : ''}`}
              aria-expanded={expanded} aria-label={`${expanded ? ui("收起") : ui("展开")}${label}`}
              onClick={() => onToggleCategoryCollapsed(id)}>
              <ChevronRight size={12} />
            </button>
          ) : <span className="cs-folder-chevron" />}
          <button type="button" className={`cs-side-item cs-media-category-select ${active ? 'active' : ''}`} data-category-album-id={album?.id}
            title={label} onClick={() => album ? onSelectCategoryAlbum(album) : onNavigate(sectionKey)}>
            <span className="cs-side-icon">{icon}</span>
            <span className="cs-side-label">{label}</span>
            {count !== undefined && <span className="cs-side-count">{count}</span>}
          </button>
          {isMusic ? !album && onAddMusicGroup && (
            (['album', 'artist'] as const).map(kind => {
              const Icon = kind === 'album' ? Disc3 : UserRound
              const title = ui("新建{}", ui(MUSIC_GROUP_LABELS[kind]))
              return (
                <button key={kind} type="button" className="cs-media-category-add" title={title} aria-label={title}
                  onClick={() => {setManualOpen(true); onAddMusicGroup(kind)}}>
                  <Icon size={13} />
                </button>
              )
            })
          ) : (
            <button type="button" className="cs-media-category-add" title={ui("新建子分类")} aria-label={ui("在{}下新建子分类", label)}
              onClick={() => onAddMediaCategory(sectionKey, album?.id)}>
              <Plus size={13} />
            </button>
          )}
        </div>
        {expanded && isMusic && !album && (
          <div className={`cs-folder-row cs-media-category-row ${smartMusic ? 'active' : ''}`} style={{paddingLeft:14}}>
            <button type="button" aria-expanded={manualOpen} aria-label={ui("手动音乐分组")}
              className={`cs-folder-chevron ${manualOpen ? 'open' : ''}`} onClick={() => setManualOpen(v => !v)}>
              <ChevronRight size={12}/>
            </button>
            <button className={`cs-side-item cs-media-category-select ${smartMusic ? 'active' : ''}`} onClick={()=>{onSmartMusic()}}>
              <span className="cs-side-icon"><Disc3 size={14}/></span><span className="cs-side-label cs-artist-link" title={ui("歌手与专辑")}>{ui("歌手与专辑")}</span>
            </button>
          </div>
        )}
        {expanded && (!isMusic || manualOpen) && children?.map(child => {
          const Icon = child.musicGroup === 'album' ? Disc3 : child.musicGroup === 'artist' ? UserRound : Folder
          return renderMediaRow(sectionKey, <Icon size={14} />, child.name,
            categoryAlbumCounts.get(child.id) ?? 0, depth + (isMusic ? 2 : 1), child)
        })}
      </div>
    )
  }

  if (artMode) {
    return (
      <aside className={`cs-sidebar cs-sidebar-art ${open ? 'open' : ''}`} aria-hidden={!open} aria-label={ui("画册画页抽屉")}>
        <button
          type="button"
          className="cs-drawer-handle"
          title={ui("收起左侧画页抽屉 ([)")}
          aria-label={ui("收起左侧画页抽屉")}
          onClick={onClose}
        />
        <div
          className="cs-art-resize-edge left"
          role="separator"
          aria-orientation="vertical"
          aria-label={ui("拖动调整左侧画页抽屉宽度")}
          title={ui("拖动调整宽度 · 双击复位")}
          onPointerDown={e => startArtDrawerResize('left', e)}
          onDoubleClick={() => resetArtDrawerWidth('left')}
        />
        <div className="cs-art-drawer-slot" ref={setArtLeftSlotEl} />
        {backdropImage && (
          <div className="cs-drawer-static-blur" aria-hidden="true">
            <div className="cs-drawer-static-blur-img" style={{ backgroundImage: backdropImage }} />
          </div>
        )}
      </aside>
    )
  }

  return (
    <aside className={`cs-sidebar ${open ? 'open' : ''}`} aria-hidden={!open}>
      <button
        type="button"
        className="cs-drawer-handle"
        title={ui("收起左侧导航栏 ([)")}
        aria-label={ui("收起左侧导航栏")}
        onClick={onClose}
      />
      <div className="cs-sidebar-top">
        <button
          ref={appMenuBtnRef}
          type="button"
          className={`cs-icon-btn ${appMenuOpen ? 'active' : ''}`}
          title={ui("应用菜单")}
          aria-label={ui("应用菜单")}
          aria-haspopup="menu"
          aria-expanded={appMenuOpen}
          onClick={e => {
            e.stopPropagation()
            setManageMenu(null)
            onToggleAppMenu()
          }}
        >
          <Menu size={16} />
        </button>
        <PortalPopover
          open={open && appMenuOpen}
          anchorEl={appMenuBtnRef.current}
          className="cs-dropdown cs-portal-menu cs-anim-pop"
          role="menu"
          ariaLabel={ui("应用菜单")}
          align="start"
          minWidth={188}
          maxWidth={220}
          onClose={onCloseAppMenu}
        >
          <button
            className="cs-menu-item"
            role="menuitem"
            onClick={() => { onCloseAppMenu(); onAddResource() }}
          >
            <Plus size={15} />{ui("添加素材")}
          </button>
          <button
            className="cs-menu-item"
            role="menuitem"
            onClick={() => { onCloseAppMenu(); onOpenSettings() }}
          >
            <Settings size={15} />{ui("偏好设置")}
          </button>
          <details className="ir-creative">
            <summary className="cs-menu-item" role="menuitem" data-open-creative-tools><Paintbrush size={15}/><span>{inEnglish()?'Creative tools':ui('创作工具')}</span><ChevronRight size={13}/></summary>
          <button className="cs-menu-item" role="menuitem" disabled={!onForge} onClick={()=>{onCloseAppMenu();onForge?.()}}>
            <SlidersHorizontal size={15}/>{ui("格式工坊")}
          </button>
          {onOpenImageStudio && (
            <button className="cs-menu-item" role="menuitem" data-open-image-studio="true" onClick={() => { onCloseAppMenu(); onOpenImageStudio() }}>
              <Pencil size={15} />{ui("IR Prism 专业调色")}
            </button>
          )}
          {onOpenVideoStudio && (
            <button className="cs-menu-item" role="menuitem" data-open-video-studio="true" onClick={() => { onCloseAppMenu(); onOpenVideoStudio() }}>
              <Film size={15} />IR Cut · {ui("视频剪辑与调色")}
            </button>
          )}
          {onOpenCutout&&<button className="cs-menu-item" role="menuitem" data-open-person-cutout
            onClick={()=>{onCloseAppMenu();onOpenCutout()}}><ScanLine size={15}/>{inEnglish()?'Cut out person':ui('人物抠图')}</button>}
          </details>
          <button className="cs-menu-item" role="menuitem" onClick={()=>{onCloseAppMenu();onSnap()}}>
            <Camera size={15}/>{ui("截图与贴图")}
          </button>
          <span className="cs-menu-divider" />
          <button
            className="cs-menu-item"
            role="menuitem"
            onClick={() => { onCloseAppMenu(); onOpenAbout() }}
          >
            <CircleHelp size={15} />{ui("关于 IR Studio")}
          </button>
        </PortalPopover>
      </div>

      <div className="cs-sidebar-scroll">
        {onDedupe && <button className="cs-menu-item" onClick={onDedupe}><Filter size={14}/>{ui("智能去重")}</button>}
        {/* 资源库分组 */}
        <div className="cs-side-heading">
          <button
            type="button"
            className="cs-side-group-toggle"
            onClick={() => toggleGroup('library')}
          >
            <span className={`cs-folder-chevron ${!collapsedGroups.has('library') ? 'open' : ''}`}>
              <ChevronRight size={12} />
            </span>
            <span>{ui("资源库")}</span>
          </button>
          <div className="cs-side-heading-actions">
            <button
              type="button"
              title={ui("管理内置分组显隐")}
              aria-label={ui("管理资源库分组显隐")}
              aria-haspopup="menu"
              aria-expanded={manageMenu?.group === 'library'}
              onClick={e => {
                e.stopPropagation()
                const anchor = e.currentTarget
                setManageMenu(curr => (curr?.group === 'library' ? null : { group: 'library', anchor }))
              }}
            >
              <SlidersHorizontal size={12} />
            </button>
            <button type="button" title={ui("新建自定义快捷视图")} aria-label={ui("新建自定义快捷视图")} onClick={() => onAddCustomFilter('library')}>
              <Plus size={13} />
            </button>
          </div>
        </div>

        <div className={`cs-collapse-wrap ${!collapsedGroups.has('library') ? 'open' : ''}`}>
          <div className="cs-collapse-inner">
            {visibleNav.map(([key, icon, label, count]) => key === 'image' || key === 'video' || key === 'audio' || key === 'music'
              ? renderMediaRow(key, icon, label, count, 0) : key === 'phone' ? (
              <div key={key} className="cs-phone-nav">
                <button type="button" className={'cs-side-item' + (section === 'phone' ? ' active' : '')}
                  onClick={() => onNavigate('phone')}>
                  <span className="cs-side-icon">{icon}</span>
                  <span className="cs-side-label">{label}</span>
                </button>
                <button type="button" className="cs-icon-btn cs-phone-visibility"
                  data-tip={phoneLabel} aria-label={phoneLabel} aria-pressed={phoneHidden}
                  onClick={() => onToggleMuteFolderPath(PHONE_ROOT)}>
                  {phoneHidden ? <EyeOff size={14}/> : <Eye size={14}/>}
                </button>
              </div>
            ) : (
              <button
                key={key}
                className={`cs-side-item ${section === key && !folderId && !activeCustomFilterId && !activeCategoryAlbumId ? 'active' : ''}`}
                data-import-target={['all','image','video','audio','music','favorite'].includes(key)?key:undefined}
                onClick={() => onNavigate(key)}
              >
                <span className="cs-side-icon">{icon}</span>
                <span className="cs-side-label">{label}</span>
                {count !== undefined && <span className="cs-side-count">{count}</span>}
              </button>
            ))}

            {!hiddenSections.has('phone') && section === 'phone' && (
              <button className="cs-side-item" onClick={onPhoneImport}>
                <span className="cs-side-icon"><Plus size={14} /></span>
                <span className="cs-side-label">{ui("导入手机相册")}</span>
              </button>
            )}
            {libraryCustom.map(f => (
              <button
                key={f.id}
                className={`cs-side-item ${activeCustomFilterId === f.id ? 'active' : ''}`}
                onClick={() => onSelectCustomFilter(f)}
                onContextMenu={e => {
                  e.preventDefault()
                  onCustomFilterContext(e.clientX, e.clientY, f)
                }}
              >
                <span className="cs-side-icon"><Filter size={14} /></span>
                <span className="cs-side-label">{f.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 独立分类相册区块（纯虚拟归类，绝不移动本地原文件） */}
        <div className="cs-side-heading">
          <button
            type="button"
            className="cs-side-group-toggle"
            onClick={() => toggleGroup('albums')}
          >
            <span className={`cs-folder-chevron ${!collapsedGroups.has('albums') ? 'open' : ''}`}>
              <ChevronRight size={12} />
            </span>
            <span>{ui("分类相册")}</span>
          </button>
          <button type="button" title={ui("新建分类相册")} aria-label={ui("新建分类相册")} onClick={onAddCategoryAlbum}>
            <Plus size={13} />{ui("新建")}
          </button>
        </div>

        <div className={`cs-collapse-wrap ${!collapsedGroups.has('albums') ? 'open' : ''}`}>
          <div className="cs-collapse-inner">
            {ordinaryAlbums.length > 0 ? (
              ordinaryAlbums.map(album => {
                const count = categoryAlbumCounts.get(album.id) ?? 0
                return (
                  <button
                    key={album.id}
                    type="button"
                    data-category-album-id={album.id}
                    className={`cs-side-item ${activeCategoryAlbumId === album.id ? 'active' : ''}`}
                    onClick={() => onSelectCategoryAlbum(album)}
                    onContextMenu={e => {
                      e.preventDefault()
                      onCategoryAlbumContext(e.clientX, e.clientY, album)
                    }}
                  >
                    <span className="cs-side-icon"><FolderHeart size={14} /></span>
                    <span className="cs-side-label" title={album.name}>{album.name}</span>
                    <span className="cs-side-count">{count}</span>
                  </button>
                )
              })
            ) : (
              <button type="button" className="cs-side-item cs-side-empty-trigger" onClick={onAddCategoryAlbum}>
                <span className="cs-side-icon"><Plus size={14} /></span>
                <span className="cs-side-label">{ui("新建分类相册")}</span>
              </button>
            )}
          </div>
        </div>

        {/* 独立笔记本分组（自主订阅 notebookStore，绝不触发画廊重渲染） */}
        <SidebarNotebookSection
          collapsed={collapsedGroups.has('notebook')}
          activeInNotebook={section === 'notebook'}
          onToggleCollapsed={() => toggleGroup('notebook')}
          onOpenNotebook={() => onNavigate('notebook')}
        />

        {/* 素材文件夹多级目录树 */}
        <div className="cs-side-heading" data-import-target="all">
          <button
            type="button"
            className="cs-side-group-toggle"
            onClick={() => toggleGroup('folders')}
          >
            <span className={`cs-folder-chevron ${!collapsedGroups.has('folders') ? 'open' : ''}`}>
              <ChevronRight size={12} />
            </span>
            <span>{ui("素材文件夹")}</span>
          </button>
          <button type="button" title={ui("新建素材集合")} onClick={onAddCollection}><Plus size={13} />{ui("新建")}</button>
        </div>
        <div className={`cs-collapse-wrap ${!collapsedGroups.has('folders') ? 'open' : ''}`}>
          <div className="cs-collapse-inner">
            {folders.length ? folderTree : (
              <button className="cs-side-item" data-import-target="all" onClick={onAddResource}>
                <Folder size={15} /><span>{ui("添加第一个素材文件夹")}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Portal-mounted group visibility menu: never clipped by sidebar overflow or window edges */}
      <PortalPopover
        open={Boolean(open && manageMenu)}
        anchorEl={manageMenu?.anchor ?? null}
        className="cs-side-manage-menu cs-portal-menu cs-anim-pop"
        role="menu"
        ariaLabel={ui("管理资源库分组")}
        align="start"
        minWidth={188}
        maxWidth={220}
        onClose={() => setManageMenu(null)}
      >
        {manageMenu && (
          <>
            <div className="cs-side-manage-title">
              {ui("显示资源库分组")}
            </div>
            {libraryNav.map(([key, , label]) => {
              const shown = !hiddenSections.has(key)
              const locked = key === 'all'
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={shown}
                  className="cs-menu-item"
                  disabled={locked}
                  onClick={() => onToggleHideSection(key)}
                >
                  <span className="cs-manage-check">{shown ? <Check size={12} /> : null}</span>
                  <span>{label}</span>
                </button>
              )
            })}
            <span className="cs-menu-divider" />
            <button
              type="button"
              role="menuitem"
              className="cs-menu-item"
              onClick={() => {
                onResetDefaultSections(manageMenu.group)
                setManageMenu(null)
              }}
            >
              <RotateCcw size={12} />{ui("恢复默认分组")}
            </button>
          </>
        )}
      </PortalPopover>

      {skin === 'hearth' && !artMode && (
        <HearthSceneWidget variant="sidebar" decor={themeDecor} paused={!windowActive || motionOff} />
      )}

      <div className="cs-sidebar-bottom">
        <div className="cs-sidebar-bottom-group">
          <button className="cs-icon-btn" title={ui("偏好设置")} aria-label={ui("偏好设置")} onClick={onOpenSettings}>
            <Settings size={15} />
          </button>
          {!hiddenSections.has('private') && <button type="button" className={`cs-icon-btn cs-private-lock ${section === 'private' ? 'active' : ''}`}
            title={ui("私密相册")} aria-label={ui("私密相册")} onClick={() => onNavigate('private')}>
            <LockKeyhole size={15} />
          </button>}
          <button className="cs-icon-btn" title={ui("随机浏览一项素材")} aria-label={ui("随机浏览")} onClick={onRandomBrowse}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>
      {backdropImage && (
        <div className="cs-drawer-static-blur" aria-hidden="true">
          <div className="cs-drawer-static-blur-img" style={{ backgroundImage: backdropImage }} />
        </div>
      )}
    </aside>
  )
})
