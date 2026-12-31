import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { PortalPopover } from './PortalPopover'
import './cut-assets.css'
import { createPortal } from 'react-dom'
import {
  LocateFixed, ListPlus, ListEnd, ScanSearch, FolderPlus, Ellipsis, FolderInput, Blend, Clapperboard, SlidersHorizontal, ScanLine, ArrowDownUp, BookOpen, Check, ChevronRight, Copy, Crosshair, Disc3, ExternalLink, Eye, EyeOff, Film, FolderHeart, FolderMinus,
  FolderOpen, Grid3X3, Heart, Image as ImageIcon, ImagePlus, LayoutGrid, Maximize2, Minimize2,
  MonitorPlay, Pencil, Play, Plus, RefreshCw, RotateCcw, Trash2
} from 'lucide-react'
import type { Asset, CustomSidebarFilter, FolderNode } from '../../types'
import { MUSIC_GROUP_LABELS, MUSIC_ROOT_ID, type CategoryAlbum } from '../../utils/categoryAlbums'
import { notebookStore } from '../../utils/notebookStore'
import { clampAnchoredPopoverPosition, clampPointMenuPosition } from '../../utils/menuClamp'

// Viewport-safe positioning with cursor-origin transform-origin for frosted scale-in
export function useSafeMenuPosition(x: number, y: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y, origin: 'top left', maxHeight: 600 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    function measure() {
      if (!el) return
      const width = el.offsetWidth || 184
      const height = el.offsetHeight || 160
      const clamped = clampPointMenuPosition(x, y, width, height, {
        width: window.innerWidth,
        height: window.innerHeight
      })
      setPos(previous =>
        previous.left === clamped.left &&
        previous.top === clamped.top &&
        previous.origin === clamped.origin &&
        previous.maxHeight === clamped.maxHeight
          ? previous
          : { left: clamped.left, top: clamped.top, origin: clamped.origin, maxHeight: clamped.maxHeight }
      )
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [x, y])

  return { ref, pos }
}

function renderInPortal(node: React.ReactElement) {
  if (typeof document === 'undefined') return node
  return createPortal(node, document.querySelector('dialog.ir-dedupe[open]') ?? document.body)
}

type MediaType = NonNullable<CategoryAlbum['mediaType']>
type CategoryMenuKind = 'album' | 'media' | 'music-album' | 'music-artist'
type AlbumMenuKind = CategoryMenuKind | 'notebook'
const categoryMenuLabels: Record<CategoryMenuKind, string> = {
  get album() { return ui("分类相册") },
  get media() { return ui("子分类") },
  get 'music-album'() { return ui("专辑") },
  get 'music-artist'() { return ui("歌手") }
}
const mediaLabels: Record<MediaType, string> = { get image() { return ui("图像") }, get video() { return ui("视频") }, get audio() { return ui("音频") } }

export function CategoryAlbumSubmenu({
  anchorEl, albums, categoryAlbumCounts, memberAlbumIds, kind, onSelectAlbum, onCreateAndAdd
}: {
  anchorEl: HTMLElement | null
  categoryAlbumCounts?: ReadonlyMap<string, number>
  albums: readonly CategoryAlbum[]
  memberAlbumIds?: ReadonlySet<string>
  kind: CategoryMenuKind
  onSelectAlbum: (albumId: string) => void
  onCreateAndAdd: () => void
}) {
  useUiLocale()

  const byId = new Map(albums.map(album => [album.id, album]))
  function optionLabel(album: CategoryAlbum) {
    if (!album.mediaType || album.musicGroup) return album.name
    const names = [album.name]
    const visited = new Set([album.id])
    let parent = album.parentId && byId.get(album.parentId)
    while (parent && !visited.has(parent.id)) {
      visited.add(parent.id)
      names.unshift(parent.name)
      parent = parent.parentId && byId.get(parent.parentId)
    }
    return [mediaLabels[album.mediaType], ...names].join(' / ')
  }
  const subRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' })

  useLayoutEffect(() => {
    if (!anchorEl || !subRef.current) return
    const update = () => {
      const sub = subRef.current
      if (!anchorEl || !sub) return
      const rect = anchorEl.getBoundingClientRect()
      const width = sub.offsetWidth || 196
      const height = sub.offsetHeight || 140
      const pos = clampAnchoredPopoverPosition(
        { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        width,
        height,
        { width: window.innerWidth, height: window.innerHeight },
        { placement: 'right', offset: 6, pad: 8 }
      )
      setStyle({
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        maxHeight: pos.maxHeight,
        transformOrigin: pos.origin,
        visibility: 'visible'
      })
    }
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    if (subRef.current) observer?.observe(subRef.current)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [anchorEl, albums.length])

  if (!anchorEl) return null

  return renderInPortal(
    <div
      ref={subRef}
      className="cs-context-menu cs-context-submenu cs-menu-origin-pop"
      role="menu"
      aria-label={ui("选择{}", categoryMenuLabels[kind])}
      style={style}
      onClick={e => e.stopPropagation()}
    >
      {albums.length > 0 ? (
        albums.map(album => {
          const isMember = memberAlbumIds?.has(album.id) ?? false
          const label = optionLabel(album)
          return (
            <button
              key={album.id}
              type="button"
              className={`cs-menu-item ${isMember ? 'active' : ''}`}
              role="menuitem"
              title={label}
              onClick={() => onSelectAlbum(album.id)}
            >
              <FolderHeart size={13} />
              <span className="cs-menu-label-ellipsis">{label}</span>
              <span className="cs-menu-meta-count cs-num">{categoryAlbumCounts?.get(album.id) ?? album.assetIds.length}</span>
              {isMember && <Check size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
            </button>
          )
        })
      ) : (
        <div className="cs-menu-empty-hint">{ui("暂无{}", categoryMenuLabels[kind])}</div>
      )}
      {kind === 'album' && (
        <>
          <span className="cs-menu-divider" />
          <button type="button" className="cs-menu-item" role="menuitem" onClick={onCreateAndAdd}>
            <Plus size={13} />{ui("新建分类相册并添加…")}
          </button>
        </>
      )}
    </div>
  )
}

type AlbumActionProps = {
  categoryAlbumCounts?: ReadonlyMap<string, number>
  inMusic?: boolean
  onAddToMusic?: () => void
  categoryAlbums?: readonly CategoryAlbum[]
  activeCategoryAlbumId?: string
  onAddToCategoryAlbum?: (albumId: string) => void
  onRemoveFromCategoryAlbum?: () => void
  onCreateCategoryAlbumAndAdd?: () => void
  onAddToNotebookRef?: (noteId: string | null) => void
}

function NotebookRefSubmenu({
  anchorEl,
  assetId,
  onSelectNote
}: {
  anchorEl: HTMLElement | null
  assetId?: number
  onSelectNote: (noteId: string | null) => void
}) {
  useUiLocale()

  const subRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' })
  // Snapshot read only when context menu is open (zero store subscription -> zero gallery re-render)
  const snap = notebookStore.getSnapshot()
  const catNames = new Map(snap.state.categories.map(c => [c.id, c.name]))
  const recentNotes = [...snap.state.notes]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12)

  useLayoutEffect(() => {
    if (!anchorEl || !subRef.current) return
    const update = () => {
      const sub = subRef.current
      if (!anchorEl || !sub) return
      const rect = anchorEl.getBoundingClientRect()
      const width = sub.offsetWidth || 220
      const height = sub.offsetHeight || 160
      const pos = clampAnchoredPopoverPosition(
        { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        width,
        height,
        { width: window.innerWidth, height: window.innerHeight },
        { placement: 'right', offset: 6, pad: 8 }
      )
      setStyle({
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        maxHeight: pos.maxHeight,
        transformOrigin: pos.origin,
        visibility: 'visible'
      })
    }
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    if (subRef.current) observer?.observe(subRef.current)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [anchorEl, recentNotes.length])

  if (!anchorEl) return null

  return renderInPortal(
    <div
      ref={subRef}
      className="cs-context-menu cs-context-submenu cs-menu-origin-pop"
      role="menu"
      aria-label={ui("选择笔记本笔记")}
      data-notebook-ref-submenu="true"
      style={style}
      onClick={e => e.stopPropagation()}
    >
      {recentNotes.length > 0 ? (
        recentNotes.map(note => {
          const catName = catNames.get(note.categoryId) ?? ui("随手记")
          const title = note.title.trim() || ui("未命名笔记")
          const label = `${catName} / ${title}`
          const already = assetId !== undefined && note.images.some(img => img.assetId === assetId)
          return (
            <button
              key={note.id}
              type="button"
              data-notebook-ref-target={note.id}
              className={`cs-menu-item ${already ? 'active' : ''}`}
              role="menuitem"
              title={label}
              onClick={() => onSelectNote(note.id)}
            >
              <BookOpen size={13} />
              <span className="cs-menu-label-ellipsis">{label}</span>
              <span className="cs-menu-meta-count cs-num">{note.images.length}</span>
              {already && <Check size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
            </button>
          )
        })
      ) : (
        <div className="cs-menu-empty-hint">{ui("暂无笔记，可新建笔记并添加")}</div>
      )}
      <span className="cs-menu-divider" />
      <button type="button" className="cs-menu-item" role="menuitem" onClick={() => onSelectNote(null)}>
        <Plus size={13} />{ui("新建笔记并添加参考图")}
      </button>
    </div>
  )
}

function AlbumActions({
  categoryAlbumCounts, categoryAlbums = [], selectedMediaTypes, memberAlbumIds, activeCategoryAlbumId,
  onAddToCategoryAlbum, onRemoveFromCategoryAlbum, onCreateCategoryAlbumAndAdd, onAddToNotebookRef, singleAssetId,
  inMusic, onAddToMusic, openKind, setOpenKind
}: AlbumActionProps & {
  selectedMediaTypes: readonly Asset['kind'][]
  memberAlbumIds?: ReadonlySet<string>
  singleAssetId?: number
  openKind: AlbumMenuKind | null
  setOpenKind: (kind: AlbumMenuKind | null) => void
}) {
  useUiLocale()

  const categoryTriggers = useRef<Partial<Record<CategoryMenuKind, HTMLButtonElement | null>>>({})
  const notebookTrigger = useRef<HTMLButtonElement>(null)
  if (!onAddToCategoryAlbum || !onCreateCategoryAlbumAndAdd) return null
  const active = categoryAlbums.find(album => album.id === activeCategoryAlbumId)
  const hasMedia = selectedMediaTypes.some(kind => kind === 'image' || kind === 'video' || kind === 'audio')
  const hasImage = selectedMediaTypes.includes('image')
  function trigger(kind: CategoryMenuKind) {
    return (
      <button ref={element => { categoryTriggers.current[kind] = element }} type="button" className={`cs-menu-item cs-menu-has-sub ${openKind === kind ? 'open' : ''}`}
        role="menuitem" aria-haspopup="menu" aria-expanded={openKind === kind}
        onFocus={() => setOpenKind(kind)} onMouseEnter={() => setOpenKind(kind)} onClick={() => setOpenKind(kind)}>
        <FolderHeart size={14} />
        <span style={{ flex: 1 }}>{ui("添加到")}{categoryMenuLabels[kind]}</span>
        <ChevronRight size={13} style={{ opacity: 0.68 }} />
      </button>
    )
  }
  const audioSelected = selectedMediaTypes.includes('audio')
  const removalLabel = active?.musicGroup
    ? ui("从此{}移除", ui(MUSIC_GROUP_LABELS[active.musicGroup]))
    : inMusic ? ui("从音乐移除") : active?.mediaType ? ui("从此分类移除") : ui("从此分类相册移除")

  return (
    <>
      {audioSelected && onAddToMusic && (
        <button type="button" className="cs-menu-item" role="menuitem"
          onMouseEnter={() => setOpenKind(null)} onClick={onAddToMusic}>
          <Disc3 size={14} />{ui("归入音乐")}
        </button>
      )}
      {inMusic && audioSelected && trigger('music-album')}
      {inMusic && audioSelected && trigger('music-artist')}
      {trigger('album')}
      {hasMedia && trigger('media')}
      {hasImage && onAddToNotebookRef && (
        <button
          ref={notebookTrigger}
          type="button"
          className={`cs-menu-item cs-menu-has-sub ${openKind === 'notebook' ? 'open' : ''}`}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openKind === 'notebook'}
          onFocus={() => setOpenKind('notebook')}
          onMouseEnter={() => setOpenKind('notebook')}
          onClick={() => setOpenKind('notebook')}
        >
          <BookOpen size={14} />
          <span style={{ flex: 1 }}>{ui("添加到笔记本参考图")}</span>
          <ChevronRight size={13} style={{ opacity: 0.68 }} />
        </button>
      )}
      {openKind && openKind !== 'notebook' && (
        <CategoryAlbumSubmenu kind={openKind} anchorEl={categoryTriggers.current[openKind] ?? null}
          albums={categoryAlbums.filter(album => {
            if (openKind === 'album') return !album.mediaType
            if (openKind === 'media') {
              return album.id !== MUSIC_ROOT_ID && !album.musicGroup && album.mediaType && selectedMediaTypes.includes(album.mediaType)
            }
            return album.musicGroup === (openKind === 'music-album' ? 'album' : 'artist')
          })}
          categoryAlbumCounts={categoryAlbumCounts} memberAlbumIds={memberAlbumIds} onSelectAlbum={onAddToCategoryAlbum}
          onCreateAndAdd={onCreateCategoryAlbumAndAdd} />
      )}
      {openKind === 'notebook' && onAddToNotebookRef && (
        <NotebookRefSubmenu
          anchorEl={notebookTrigger.current}
          assetId={singleAssetId}
          onSelectNote={onAddToNotebookRef}
        />
      )}
      {(active || inMusic) && onRemoveFromCategoryAlbum && (
        <button type="button" className="cs-menu-item" role="menuitem"
          onMouseEnter={() => setOpenKind(null)} onClick={onRemoveFromCategoryAlbum}>
          <FolderMinus size={14} />{removalLabel}
        </button>
      )}
    </>
  )
}

type ForgeAction={imageActions?:boolean;onForge?:(compress:boolean)=>void}
export function BatchAssetContextMenu(props:AlbumActionProps & ForgeAction & {
  x:number; y:number; selectedCount?:number; selectedMediaTypes?:readonly MediaType[]
  onTrash:()=>void; onDelete:()=>void; onEditVideo?:()=>void
}) {
  const {x,y,selectedCount=0,selectedMediaTypes=[],imageActions,onForge,onEditVideo}=props
  const en=useUiLocale()==='en'
  const {ref,pos}=useSafeMenuPosition(x,y)
  const [kind,setKind]=useState<AlbumMenuKind|null>(null)
  return renderInPortal(<div ref={ref} role="menu" className="cs-context-menu cs-menu-origin-pop ir-asset-actions"
    data-asset-batch={selectedCount} data-flip-y={pos.origin.startsWith('bottom')?'up':'down'}
    style={{left:pos.left,top:pos.top,maxHeight:pos.maxHeight,transformOrigin:pos.origin}} onClick={e=>e.stopPropagation()}>
    <div className="cs-menu-section-caption">{ui("已选中")} {selectedCount} {ui("项素材")}</div>
    {(onEditVideo||onForge)&&<>
      <div className="ir-quick-strip" onMouseEnter={()=>setKind(null)}>
        {onEditVideo&&<button type="button" role="menuitem" className="cs-menu-item" data-quick="cut" title={en?'Import into Cut':ui('导入 IR Cut 项目素材')} onClick={onEditVideo}><Clapperboard size={17}/>Cut</button>}
        {onForge&&<button type="button" role="menuitem" className="cs-menu-item" data-quick="forge" onClick={()=>onForge(false)}><SlidersHorizontal size={17}/>{en?'Forge':ui('工坊')}</button>}
        {onForge&&imageActions&&<button type="button" role="menuitem" className="cs-menu-item" data-quick="compress" onClick={()=>onForge(true)}><ImageIcon size={17}/>{en?'Compress':ui('批量压图')}</button>}
      </div>
      <span className="cs-menu-divider"/>
    </>}
    <AlbumActions {...props} selectedMediaTypes={selectedMediaTypes} openKind={kind} setOpenKind={setKind}/>
    <span className="cs-menu-divider"/>
    <button type="button" role="menuitem" className="cs-menu-item" onMouseEnter={()=>setKind(null)} onClick={props.onTrash}>
      <FolderMinus size={14}/>{ui('移至回收站')}
    </button>
    <button type="button" role="menuitem" className="cs-menu-item danger" onMouseEnter={()=>setKind(null)} onClick={props.onDelete}>
      <Trash2 size={14}/>{ui('彻底删除本地文件')}
    </button>
  </div>)
}

type Panel='open'|'add'|'more'|'forge'
type SingleActions = AlbumActionProps & ForgeAction & {
  x:number; y:number; asset:Asset; isPrivate:boolean
  onOpen:()=>void; onOpenEmbedded?:()=>void; onOpenStandalone?:()=>void; onOpenWith:()=>void
  onSnap?:(action:'pin'|'region')=>void; onEditImage?:()=>void; onEditVideo?:()=>void; onCutout?:()=>void
  onSimilar?:()=>void; onCopyImage?:()=>void; onLocate?:()=>void; onReveal:()=>void
  onTogglePrivate:()=>void; onFavorite:()=>void; onSetBackground:()=>void; onPickAudioCover:()=>void
  onRestore:()=>void; onTrash:()=>void; onDeleteFile:()=>void; onQueue?:(next:boolean)=>void
}

export function AssetContextMenu(props:SingleActions) {
  const {asset,x,y,onOpen,onEditImage,onEditVideo,onCutout,onForge,onSnap,onSimilar,onQueue,onCopyImage,onLocate}=props
  const en=useUiLocale()==='en'
  const t=(zh:string,english:string)=>en?english:ui(zh)
  const {ref,pos}=useSafeMenuPosition(x,y)
  const [panel,setPanel]=useState<Panel>()
  const [kind,setKind]=useState<AlbumMenuKind|null>(null)
  const anchors=useRef<Partial<Record<Panel,HTMLButtonElement|null>>>({})
  const isImage=asset.kind==='image',isMedia=asset.kind==='audio'||asset.kind==='video'
  const groupIds=new Set(props.categoryAlbums?.filter(a=>a.assetIds.includes(asset.id)).map(a=>a.id))
  const show=(key?:Panel)=>{if(panel!==key){setPanel(key);setKind(null)}}
  const entry=(key:Panel,label:string,I:typeof FolderInput)=><button className="cs-menu-item" type="button" role="menuitem"
    ref={el=>{anchors.current[key]=el}} aria-haspopup="menu" aria-expanded={panel===key}
    data-asset-panel={key} onMouseEnter={()=>show(key)} onFocus={()=>show(key)} onClick={()=>show(key)}>
    <I size={14}/><span>{label}</span><ChevronRight size={13}/>
  </button>
  const row=(icon:React.ReactNode,label:string,run:()=>void,extra?:React.ReactNode)=>
    <button type="button" className="cs-menu-item" role="menuitem" onMouseEnter={()=>show()} onClick={run}>
      {icon}<span>{label}</span>{extra}
    </button>
  const quick=onForge||onEditImage||onEditVideo||onCutout
  const portalHost=document.querySelector('dialog.ir-dedupe[open]')
  return renderInPortal(
    <div ref={ref} className="cs-context-menu cs-menu-origin-pop ir-asset-actions" role="menu" data-asset-menu={asset.id}
      data-flip-y={pos.origin.startsWith('bottom')?'up':'down'}
      style={{left:pos.left,top:pos.top,maxHeight:pos.maxHeight,transformOrigin:pos.origin}}
      onClick={e=>e.stopPropagation()} onContextMenu={e=>e.preventDefault()}>
      {quick&&<>
        <div className="ir-quick-strip">
          {onEditImage&&<button type="button" role="menuitem" data-quick="prism" title={ui('编辑图片')} className="cs-menu-item" onMouseEnter={()=>show()} onClick={onEditImage}><Blend size={17}/>Prism</button>}
          {onEditVideo&&<button type="button" role="menuitem" data-quick="cut" title={ui('视频剪辑与调色')} className="cs-menu-item" onMouseEnter={()=>show()} onClick={onEditVideo}><Clapperboard size={17}/>Cut</button>}
          {onForge&&<button type="button" role="menuitem" data-quick="forge" title={ui('格式工坊')} ref={el=>{anchors.current.forge=el}}
            aria-haspopup={isImage?'menu':undefined} aria-expanded={isImage?panel==='forge':undefined} className="cs-menu-item"
            onMouseEnter={()=>show(isImage?'forge':undefined)} onClick={()=>onForge(false)}><SlidersHorizontal size={17}/>{t('工坊','Forge')}</button>}
          {onCutout&&<button type="button" role="menuitem" data-quick="cutout" title={t('一键人物抠图','Remove background')} className="cs-menu-item" onMouseEnter={()=>show()} onClick={onCutout}><ScanLine size={17}/>{t('抠图','Cutout')}</button>}
        </div>
        <span className="cs-menu-divider"/>
      </>}
      {row(isMedia?<Play size={14}/>:<Maximize2 size={14}/>,isMedia?ui('立即播放'):t('打开','Open'),onOpen)}
      {onQueue&&<>
        {row(<ListPlus size={14}/>,t('下一首播放','Play next'),()=>onQueue(true))}
        {row(<ListEnd size={14}/>,t('加入播放队列','Add to queue'),()=>onQueue(false))}
      </>}
      {entry('open',t('打开方式','Open with'),FolderInput)}
      {isImage&&onCopyImage&&row(<Copy size={14}/>,ui('复制图片'),onCopyImage,<small className="cs-menu-kbd">Ctrl+C</small>)}
      {isImage&&onSnap&&row(<ImagePlus size={14}/>,ui('贴到桌面'),()=>onSnap('pin'))}
      {isImage&&onSimilar&&row(<ScanSearch size={14}/>,ui('查找相似图片'),onSimilar)}
      {onLocate&&row(<LocateFixed size={14}/>,t('在图库中定位','Show in gallery'),onLocate)}
      {row(<FolderOpen size={14}/>,t('打开文件位置','Show in Explorer'),props.onReveal)}
      <span className="cs-menu-divider"/>
      {row(<Heart size={14} fill={asset.favorite?'currentColor':'none'}/>,asset.favorite?ui('取消收藏'):ui('收藏'),props.onFavorite)}
      {entry('add',t('添加到','Add to'),FolderPlus)}
      {entry('more',t('更多操作','More actions'),Ellipsis)}
      <span className="cs-menu-divider"/>
      {asset.hidden?row(<RotateCcw size={14}/>,ui('恢复到图库'),props.onRestore):row(<FolderMinus size={14}/>,ui('从图库移除'),props.onTrash)}
      <button type="button" role="menuitem" className="cs-menu-item danger" onMouseEnter={()=>show()} onClick={props.onDeleteFile}>
        <Trash2 size={14}/>{ui('删除本地文件')}
      </button>
      {panel&&<PortalPopover key={panel} open anchorEl={panel==='forge'?ref.current:anchors.current[panel]??null} portalHost={portalHost}
        className="cs-context-menu cs-context-submenu cs-menu-origin-pop ir-actions-sub" role="menu" placement="right" offset={3} minWidth={180} maxWidth={235}>
        {panel==='open'&&<>
          {props.onOpenEmbedded&&asset.kind!=='audio'&&<button className="cs-menu-item" onClick={props.onOpenEmbedded}><MonitorPlay size={14}/>{ui('在主窗口内查看')}</button>}
          {props.onOpenStandalone&&<button className="cs-menu-item" onClick={props.onOpenStandalone}><ExternalLink size={14}/>{ui('独立窗口打开')}</button>}
          <button className="cs-menu-item" onClick={props.onOpenWith}><FolderOpen size={14}/>{ui('用其他软件打开...')}</button>
        </>}
        {panel==='forge'&&onForge&&<>
          <button className="cs-menu-item" onClick={()=>onForge(false)}><SlidersHorizontal size={14}/>{ui('媒体转换')}</button>
          <button className="cs-menu-item" onClick={()=>onForge(true)}><ImageIcon size={14}/>{ui('批量压图')}</button>
        </>}
        {panel==='add'&&<AlbumActions {...props} singleAssetId={asset.id} openKind={kind} setOpenKind={setKind} selectedMediaTypes={[asset.kind]} memberAlbumIds={groupIds}/>}
        {panel==='more'&&<>
          {isImage&&onSnap&&<button className="cs-menu-item" onClick={()=>onSnap('region')}><Crosshair size={14}/>{ui('局部截图')}</button>}
          {asset.kind==='audio'?<button className="cs-menu-item" onClick={props.onPickAudioCover}><ImagePlus size={14}/>{ui('自定义封面')}</button>
            :<button className="cs-menu-item" onClick={props.onSetBackground}><ImageIcon size={14}/>{ui('设为软件背景')}</button>}
          <button className="cs-menu-item" onClick={props.onTogglePrivate}>{props.isPrivate?<Eye size={14}/>:<EyeOff size={14}/>}{props.isPrivate?ui('从私密相册恢复'):ui('隐藏到私密相册')}</button>
        </>}
      </PortalPopover>}
    </div>
  )
}

export function CategoryAlbumContextMenu({
  x,
  y,
  album,
  onRename,
  onDelete
}: {
  x: number
  y: number
  album: CategoryAlbum
  onRename: () => void
  onDelete: () => void
}) {
  useUiLocale()

  const { ref, pos } = useSafeMenuPosition(x, y)
  return renderInPortal(
    <div
      ref={ref}
      className="cs-context-menu cs-menu-origin-pop"
      role="menu"
      data-flip-y={pos.origin.startsWith('bottom') ? 'up' : 'down'}
      style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, transformOrigin: pos.origin }}
      onClick={e => e.stopPropagation()}
    >
      <div className="cs-menu-section-caption">{album.name}</div>
      <button className="cs-menu-item" onClick={onRename}>
        <Pencil size={14} />{album.musicGroup ? ui("重命名{}", ui(MUSIC_GROUP_LABELS[album.musicGroup])) : album.mediaType ? ui("重命名子分类") : ui("重命名相册")}
      </button>
      <span className="cs-menu-divider" />
      <button className="cs-menu-item danger" onClick={onDelete}>
        <Trash2 size={14} />{album.musicGroup ? ui("删除{}", ui(MUSIC_GROUP_LABELS[album.musicGroup])) : album.mediaType ? ui("删除子分类") : ui("删除分类相册")}
      </button>
    </div>
  )
}

export function FolderContextMenu({
  x,
  y,
  node,
  isMuted,
  onOpenInExplorer,
  onRename,
  onToggleMute,
  onRemoveFolder,
  onDeleteCollection
}: {
  x: number
  y: number
  node: FolderNode
  isMuted: boolean
  onOpenInExplorer: () => void
  onRename: () => void
  onToggleMute?: () => void
  onRemoveFolder: () => void
  onDeleteCollection: () => void
}) {
  useUiLocale()

  const { ref, pos } = useSafeMenuPosition(x, y)
  return renderInPortal(
    <div
      ref={ref}
      className="cs-context-menu cs-menu-origin-pop"
      role="menu"
      data-flip-y={pos.origin.startsWith('bottom') ? 'up' : 'down'}
      style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, transformOrigin: pos.origin }}
      onClick={e => e.stopPropagation()}
    >
      {node.linkedFolderId != null ? (
        <>
          <button className="cs-menu-item" onClick={onOpenInExplorer}>
            <FolderOpen size={14} />{ui("打开位置")}
          </button>
          <button className="cs-menu-item" onClick={onRename}>
            <Pencil size={14} />{ui("重命名")}
          </button>
          {onToggleMute && (
            <button className="cs-menu-item" onClick={onToggleMute}>
              {isMuted ? <Eye size={14} /> : <EyeOff size={14} />}
              {isMuted ? ui("显示此文件夹") : ui("隐藏此文件夹")}
            </button>
          )}
          <span className="cs-menu-divider" />
          <button className="cs-menu-item danger" onClick={onRemoveFolder}>
            <FolderMinus size={14} />{ui("移出列表")}
          </button>
        </>
      ) : (
        <>
          <button className="cs-menu-item" onClick={onRename}>
            <Pencil size={14} />{ui("重命名")}
          </button>
          <span className="cs-menu-divider" />
          <button className="cs-menu-item danger" onClick={onDeleteCollection}>
            <Trash2 size={14} />{ui("移出列表")}
          </button>
        </>
      )}
    </div>
  )
}

export function CustomFilterContextMenu({
  x,
  y,
  filter,
  onRename,
  onDelete
}: {
  x: number
  y: number
  filter: CustomSidebarFilter
  onRename: () => void
  onDelete: () => void
}) {
  useUiLocale()

  const { ref, pos } = useSafeMenuPosition(x, y)
  return renderInPortal(
    <div
      ref={ref}
      className="cs-context-menu cs-menu-origin-pop"
      role="menu"
      data-flip-y={pos.origin.startsWith('bottom') ? 'up' : 'down'}
      style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, transformOrigin: pos.origin }}
      onClick={e => e.stopPropagation()}
    >
      <div className="cs-menu-section-caption">{filter.name}</div>
      <button className="cs-menu-item" onClick={onRename}>
        <Pencil size={14} />{ui("重命名")}
      </button>
      <span className="cs-menu-divider" />
      <button className="cs-menu-item danger" onClick={onDelete}>
        <Trash2 size={14} />{ui("删除视图")}
      </button>
    </div>
  )
}

export function GalleryStageContextMenu({
  x,
  y,
  onCompact,
  onSmartArrange,
  onTimeArrange,
  onRefresh
}: {
  x: number
  y: number
  onCompact: () => void
  onSmartArrange: () => void
  onTimeArrange: () => void
  onRefresh: () => void
}) {
  useUiLocale()

  const { ref, pos } = useSafeMenuPosition(x, y)
  return renderInPortal(
    <div
      ref={ref}
      className="cs-context-menu cs-menu-origin-pop"
      role="menu"
      data-flip-y={pos.origin.startsWith('bottom') ? 'up' : 'down'}
      style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, transformOrigin: pos.origin }}
      onClick={e => e.stopPropagation()}
    >
      <div className="cs-menu-section-caption">{ui("一键整理画廊")}</div>
      <button className="cs-menu-item" onClick={onCompact}>
        <Grid3X3 size={14} />{ui("一键紧凑去空洞（保留大卡尺寸）")}
      </button>
      <button className="cs-menu-item" onClick={onSmartArrange}>
        <LayoutGrid size={14} />{ui("按分辨率智能重排（大图前置）")}
      </button>
      <button className="cs-menu-item" onClick={onTimeArrange}><ArrowDownUp size={14} />{ui("按时间整理")}</button>
      <span className="cs-menu-divider" />
      <button className="cs-menu-item" onClick={onRefresh}>
        <RefreshCw size={14} />{ui("刷新画廊")}
      </button>
    </div>
  )
}
