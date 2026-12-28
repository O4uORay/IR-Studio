import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import type { ReactNode } from 'react'
import { Copy, FolderPlus, Pencil, Plus, Trash2 } from 'lucide-react'
import type { PromptGroup, PromptRecord } from '../../types'

export function PromptLibraryView({
  prompts,
  groups,
  activeGroupId,
  onSelectGroup,
  onCreateGroup,
  onCreatePrompt,
  onCopy,
  onEdit,
  onDelete
}: {
  prompts: PromptRecord[]
  groups: PromptGroup[]
  activeGroupId?: number
  onSelectGroup: (id?: number) => void
  onCreateGroup: () => void
  onCreatePrompt: () => void
  onCopy: (p: PromptRecord) => void
  onEdit: (p: PromptRecord) => void
  onDelete: (p: PromptRecord) => void
}) {
  useUiLocale()

  const visible = activeGroupId ? prompts.filter(p => p.groupId === activeGroupId) : prompts
  return (
    <div className="cs-page-stack cs-anim-fade">
      <div className="cs-page-header">
        <div>
          <h1>{ui("提示词管理")}</h1>
          <p>{ui("按场景分组沉淀高频正向与反向提示词，支持一键复制复用。")}</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="cs-ghost-btn" onClick={onCreateGroup}><FolderPlus size={14} />{ui("新建分组")}</button>
          <button className="cs-primary-btn" onClick={onCreatePrompt}><Plus size={14} />{ui("新建提示词")}</button>
        </div>
      </div>

      <div className="cs-prompt-layout">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <button className={`cs-side-item ${!activeGroupId ? 'active' : ''}`} onClick={() => onSelectGroup(undefined)}>
            <span className="cs-side-label">{ui("全部分组")}</span>
            <span className="cs-side-count">{prompts.length}</span>
          </button>
          {groups.map(g => (
            <button key={g.id} className={`cs-side-item ${activeGroupId === g.id ? 'active' : ''}`} onClick={() => onSelectGroup(g.id)}>
              <span className="cs-side-label">{g.name}</span>
              <span className="cs-side-count">{prompts.filter(p => p.groupId === g.id).length}</span>
            </button>
          ))}
        </div>

        <div className="cs-prompt-grid">
          {visible.map(p => (
            <article className="cs-prompt-card" key={p.id}>
              {p.imageUrl && (
                <div className="cs-prompt-cover">
                  <img src={p.imageUrl} alt={p.title} />
                  <span className="cs-badge" style={{ position: 'absolute', top: 8, left: 8 }}>
                    {p.visibility === 'public' ? ui("公开") : ui("私有")}
                  </span>
                </div>
              )}
              <div className="cs-prompt-body">
                <strong style={{ fontSize: 'var(--text-base)' }}>{p.title}</strong>
                <p className="cs-prompt-excerpt">{p.prompt}</p>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                  <button className="cs-mini-action" onClick={() => onCopy(p)}><Copy size={12} />{ui("复制正向")}</button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="cs-mini-action" onClick={() => onEdit(p)}><Pencil size={12} />{ui("编辑")}</button>
                    <button className="cs-mini-action" style={{ color: 'var(--semantic-danger)' }} onClick={() => onDelete(p)}><Trash2 size={12} />{ui("删除")}</button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}

export function AssetCatalogView({
  title,
  subtitle,
  icon,
  items
}: {
  title: string
  subtitle: string
  icon: ReactNode
  items: { title: string; sub: string; badge: string }[]
}) {
  return (
    <div className="cs-page-stack cs-anim-fade">
      <div className="cs-page-header">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="cs-catalog-grid">
        {items.map((item, i) => (
          <article className="cs-catalog-card" key={`${item.title}-${i}`}>
            <div className="cs-catalog-icon-box">
              {icon}
              <span className="cs-badge" style={{ position: 'absolute', top: 8, left: 8 }}>{item.badge}</span>
            </div>
            <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.title}>{item.title}</strong>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{item.sub}</span>
          </article>
        ))}
      </div>
    </div>
  )
}
