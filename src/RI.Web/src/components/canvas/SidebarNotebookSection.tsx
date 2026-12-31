import {sidebarReveal} from '../../utils/sidebarReveal'
import { notebookCategoryLabel } from '../../utils/uiLanguage'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { openJournal, openShelf, useShelfActive, useShelf } from '../../utils/bookshelfStore'
import { CalendarDays, Palette, Library, BookOpen, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { notebookStore } from '../../utils/notebookStore'
import type { NotebookCategory } from '../../utils/notebookModel'
import '../../styles/notebook-workspace.css'

type CategoryModalState =
  | { mode: 'create'; name: string }
  | { mode: 'rename'; category: NotebookCategory; name: string }
  | { mode: 'delete'; category: NotebookCategory }

/**
 * Independent sidebar section for "笔记本" with its own useSyncExternalStore subscription
 * so high-frequency note edits / alarm ticks never trigger SidebarDrawer or App re-renders.
 */
export function SidebarNotebookSection({
  collapsed,
  activeInNotebook,
  onToggleCollapsed,
  onOpenNotebook
}: {
  collapsed: boolean
  activeInNotebook: boolean
  onToggleCollapsed: () => void
  onOpenNotebook: () => void
}) {
  useUiLocale()

  const viewingShelf = useShelfActive()
  const {art,journal} = useShelf()
  useEffect(()=>{
    if(!viewingShelf || !activeInNotebook || collapsed) return
    const reveal=()=>{
      const target=document.querySelector<HTMLElement>(art?'[data-art-shelf]':'[data-bookshelf]')
      const list=target?.closest<HTMLElement>('.cs-sidebar-scroll')
      if(!target||!list)return
      const offset=list.scrollTop-list.getBoundingClientRect().top
      const first=list.querySelector(':scope>.cs-menu-item')
      const row=target.getBoundingClientRect()
      list.scrollTop=sidebarReveal(list.scrollTop,list.clientHeight,row.top+offset,row.bottom+offset,
        first?first.getBoundingClientRect().bottom+offset:0)
    }
    reveal()
    window.addEventListener('resize',reveal)
    return ()=>window.removeEventListener('resize',reveal)
  },[viewingShelf,activeInNotebook,collapsed,art])
  const snap = useSyncExternalStore(notebookStore.subscribe, notebookStore.getSnapshot)
  const [modal, setModal] = useState<CategoryModalState | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; category: NotebookCategory } | null>(null)

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [contextMenu])

  const countsByCategory = new Map<string, number>()
  for (const n of snap.state.notes) {
    countsByCategory.set(n.categoryId, (countsByCategory.get(n.categoryId) ?? 0) + 1)
  }

  const submitModal = () => {
    if (!modal) return
    if (modal.mode === 'create') {
      const trimmed = modal.name.trim()
      if (!trimmed) return
      openShelf(false)
      notebookStore.createCategory(trimmed)
      onOpenNotebook()
      setModal(null)
    } else if (modal.mode === 'rename') {
      const trimmed = modal.name.trim()
      if (!trimmed) return
      notebookStore.renameCategory(modal.category.id, trimmed)
      setModal(null)
    } else if (modal.mode === 'delete') {
      notebookStore.deleteCategory(modal.category.id)
      setModal(null)
    }
  }

  const backdrop = useBackdropDismissal(() => setModal(null))
  const modalPortal = modal && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-nb-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={modal.mode === 'create' ? ui("新建笔记分类") : modal.mode === 'rename' ? ui("重命名笔记分类") : ui("删除笔记分类确认")}
        {...backdrop}
      >
        <div className="cs-nb-modal-card">
          {modal.mode === 'delete' ? (
            <>
              <h3>{ui("删除笔记分类「")}{modal.category.name}」？</h3>
              <p>
                {ui("将同时删除该分类下的")} {countsByCategory.get(modal.category.id) ?? 0} {ui("条笔记与关联待办提醒（不会删除本地硬盘中的参考原图）。此操作不可撤销。")}
              </p>
              <div className="cs-nb-modal-actions">
                <button type="button" className="cs-nb-btn" onClick={() => setModal(null)}>{ui("取消")}</button>
                <button type="button" className="cs-nb-btn danger" onClick={submitModal}>{ui("确认删除")}</button>
              </div>
            </>
          ) : (
            <>
              <h3>{modal.mode === 'create' ? ui("新建笔记分类") : ui("重命名笔记分类")}</h3>
              <input
                type="text"
                className="cs-nb-todo-input"
                autoFocus
                placeholder={ui("输入分类名称，例如：灵感、分镜、待办…")}
                value={modal.name}
                onChange={e => setModal({ ...modal, name: e.target.value })}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    submitModal()
                  } else if (e.key === 'Escape') {
                    setModal(null)
                  }
                }}
              />
              <div className="cs-nb-modal-actions">
                <button type="button" className="cs-nb-btn" onClick={() => setModal(null)}>{ui("取消")}</button>
                <button type="button" className="cs-nb-btn primary" onClick={submitModal}>
                  {modal.mode === 'create' ? ui("创建分类") : ui("保存名称")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>,
      document.body
    )
    : null

  const contextPortal = contextMenu && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="cs-context-menu cs-portal-menu cs-anim-pop"
        role="menu"
        style={{
          position: 'fixed',
          left: Math.min(contextMenu.x, window.innerWidth - 180),
          top: Math.min(contextMenu.y, window.innerHeight - 110),
          zIndex: 2540
        }}
        onPointerDown={e => e.stopPropagation()}
      >
        <button
          type="button"
          role="menuitem"
          className="cs-menu-item"
          onClick={() => {
            const cat = contextMenu.category
            setContextMenu(null)
            setModal({ mode: 'rename', category: cat, name: cat.name })
          }}
        >
          <Pencil size={13} />
          <span>{ui("重命名分类")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="cs-menu-item danger"
          onClick={() => {
            const cat = contextMenu.category
            setContextMenu(null)
            setModal({ mode: 'delete', category: cat })
          }}
        >
          <Trash2 size={13} />
          <span>{ui("删除分类")}</span>
        </button>
      </div>,
      document.body
    )
    : null

  return (
    <>
      <div className="cs-side-heading" data-notebook-sidebar-group="true">
        <button
          type="button"
          className="cs-side-group-toggle"
          onClick={() => {
            onToggleCollapsed()
          }}
        >
          <span className={`cs-folder-chevron ${!collapsed ? 'open' : ''}`}>
            <ChevronRight size={12} />
          </span>
          <span
            onClick={e => {
              e.stopPropagation()
              openShelf(false)
              notebookStore.closeNote()
              onOpenNotebook()
            }}
          >
            {ui("笔记本")}
          </span>
          {snap.unread.totalUnread > 0 && (
            <span
              className="cs-nb-dot"
              data-notebook-unread-group="true"
              aria-label={ui("笔记本有 {} 条未读提醒", snap.unread.totalUnread)}
            />
          )}
        </button>
        <button
          type="button"
          title={ui("新建笔记分类")}
          aria-label={ui("新建笔记分类")}
          onClick={() => setModal({ mode: 'create', name: '' })}
        >
          <Plus size={13} />{ui("新建")}
        </button>
      </div>

      <div className={`cs-collapse-wrap ${!collapsed ? 'open' : ''}`}>
        <div className="cs-collapse-inner">
          {snap.state.categories.map(cat => {
            const count = countsByCategory.get(cat.id) ?? 0
            const hasUnread = (snap.unread.byCategory[cat.id] ?? 0) > 0
            const isActive = activeInNotebook && !viewingShelf && !journal && snap.selectedCategoryId === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                data-notebook-category-id={cat.id}
                className={`cs-side-item ${isActive ? 'active' : ''}`}
                onClick={() => {
                  openShelf(false)
                  notebookStore.selectCategory(cat.id)
                  onOpenNotebook()
                }}
                onContextMenu={e => {
                  e.preventDefault()
                  setContextMenu({ x: e.clientX, y: e.clientY, category: cat })
                }}
              >
                <span className="cs-side-icon"><BookOpen size={14} /></span>
                <span className="cs-side-label" title={notebookCategoryLabel(cat)}>{notebookCategoryLabel(cat)}</span>
                {hasUnread && (
                  <span
                    className="cs-nb-dot"
                    data-notebook-unread-cat={cat.id}
                    aria-label={ui("分类内有未读提醒")}
                  />
                )}
                <span className="cs-side-count">{count}</span>
              </button>
            )
          })}
          <button type="button" data-journal="true" className={`cs-side-item ${activeInNotebook && journal?'active':''}`}
            onClick={()=>{notebookStore.closeNote();openJournal();onOpenNotebook()}}>
            <span className="cs-side-icon"><CalendarDays size={15}/></span><span className="cs-side-label">{ui("日志")}</span>
          </button>
          <button type="button" data-bookshelf="true" className={`cs-side-item ${activeInNotebook && viewingShelf && !art?'active':''}`}
            onClick={()=>{notebookStore.closeNote();openShelf(true,false);onOpenNotebook()}}>
            <span className="cs-side-icon"><Library size={15}/></span><span className="cs-side-label">{ui("书架")}</span>
          </button>
          <button type="button" data-art-shelf className={`cs-side-item ${activeInNotebook && viewingShelf && art?'active':''}`}
            onClick={()=>{notebookStore.closeNote();openShelf(true,true);onOpenNotebook()}}>
            <span className="cs-side-icon"><Palette size={15}/></span><span className="cs-side-label">{ui("画册")}</span>
          </button>
        </div>
      </div>

      {modalPortal}
      {contextPortal}
    </>
  )
}
