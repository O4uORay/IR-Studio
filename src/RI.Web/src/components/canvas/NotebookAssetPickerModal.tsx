import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  ChevronRight,
  Clock,
  Folder,
  FolderHeart,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  Layers,
  Search,
  Sparkles,
  Tag,
  X
} from 'lucide-react'
import type { Asset, FolderNode, SubfolderNode } from '../../types'
import type { CategoryAlbum } from '../../utils/categoryAlbums'
import type { NotebookImageRef } from '../../utils/notebookModel'
import { normalizePath } from '../../utils/normalizePath'
import {
  computePickerFolderImageCounts,
  filterImagesByPickerFolder,
  normalizeTreePath
} from '../../utils/notebookPickerTree'

const PAGE_SIZE = 60

type PickerScope =
  | { kind: 'all' }
  | { kind: 'favorite' }
  | { kind: 'recent' }
  | { kind: 'category'; albumId: string }
  | { kind: 'folder'; folderId: number; linkedFolderId?: number; rootPath?: string; subfolderPath?: string }

function PickerSubfolderBranch({
  workspaceNodeId,
  allSubfolders,
  parentPath,
  depth,
  scope,
  openSubPaths,
  bySubfolderPath,
  onToggleSubOpen,
  onSelectSubfolder
}: {
  workspaceNodeId: number
  allSubfolders: readonly SubfolderNode[]
  parentPath: string | null
  depth: number
  scope: PickerScope
  openSubPaths: ReadonlySet<string>
  bySubfolderPath: ReadonlyMap<string, number>
  onToggleSubOpen: (pathKey: string) => void
  onSelectSubfolder: (workspaceNodeId: number, path: string) => void
}) {
  useUiLocale()

  const parentKey = parentPath == null ? null : normalizeTreePath(parentPath)
  const children = allSubfolders.filter(
    s => s.workspaceNodeId === workspaceNodeId && (s.parentPath ? normalizeTreePath(s.parentPath) : null) === parentKey
  )
  if (!children.length) return null

  return (
    <>
      {children.map(sub => {
        const key = normalizeTreePath(sub.path)
        const hasChildren = allSubfolders.some(
          c => c.workspaceNodeId === workspaceNodeId && Boolean(c.parentPath && normalizeTreePath(c.parentPath) === key)
        )
        const isOpen = openSubPaths.has(key)
        const isActive =
          scope.kind === 'folder' &&
          Boolean(scope.subfolderPath && normalizeTreePath(scope.subfolderPath) === key)
        const imgCount = bySubfolderPath.get(key) ?? 0

        return (
          <div key={sub.id} className="cs-nb-picker-tree-node">
            <div
              className={`cs-nb-picker-nav-item cs-nb-picker-tree-row ${isActive ? 'active' : ''}`}
              style={{ paddingLeft: 8 + Math.min(depth, 5) * 12 }}
              role="button"
              tabIndex={0}
              data-picker-scope={`subfolder:${sub.path}`}
              data-picker-subfolder={sub.path}
              onClick={() => onSelectSubfolder(workspaceNodeId, sub.path)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectSubfolder(workspaceNodeId, sub.path)
                }
              }}
            >
              <span
                className={`cs-nb-picker-chevron ${isOpen ? 'open' : ''} ${hasChildren ? '' : 'empty'}`}
                role={hasChildren ? 'button' : undefined}
                aria-label={hasChildren ? (isOpen ? ui("折叠 {}", sub.name) : ui("展开 {}", sub.name)) : undefined}
                data-picker-toggle-sub={hasChildren ? sub.path : undefined}
                onClick={e => {
                  if (!hasChildren) return
                  e.stopPropagation()
                  onToggleSubOpen(key)
                }}
              >
                {hasChildren ? <ChevronRight size={12} /> : null}
              </span>
              <Folder size={13} style={{ flexShrink: 0 }} />
              <span title={sub.name}>{sub.name}</span>
              <em className="cs-num">{imgCount}</em>
            </div>
            {hasChildren && isOpen && (
              <PickerSubfolderBranch
                workspaceNodeId={workspaceNodeId}
                allSubfolders={allSubfolders}
                parentPath={sub.path}
                depth={depth + 1}
                scope={scope}
                openSubPaths={openSubPaths}
                bySubfolderPath={bySubfolderPath}
                onToggleSubOpen={onToggleSubOpen}
                onSelectSubfolder={onSelectSubfolder}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

function PickerFolderBranch({
  nodes,
  subfolders,
  parentId,
  depth,
  scope,
  openFolderIds,
  openSubPaths,
  byFolderNodeId,
  bySubfolderPath,
  onToggleFolderOpen,
  onToggleSubOpen,
  onSelectFolder,
  onSelectSubfolder
}: {
  nodes: readonly FolderNode[]
  subfolders: readonly SubfolderNode[]
  parentId?: number
  depth: number
  scope: PickerScope
  openFolderIds: ReadonlySet<number>
  openSubPaths: ReadonlySet<string>
  byFolderNodeId: ReadonlyMap<number, number>
  bySubfolderPath: ReadonlyMap<string, number>
  onToggleFolderOpen: (id: number) => void
  onToggleSubOpen: (pathKey: string) => void
  onSelectFolder: (node: FolderNode) => void
  onSelectSubfolder: (workspaceNodeId: number, path: string) => void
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
        const isOpen = openFolderIds.has(node.id)
        const isActive = scope.kind === 'folder' && scope.folderId === node.id && !scope.subfolderPath
        const imgCount = byFolderNodeId.get(node.id) ?? 0

        return (
          <div key={node.id} className="cs-nb-picker-tree-node">
            <div
              className={`cs-nb-picker-nav-item cs-nb-picker-tree-row ${isActive ? 'active' : ''}`}
              style={{ paddingLeft: 8 + Math.min(depth, 5) * 12 }}
              role="button"
              tabIndex={0}
              data-picker-scope={`folder:${node.id}`}
              onClick={() => onSelectFolder(node)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectFolder(node)
                }
              }}
            >
              <span
                className={`cs-nb-picker-chevron ${isOpen ? 'open' : ''} ${hasChildren ? '' : 'empty'}`}
                role={hasChildren ? 'button' : undefined}
                aria-label={hasChildren ? (isOpen ? ui("折叠 {}", node.name) : ui("展开 {}", node.name)) : undefined}
                data-picker-toggle-folder={hasChildren ? node.id : undefined}
                onClick={e => {
                  if (!hasChildren) return
                  e.stopPropagation()
                  onToggleFolderOpen(node.id)
                }}
              >
                {hasChildren ? <ChevronRight size={12} /> : null}
              </span>
              <Folder size={13} style={{ flexShrink: 0, color: node.color || undefined }} />
              <span title={node.name}>{node.name}</span>
              <em className="cs-num">{imgCount}</em>
            </div>

            {hasChildren && isOpen && (
              <>
                {hasChildNodes && (
                  <PickerFolderBranch
                    nodes={nodes}
                    subfolders={subfolders}
                    parentId={node.id}
                    depth={depth + 1}
                    scope={scope}
                    openFolderIds={openFolderIds}
                    openSubPaths={openSubPaths}
                    byFolderNodeId={byFolderNodeId}
                    bySubfolderPath={bySubfolderPath}
                    onToggleFolderOpen={onToggleFolderOpen}
                    onToggleSubOpen={onToggleSubOpen}
                    onSelectFolder={onSelectFolder}
                    onSelectSubfolder={onSelectSubfolder}
                  />
                )}
                {hasSubfolders && (
                  <PickerSubfolderBranch
                    workspaceNodeId={node.id}
                    allSubfolders={subfolders}
                    parentPath={null}
                    depth={depth + 1}
                    scope={scope}
                    openSubPaths={openSubPaths}
                    bySubfolderPath={bySubfolderPath}
                    onToggleSubOpen={onToggleSubOpen}
                    onSelectSubfolder={onSelectSubfolder}
                  />
                )}
              </>
            )}
          </div>
        )
      })}
    </>
  )
}

export function NotebookAssetPickerModal({
  single=false,
  open,
  imageAssets,
  folders,
  subfolders,
  categoryAlbums,
  recentAssetPaths,
  assetNotes,
  existingAssetIds,
  selectedGalleryAsset,
  onPickLocalComputerImages,
  onClose,
  onConfirm
}: {
  single?: boolean
  open: boolean
  imageAssets: readonly Asset[]
  folders: readonly FolderNode[]
  subfolders: readonly SubfolderNode[]
  categoryAlbums: readonly CategoryAlbum[]
  recentAssetPaths?: ReadonlySet<string>
  assetNotes?: Readonly<Record<string, string>>
  existingAssetIds: ReadonlySet<number>
  selectedGalleryAsset?: Asset | null
  onPickLocalComputerImages?: () => Promise<boolean> | boolean
  onClose: () => void
  onConfirm: (refs: NotebookImageRef[]) => void
}) {
  useUiLocale()

  const [scope, setScope] = useState<PickerScope>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [openFolderIds, setOpenFolderIds] = useState<Set<number>>(() => new Set())
  const [openSubPaths, setOpenSubPaths] = useState<Set<string>>(() => new Set())
  const [pickingLocal, setPickingLocal] = useState(false)
  const gridScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelectedIds(new Set())
    setVisibleCount(PAGE_SIZE)
    setScope({ kind: 'all' })
    // Expand top-level folders by default so users immediately see nested subfolders
    setOpenFolderIds(new Set(folders.filter(f => f.parentId == null).map(f => f.id)))
    setOpenSubPaths(new Set())
  }, [open, folders])

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
    if (gridScrollRef.current) gridScrollRef.current.scrollTop = 0
  }, [scope, query])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  const imageIdSet = useMemo(() => new Set(imageAssets.map(a => a.id)), [imageAssets])
  const imageSubcategories = useMemo(
    () => categoryAlbums.filter(a => a.mediaType === 'image'),
    [categoryAlbums]
  )
  const ordinaryAlbums = useMemo(
    () => categoryAlbums.filter(a => !a.mediaType),
    [categoryAlbums]
  )

  const folderCounts = useMemo(
    () => computePickerFolderImageCounts(imageAssets, folders, subfolders),
    [imageAssets, folders, subfolders]
  )

  const counts = useMemo(() => {
    let fav = 0
    let recent = 0
    for (let i = 0; i < imageAssets.length; i += 1) {
      const a = imageAssets[i]
      if (a.favorite) fav += 1
      if (recentAssetPaths?.has(normalizePath(a.path))) recent += 1
    }
    const byAlbum = new Map<string, number>()
    for (const album of categoryAlbums) {
      let c = 0
      for (const id of album.assetIds) {
        if (imageIdSet.has(id)) c += 1
      }
      byAlbum.set(album.id, c)
    }
    return { all: imageAssets.length, fav, recent, byAlbum }
  }, [imageAssets, recentAssetPaths, categoryAlbums, imageIdSet])

  const filteredAssets = useMemo(() => {
    let list: readonly Asset[] = imageAssets
    if (scope.kind === 'favorite') {
      list = imageAssets.filter(a => a.favorite)
    } else if (scope.kind === 'recent') {
      list = imageAssets.filter(a => recentAssetPaths?.has(normalizePath(a.path)))
    } else if (scope.kind === 'category') {
      const album = categoryAlbums.find(c => c.id === scope.albumId)
      const idSet = new Set(album?.assetIds ?? [])
      list = imageAssets.filter(a => idSet.has(a.id))
    } else if (scope.kind === 'folder') {
      list = filterImagesByPickerFolder(imageAssets, scope, folders)
    }

    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(a => {
      if (a.name.toLowerCase().includes(q)) return true
      if (a.note && a.note.toLowerCase().includes(q)) return true
      const rawTags = (a as Asset & { tags?: readonly string[] }).tags
      if (Array.isArray(rawTags) && rawTags.some(t => t.toLowerCase().includes(q))) return true
      const note = assetNotes?.[String(a.id)]
      if (note && note.toLowerCase().includes(q)) return true
      return false
    })
  }, [imageAssets, scope, query, recentAssetPaths, categoryAlbums, assetNotes, folders])

  const visibleAssets = useMemo(
    () => filteredAssets.slice(0, visibleCount),
    [filteredAssets, visibleCount]
  )
  const remainingCount = Math.max(0, filteredAssets.length - visibleAssets.length)

  const backdrop = useBackdropDismissal(onClose)
  if (!open) return null

  const toggleSelect = (id: number) => {
    if (existingAssetIds.has(id)) return
    setSelectedIds(prev => {
      const next = new Set(single&&!prev.has(id)?[]:prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleConfirm = () => {
    if (selectedIds.size === 0) return
    const refs: NotebookImageRef[] = []
    for (const a of imageAssets) {
      if (selectedIds.has(a.id)) {
        refs.push({ assetId: a.id, path: a.path, name: a.name, thumbUrl: a.thumbUrl })
      }
    }
    if (refs.length) onConfirm(refs)
    onClose()
  }

  const handleQuickAttachSelectedGallery = () => {
    if (!selectedGalleryAsset || selectedGalleryAsset.kind !== 'image') return
    if (existingAssetIds.has(selectedGalleryAsset.id)) {
      onClose()
      return
    }
    onConfirm([{
      assetId: selectedGalleryAsset.id,
      path: selectedGalleryAsset.path,
      name: selectedGalleryAsset.name,
      thumbUrl: selectedGalleryAsset.thumbUrl
    }])
    onClose()
  }

  const handlePickFromComputer = async () => {
    if (!onPickLocalComputerImages || pickingLocal) return
    setPickingLocal(true)
    try {
      const added = await onPickLocalComputerImages()
      if (added) onClose()
    } finally {
      setPickingLocal(false)
    }
  }

  const toggleFolderOpen = (id: number) => {
    setOpenFolderIds(prev => {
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

  const isScopeActive = (check: PickerScope): boolean => {
    if (scope.kind !== check.kind) return false
    if (scope.kind === 'category' && check.kind === 'category') return scope.albumId === check.albumId
    return true
  }

  const modal = (
    <div
      className="cs-nb-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ui("从素材库插入图片")}
      data-notebook-asset-picker="true"
      {...backdrop}
    >
      <div className="cs-nb-picker-modal">
        {/* Header */}
        <header className="cs-nb-picker-head">
          <div className="cs-nb-picker-title">
            <ImageIcon size={16} style={{ color: 'var(--nb-sage, var(--accent))' }} />
            <strong>{ui("从素材库插入图片")}</strong>
            <span className="cs-num">{ui("当前视图共")} {filteredAssets.length.toLocaleString()} {ui("张")}</span>
          </div>

          <div className="cs-nb-picker-tools">
            <div className="cs-nb-search-box">
              <Search size={13} style={{ opacity: 0.55, flexShrink: 0 }} />
              <input
                type="text"
                aria-label={ui("搜索图片")}
                placeholder={ui("搜索文件名、标签或备注…")}
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" className="cs-nb-search-clear" aria-label={ui("清空搜索")} onClick={() => setQuery('')}>
                  <X size={11} />
                </button>
              )}
            </div>

            {onPickLocalComputerImages && (
              <button
                type="button"
                className="cs-nb-btn sm primary"
                data-picker-local-computer="true"
                disabled={pickingLocal}
                title={ui("直接从电脑任意目录选择图片挂入本笔记，不会导入 IR 主图库")}
                onClick={() => void handlePickFromComputer()}
              >
                <FolderOpen size={13} />
                <span>{pickingLocal ? ui("正在选图…") : ui("从电脑选图")}</span>
              </button>
            )}

            {selectedGalleryAsset && selectedGalleryAsset.kind === 'image' && (
              <button
                type="button"
                className="cs-nb-btn sm"
                disabled={existingAssetIds.has(selectedGalleryAsset.id)}
                title={ui("一键关联画廊当前选中图：{}", selectedGalleryAsset.name)}
                onClick={handleQuickAttachSelectedGallery}
              >
                <Sparkles size={12} />
                <span>{existingAssetIds.has(selectedGalleryAsset.id) ? ui("选中图已关联") : ui("关联画廊选中图")}</span>
              </button>
            )}

            <button
              type="button"
              className="cs-nb-btn sm ghost icon-only"
              aria-label={ui("关闭选图弹窗")}
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Body: Left Recursive Library Tree + Right Paginated Thumbnail Grid */}
        <div className="cs-nb-picker-body">
          <aside className="cs-nb-picker-nav" aria-label={ui("图库分类导航")}>
            <div className="cs-nb-picker-nav-group">
              <span className="cs-nb-picker-nav-label">{ui("资源库")}</span>
              <button
                type="button"
                data-picker-scope="all"
                className={`cs-nb-picker-nav-item ${isScopeActive({ kind: 'all' }) ? 'active' : ''}`}
                onClick={() => setScope({ kind: 'all' })}
              >
                <Layers size={13} />
                <span>{ui("全部图片")}</span>
                <em className="cs-num">{counts.all}</em>
              </button>
              <button
                type="button"
                data-picker-scope="favorite"
                className={`cs-nb-picker-nav-item ${isScopeActive({ kind: 'favorite' }) ? 'active' : ''}`}
                onClick={() => setScope({ kind: 'favorite' })}
              >
                <Heart size={13} />
                <span>{ui("收藏夹")}</span>
                <em className="cs-num">{counts.fav}</em>
              </button>
              <button
                type="button"
                data-picker-scope="recent"
                className={`cs-nb-picker-nav-item ${isScopeActive({ kind: 'recent' }) ? 'active' : ''}`}
                onClick={() => setScope({ kind: 'recent' })}
              >
                <Clock size={13} />
                <span>{ui("最近浏览")}</span>
                <em className="cs-num">{counts.recent}</em>
              </button>
            </div>

            {imageSubcategories.length > 0 && (
              <div className="cs-nb-picker-nav-group">
                <span className="cs-nb-picker-nav-label">{ui("图像子分类")}</span>
                {imageSubcategories.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    data-picker-scope={`cat:${cat.id}`}
                    className={`cs-nb-picker-nav-item ${isScopeActive({ kind: 'category', albumId: cat.id }) ? 'active' : ''}`}
                    onClick={() => setScope({ kind: 'category', albumId: cat.id })}
                  >
                    <Tag size={13} />
                    <span>{cat.name}</span>
                    <em className="cs-num">{counts.byAlbum.get(cat.id) ?? 0}</em>
                  </button>
                ))}
              </div>
            )}

            {ordinaryAlbums.length > 0 && (
              <div className="cs-nb-picker-nav-group">
                <span className="cs-nb-picker-nav-label">{ui("分类相册")}</span>
                {ordinaryAlbums.map(album => (
                  <button
                    key={album.id}
                    type="button"
                    data-picker-scope={`album:${album.id}`}
                    className={`cs-nb-picker-nav-item ${isScopeActive({ kind: 'category', albumId: album.id }) ? 'active' : ''}`}
                    onClick={() => setScope({ kind: 'category', albumId: album.id })}
                  >
                    <FolderHeart size={13} />
                    <span>{album.name}</span>
                    <em className="cs-num">{counts.byAlbum.get(album.id) ?? 0}</em>
                  </button>
                ))}
              </div>
            )}

            {folders.length > 0 && (
              <div className="cs-nb-picker-nav-group">
                <span className="cs-nb-picker-nav-label">{ui("素材文件夹")}</span>
                <PickerFolderBranch
                  nodes={folders}
                  subfolders={subfolders}
                  parentId={undefined}
                  depth={0}
                  scope={scope}
                  openFolderIds={openFolderIds}
                  openSubPaths={openSubPaths}
                  byFolderNodeId={folderCounts.byFolderNodeId}
                  bySubfolderPath={folderCounts.bySubfolderPath}
                  onToggleFolderOpen={toggleFolderOpen}
                  onToggleSubOpen={toggleSubOpen}
                  onSelectFolder={node =>
                    setScope({
                      kind: 'folder',
                      folderId: node.id,
                      linkedFolderId: node.linkedFolderId ?? undefined,
                      rootPath: node.rootPath ?? undefined
                    })
                  }
                  onSelectSubfolder={(workspaceNodeId, path) =>
                    setScope({
                      kind: 'folder',
                      folderId: workspaceNodeId,
                      subfolderPath: path
                    })
                  }
                />
              </div>
            )}
          </aside>

          <div
            ref={gridScrollRef}
            className="cs-nb-picker-grid-scroll"
            onScroll={e => {
              if (remainingCount <= 0) return
              const el = e.currentTarget
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 260) {
                setVisibleCount(c => Math.min(filteredAssets.length, c + PAGE_SIZE))
              }
            }}
          >
            {visibleAssets.length > 0 ? (
              <>
                <div className="cs-nb-picker-modal-grid">
                  {visibleAssets.map(asset => {
                    const already = existingAssetIds.has(asset.id)
                    const checked = selectedIds.has(asset.id)
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        data-picker-asset-id={asset.id}
                        disabled={already}
                        className={`cs-nb-picker-card ${checked ? 'selected' : ''} ${already ? 'already' : ''}`}
                        onClick={() => toggleSelect(asset.id)}
                      >
                        <div className="cs-nb-picker-thumb">
                          {asset.thumbUrl ? (
                            <img src={asset.thumbUrl} alt={asset.name} loading="lazy" decoding="async" />
                          ) : (
                            <ImageIcon size={24} style={{ opacity: 0.35 }} />
                          )}
                          {already ? (
                            <span className="cs-nb-picker-badge-added">{ui("已添加")}</span>
                          ) : (
                            <span className={`cs-nb-picker-check ${checked ? 'checked' : ''}`}>
                              {checked && <Check size={12} strokeWidth={2.6} />}
                            </span>
                          )}
                        </div>
                        <span className="cs-nb-picker-name" title={asset.name}>{asset.name}</span>
                      </button>
                    )
                  })}
                </div>

                {remainingCount > 0 && (
                  <div className="cs-nb-picker-load-more">
                    <button
                      type="button"
                      className="cs-nb-btn"
                      onClick={() => setVisibleCount(c => Math.min(filteredAssets.length, c + PAGE_SIZE))}
                    >
                      {ui("加载更多（剩余")} {remainingCount.toLocaleString()} {ui("张）")}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="cs-nb-empty">
                <ImageIcon size={28} style={{ opacity: 0.35 }} />
                <span>{ui("当前分类或文件夹下没有匹配的图片")}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <footer className="cs-nb-picker-foot">
          <span className="cs-nb-picker-foot-hint cs-num">
            {single?ui("选择一张图片") : selectedIds.size > 0
              ? ui("已选择 {} 张图片，原文件保持不变", selectedIds.size)
              : ui("点击图片多选关联，或点击右上角「从电脑选图」直接挂入未导入本地图片")}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {selectedIds.size > 0 && (
              <button type="button" className="cs-nb-btn ghost" onClick={() => setSelectedIds(new Set())}>
                {ui("清空选择")}
              </button>
            )}
            <button type="button" className="cs-nb-btn" onClick={onClose}>{ui("取消")}</button>
            <button
              type="button"
              className="cs-nb-btn primary"
              disabled={selectedIds.size === 0}
              aria-label={ui("插入图片 ({})", selectedIds.size)}
              onClick={handleConfirm}
            >
              {ui("插入图片 (")}{selectedIds.size})
            </button>
          </div>
        </footer>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
