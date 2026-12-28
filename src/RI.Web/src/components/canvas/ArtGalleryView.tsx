import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useMemo, useRef, useState, type MouseEvent as ME, type PointerEvent as PE } from 'react'
import { createPortal } from 'react-dom'
import { Check, FolderOpen, Image as ImageIcon, MoreHorizontal, Palette, Pencil, Plus, Sparkles, Star, Trash2, X } from 'lucide-react'
import {ArrowUpFromLine, ArrowDownToLine} from 'lucide-react'
import {ArtProjectDialog,importArtProject} from './ArtProjectDialog'
import { ArtThumb } from './ArtPanels'
import { ArtSize } from './ArtSize'
import { SketchbookView } from './SketchbookView'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { nearestSlot } from '../../utils/notebookGrid'
import {
  DEFAULT_SKETCH_HEIGHT,
  DEFAULT_SKETCH_WIDTH,
  isSketchbook,
  move,
  newSketchbook,
  removeBook,
  saveBook,
  type Book,
  type Shelf,
  type SketchPageMeta
} from '../../utils/notebookBookshelfModel'
import { deleteSketchbookData } from '../../utils/sketchbookStore'
import { useShelf, writeShelf } from '../../utils/bookshelfStore'
import '../../styles/art-gallery.css'

export function resolveSketchbookCoverPage(book: Book): SketchPageMeta | undefined {
  const pages = book.sketchPages ?? []
  if (!pages.length) return undefined
  if (book.coverPageId) {
    const pinned = pages.find(p => p.id === book.coverPageId)
    if (pinned) return pinned
  }
  const nonEmpty = pages.find(p => (p.strokeCount ?? 0) > 0 || Boolean(p.preview))
  return nonEmpty ?? pages[0]
}

function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    return ''
  }
}

function paperStyle(paper?: string): { background?: string; isTransparent: boolean } {
  if (paper === 'transparent') return { isTransparent: true }
  return { background: paper || '#ffffff', isTransparent: false }
}

function computeFrameBox(page?: SketchPageMeta): { w: number; h: number; ratio: number } {
  const rawW = Math.max(16, page?.width || DEFAULT_SKETCH_WIDTH)
  const rawH = Math.max(16, page?.height || DEFAULT_SKETCH_HEIGHT)
  const ratio = Math.min(1.85, Math.max(0.56, rawW / rawH))
  // Fit cleanly inside a 240x186 stage envelope while honoring true aspect ratio
  const maxW = 248
  const maxH = 192
  if (ratio >= maxW / maxH) {
    return { w: maxW, h: Math.round(maxW / ratio), ratio }
  }
  return { w: Math.round(maxH * ratio), h: maxH, ratio }
}

function SketchbookPaperCover({ book }: { book: Book }) {
  useUiLocale()

  const pages = book.sketchPages ?? []
  const coverPage = resolveSketchbookCoverPage(book)
  const { w, h } = computeFrameBox(coverPage)
  const hasArtwork = Boolean(coverPage && ((coverPage.strokeCount ?? 0) > 0 || coverPage.preview))
  const paper = paperStyle(coverPage?.paper)
  const stackCount = pages.length > 2 ? 2 : pages.length > 1 ? 1 : 0

  return (
    <div className="artg-stage-well">
      <div className="artg-stack" style={{ width: w, height: h }} data-stack={stackCount}>
        {stackCount >= 2 && <span className="artg-sheet-back artg-sheet-back-2" aria-hidden="true" />}
        {stackCount >= 1 && <span className="artg-sheet-back artg-sheet-back-1" aria-hidden="true" />}
        <div
          className={`artg-sheet-main ${paper.isTransparent ? 'is-transparent' : ''} ${hasArtwork ? 'has-art' : 'is-blank'}`}
          style={!paper.isTransparent ? { backgroundColor: paper.background } : undefined}
        >
          {coverPage && hasArtwork ? (
            <ArtThumb meta={coverPage} book={book.id} maxWidth={320} />
          ) : (
            <div className="artg-blank-surface">
              <div className="artg-blank-grain" aria-hidden="true" />
              <span className="artg-blank-ratio">
                {coverPage?.width ?? DEFAULT_SKETCH_WIDTH} × {coverPage?.height ?? DEFAULT_SKETCH_HEIGHT}
              </span>
            </div>
          )}
          {book.coverPageId && coverPage?.id === book.coverPageId && (
            <span className="artg-cover-pin" title={ui("已指定封面页")}>
              <Star size={10} fill="currentColor" />
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

type Props = {
  onShowToast: (message: string) => void
}

export function ArtGalleryView({ onShowToast }: Props) {
  useUiLocale()

  const { shelf, status } = useShelf()
  const [sharing,share]=useState<Book>()
  const [openedId, setOpenedId] = useState<string>()
  const [draft, setDraft] = useState<Book>()
  const [deleting, setDeleting] = useState<Book>()
  const [coverPickerBook, setCoverPickerBook] = useState<Book>()
  const [menu, setMenu] = useState<{ book: Book; x: number; y: number }>()
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; target: string | null }>()
  const gesture = useRef<{ x: number; y: number; id: string; moved: boolean } | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const closeDialogs = () => {
    setDraft(undefined)
    setDeleting(undefined)
    setCoverPickerBook(undefined)
  }
  const backdrop = useBackdropDismissal(closeDialogs)

  useEffect(() => {
    if (!draft && !deleting && !coverPickerBook) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setDraft(undefined)
        setDeleting(undefined)
        setCoverPickerBook(undefined)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [draft, deleting, coverPickerBook])

  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return
      setMenu(undefined)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(undefined)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [menu])

  const books = useMemo(() => (shelf ? shelf.books.filter(b => isSketchbook(b)) : []), [shelf])
  const openedBook = useMemo(() => books.find(b => b.id === openedId), [books, openedId])

  if (!shelf) {
    return <div className="artg-shell"><div className="artg-loading">{ui(status)}</div></div>
  }

  const save = (next: Book) => writeShelf(saveBook(shelf, next))

  function handlePointerMove(e: PE<HTMLButtonElement>) {
    const node = e.currentTarget
    const g = gesture.current
    if (!g || !node.hasPointerCapture(e.pointerId)) return
    if (Math.hypot(g.x - e.clientX, g.y - e.clientY) > 7) g.moved = true
    if (g.moved && gridRef.current) {
      setDrag({
        id: g.id,
        x: e.clientX,
        y: e.clientY,
        target: nearestSlot(gridRef.current, g.id, e.clientX, e.clientY)
      })
    }
  }

  function handlePointerUp(e: PE<HTMLButtonElement>, current: Shelf) {
    const g = gesture.current
    if (g?.moved && gridRef.current) {
      const target = nearestSlot(gridRef.current, g.id, e.clientX, e.clientY)
      if (target) {
        const from = current.books.findIndex(b => b.id === g.id)
        const to = current.books.findIndex(b => b.id === target)
        if (from >= 0 && to >= 0 && from !== to) {
          writeShelf({ ...current, books: move(current.books, from, to) })
        }
      }
    }
    setDrag(undefined)
  }

  function openMenuAt(book: Book, clientX: number, clientY: number) {
    const menuW = 188
    const menuH = 235
    const x = Math.min(Math.max(10, clientX), Math.max(10, window.innerWidth - menuW - 10))
    const y = Math.min(Math.max(10, clientY), Math.max(10, window.innerHeight - menuH - 10))
    setMenu({ book, x, y })
  }

  function handleContext(e: ME, book: Book) {
    e.preventDefault()
    e.stopPropagation()
    openMenuAt(book, e.clientX, e.clientY)
  }

  function setCoverPage(book: Book, pageId?: string) {
    save({ ...book, coverPageId: pageId })
    onShowToast(pageId ? ui("已设为画本封面页") : ui("已恢复自动封面页"))
    setCoverPickerBook(undefined)
  }

  const isEditingExisting = Boolean(draft && books.some(b => b.id === draft.id))
  const totalPages = books.reduce((sum, b) => sum + (b.sketchPages?.length || 1), 0)

  return (
    <>
      {!openedBook ? (
        <div className="artg-shell" data-art-gallery>
          <header className="artg-header">
            <div className="artg-heading">
              <span className="artg-eyebrow">
                {ui("画 册 作 品 库 ·")} {String(books.length).padStart(2, '0')} {ui("本")}{books.length > 0 ? ui(" / {} 页", totalPages) : ''}
              </span>
              <h1>{ui("画册")}</h1>
            </div>
            <div className="artg-header-actions">
              <button type="button" className="ir-art-open" data-art-import-project title={ui("导入画册工程 .irart")} onClick={()=>void importArtProject().then(
                title=>{if(title)onShowToast(ui("已导入画册 · ")+title)},e=>onShowToast(e.message))}>
                <ArrowDownToLine size={15}/>{ui("导入工程")}
              </button>
              <button
                type="button"
                className="artg-new-btn"
                data-new-sketchbook
                onClick={() => setDraft(newSketchbook(''))}
              >
                <Plus size={15} strokeWidth={2.2} />
                <span>{ui("新建画本")}</span>
              </button>
            </div>
          </header>

          {status.includes('失败') && (
            <button type="button" className="artg-retry-banner" onClick={() => writeShelf(shelf)}>
              {ui(status)}{ui("（点击重试）")}
            </button>
          )}

          {books.length === 0 ? (
            <section className="artg-empty" aria-label={ui("画册空状态")}>
              <div className="artg-empty-sheets" aria-hidden="true">
                <span className="artg-empty-sheet s2" />
                <span className="artg-empty-sheet s1" />
                <span className="artg-empty-sheet s0">
                  <Palette size={26} strokeWidth={1.6} />
                </span>
              </div>
              <h2>{ui("开始你的第一本画册")}</h2>
              <p>{ui("自由选择画布尺寸与纸张底色，支持图层、局部擦除、压感与自由变换。")}</p>
              <button
                type="button"
                className="artg-new-btn artg-empty-cta"
                onClick={() => setDraft(newSketchbook(''))}
              >
                <Plus size={16} strokeWidth={2.2} />
                <span>{ui("新建第一本画本")}</span>
              </button>
            </section>
          ) : (
            <div
              className={`artg-grid ${books.length <= 2 ? 'is-sparse' : ''}`}
              ref={gridRef}
              data-count={books.length}
            >
              {books.map(b => {
                const pages = b.sketchPages ?? []
                const coverPage = resolveSketchbookCoverPage(b)
                const pageW = coverPage?.width ?? DEFAULT_SKETCH_WIDTH
                const pageH = coverPage?.height ?? DEFAULT_SKETCH_HEIGHT
                const isDraggingSelf = drag?.id === b.id
                const isDropTarget = drag?.target === b.id
                return (
                  <article
                    key={b.id}
                    data-notebook-card-slot={b.id}
                    data-art-book-card={b.id}
                    className={`artg-item ${isDraggingSelf ? 'is-vacant' : ''} ${isDropTarget ? 'is-target' : ''}`}
                    onContextMenu={e => handleContext(e, b)}
                  >
                    <div className="artg-card-stage">
                      <button
                        type="button"
                        className="artg-open-hit"
                        data-book-id={b.id}
                        aria-label={ui("打开画本 {}", b.title || '未命名画本')}
                        onPointerDown={e => {
                          if (e.button !== 0) return
                          gesture.current = { x: e.clientX, y: e.clientY, id: b.id, moved: false }
                          try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
                        }}
                        onPointerMove={handlePointerMove}
                        onPointerUp={e => handlePointerUp(e, shelf)}
                        onPointerCancel={() => {
                          gesture.current = null
                          setDrag(undefined)
                        }}
                        onClick={e => {
                          if (!e.detail || !gesture.current?.moved) {
                            setOpenedId(b.id)
                          }
                          gesture.current = null
                        }}
                      >
                        <SketchbookPaperCover book={b} />
                      </button>

                      <div className="artg-hover-bar">
                        <button
                          type="button"
                          className="artg-hover-btn"
                          title={ui("编辑画本信息")}
                          aria-label={ui("编辑画本信息")}
                          onClick={e => {
                            e.stopPropagation()
                            setDraft(b)
                          }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="artg-hover-btn"
                          title={ui("更多操作")}
                          aria-label={ui("更多操作")}
                          onClick={e => {
                            e.stopPropagation()
                            const r = e.currentTarget.getBoundingClientRect()
                            openMenuAt(b, r.right - 180, r.bottom + 6)
                          }}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="artg-meta">
                      <div className="artg-title-row">
                        <strong className="artg-title" title={b.title || ui("未命名画本")}>
                          {b.title || ui("未命名画本")}
                        </strong>
                      </div>
                      <div className="artg-submeta">
                        <span>{pages.length || 1} {ui("页")}</span>
                        <i aria-hidden="true">·</i>
                        <span>{pageW}×{pageH}</span>
                        <i aria-hidden="true">·</i>
                        <time>{formatDate(b.updated)}</time>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          {drag && (() => {
            const draggedBook = books.find(b => b.id === drag.id)
            if (!draggedBook) return null
            return (
              <div className="artg-drag-ghost" style={{ left: drag.x, top: drag.y }}>
                <SketchbookPaperCover book={draggedBook} />
              </div>
            )
          })()}
        </div>
      ) : (
        <SketchbookView
          key={openedBook.id}
          book={openedBook}
          save={save}
          back={() => setOpenedId(undefined)}
          rename={() => setDraft(openedBook)}
          toast={onShowToast}
        />
      )}

      {sharing&&<ArtProjectDialog book={sharing} toast={onShowToast} close={()=>share(undefined)}/>}
      {menu && createPortal(
        <div
          ref={menuRef}
          className="artg-context-menu"
          role="menu"
          aria-label={ui("画本操作菜单")}
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={e => e.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = menu.book
              setMenu(undefined)
              setOpenedId(target.id)
            }}
          >
            <FolderOpen size={14} />
            <span>{ui("打开画本")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = menu.book
              setMenu(undefined)
              setCoverPickerBook(target)
            }}
          >
            <ImageIcon size={14} />
            <span>{ui("指定封面页")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = menu.book
              setMenu(undefined)
              setDraft(target)
            }}
          >
            <Pencil size={14} />
            <span>{ui("重命名与信息")}</span>
          </button>
          <button type="button" role="menuitem" data-art-export-project onClick={()=>{share(menu.book);setMenu(undefined)}}>
            <ArrowUpFromLine size={14}/><span>{ui("导出画册工程")}</span>
          </button>
          <div className="artg-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              const target = menu.book
              setMenu(undefined)
              setDeleting(target)
            }}
          >
            <Trash2 size={14} />
            <span>{ui("删除画本")}</span>
          </button>
        </div>,
        document.body
      )}

      {coverPickerBook && createPortal(
        <div className="bk-shade artg-modal-shade" {...backdrop}>
          <div className="artg-dialog artg-cover-dialog" role="dialog" aria-label={ui("选择画本封面页")}>
            <div className="artg-dialog-head">
              <div>
                <h2>{ui("选择封面页")}</h2>
                <p>{coverPickerBook.title || ui("未命名画本")} {ui("· 共")} {coverPickerBook.sketchPages?.length || 1} {ui("页")}</p>
              </div>
              <button type="button" className="artg-icon-close" aria-label={ui("关闭")} onClick={closeDialogs}>
                <X size={16} />
              </button>
            </div>
            <div className="artg-cover-auto-row">
              <button
                type="button"
                className={`artg-auto-pill ${!coverPickerBook.coverPageId ? 'is-active' : ''}`}
                onClick={() => setCoverPage(coverPickerBook, undefined)}
              >
                <Sparkles size={13} />
                <span>{ui("自动选择首个非空画页")}</span>
                {!coverPickerBook.coverPageId && <Check size={13} />}
              </button>
            </div>
            <div className="artg-cover-grid">
              {(coverPickerBook.sketchPages ?? []).map((p, index) => {
                const isPinned = coverPickerBook.coverPageId === p.id
                const isResolved = !coverPickerBook.coverPageId && resolveSketchbookCoverPage(coverPickerBook)?.id === p.id
                const paper = paperStyle(p.paper)
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`artg-cover-option ${isPinned ? 'is-pinned' : isResolved ? 'is-auto' : ''}`}
                    onClick={() => setCoverPage(coverPickerBook, p.id)}
                  >
                    <div
                      className={`artg-cover-thumb ${paper.isTransparent ? 'is-transparent' : ''}`}
                      style={!paper.isTransparent ? { backgroundColor: paper.background } : undefined}
                    >
                      <ArtThumb meta={p} book={coverPickerBook.id} />
                      {isPinned && (
                        <span className="artg-option-badge">
                          <Star size={10} fill="currentColor" /> {ui("封面")}
                        </span>
                      )}
                    </div>
                    <span className="artg-option-label">{p.name || ui("第 {} 页", index + 1)}</span>
                    <small className="artg-option-meta">
                      {p.width}×{p.height} · {p.strokeCount > 0 ? ui("{} 笔", p.strokeCount) : ui("空白")}
                    </small>
                  </button>
                )
              })}
            </div>
          </div>
        </div>,
        document.body
      )}

      {(draft || deleting) && createPortal(
        <div className="bk-shade artg-modal-shade" {...backdrop}>
          <form
            className="artg-dialog"
            role="dialog"
            aria-label={draft ? (isEditingExisting ? ui("编辑画本") : ui("新建画本")) : ui("删除画本")}
            onSubmit={e => {
              e.preventDefault()
              if (deleting) {
                void deleteSketchbookData(deleting.id).catch(() => {})
                writeShelf(removeBook(shelf, deleting.id))
                if (openedId === deleting.id) setOpenedId(undefined)
              } else if (draft?.title.trim() && !e.currentTarget.querySelector('.art-size [role=alert]')) {
                save({ ...draft, title: draft.title.trim() })
              } else {
                return
              }
              closeDialogs()
            }}
          >
            {draft ? (
              <>
                <div className="artg-dialog-head">
                  <div>
                    <h2>{isEditingExisting ? ui("编辑画本") : ui("新建画本")}</h2>
                    <p>{isEditingExisting ? ui("更新画本名称、简介或封面页") : ui("设定画布尺寸与纸张，开始创作")}</p>
                  </div>
                  <button type="button" className="artg-icon-close" aria-label={ui("关闭")} onClick={closeDialogs}>
                    <X size={16} />
                  </button>
                </div>

                <label className="artg-field">
                  <span>{ui("画本名称")}</span>
                  <input
                    autoFocus
                    required
                    aria-label={ui("画册名称")}
                    placeholder={ui("例如：日常速写、角色草稿")}
                    maxLength={120}
                    value={draft.title}
                    onChange={e => setDraft({ ...draft, title: e.target.value })}
                  />
                </label>

                {!isEditingExisting && <ArtSize book={draft} change={setDraft} />}

                <label className="artg-field">
                  <span>{ui("简介或标签（可选）")}</span>
                  <input
                    aria-label={ui("副标题")}
                    placeholder={ui("记录主题、画风或用途")}
                    maxLength={180}
                    value={draft.subtitle === '空白画册' && !isEditingExisting ? '' : draft.subtitle}
                    onChange={e => setDraft({ ...draft, subtitle: e.target.value })}
                  />
                </label>

                {isEditingExisting && (draft.sketchPages?.length ?? 0) > 1 && (
                  <div className="artg-field">
                    <span>{ui("封面展示页")}</span>
                    <div className="artg-inline-cover-row">
                      <select
                        aria-label={ui("封面页")}
                        value={draft.coverPageId ?? ''}
                        onChange={e => setDraft({ ...draft, coverPageId: e.target.value || undefined })}
                      >
                        <option value="">{ui("自动选择首个非空画页")}</option>
                        {(draft.sketchPages ?? []).map((p, i) => (
                          <option key={p.id} value={p.id}>
                            {p.name || ui("第 {} 页", i + 1)} ({p.width}×{p.height})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <footer className="artg-dialog-foot">
                  <button type="button" className="artg-btn-secondary" onClick={closeDialogs}>{ui("取消")}</button>
                  <button type="submit" className="artg-btn-primary">
                    {isEditingExisting ? ui("保存修改") : ui("创建画本")}
                  </button>
                </footer>
              </>
            ) : (
              <>
                <div className="artg-dialog-head">
                  <div>
                    <h2>{ui("删除《")}{deleting?.title || ui("未命名画本")}》？</h2>
                  </div>
                  <button type="button" className="artg-icon-close" aria-label={ui("关闭")} onClick={closeDialogs}>
                    <X size={16} />
                  </button>
                </div>
                <p className="artg-delete-warn">
                  {ui("画本内的全部画页、图层与笔迹将被移除且无法恢复。图库原图不受影响。")}
                </p>
                <footer className="artg-dialog-foot">
                  <button type="button" className="artg-btn-secondary" onClick={closeDialogs}>{ui("取消")}</button>
                  <button type="submit" className="artg-btn-danger">{ui("确认删除")}</button>
                </footer>
              </>
            )}
          </form>
        </div>,
        document.body
      )}
    </>
  )
}
