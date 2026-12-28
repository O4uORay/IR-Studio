import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useState } from 'react'
import { Copy, MoreHorizontal } from 'lucide-react'
import type { PromptRecord } from '../../types'

export function PromptCard({ prompt, onEdit, onCopy, onDelete }: { prompt: PromptRecord; onEdit: () => void; onCopy: () => void; onDelete: () => void }) {
  useUiLocale()

  const [menuOpen, setMenuOpen] = useState(false)
  return <article className={`prompt-card ${prompt.imageUrl ? 'with-cover' : 'without-cover'}`}>
    {prompt.imageUrl && <div className="prompt-cover"><img src={prompt.imageUrl} alt={prompt.title}/><span className={`visibility ${prompt.visibility}`}>{prompt.visibility === 'public' ? ui("公开") : ui("私有")}</span></div>}
    <div className="prompt-body"><div className="prompt-heading"><strong>{prompt.title}</strong><div className="prompt-menu-wrap"><button aria-label={ui("提示词菜单")} onClick={(event) => { event.stopPropagation(); setMenuOpen(value => !value) }}><MoreHorizontal size={18}/></button>{menuOpen && <div className="prompt-menu" onClick={event => event.stopPropagation()}><button onClick={() => { setMenuOpen(false); onEdit() }}>{ui("编辑")}</button><button className="danger" onClick={() => { setMenuOpen(false); if (window.confirm(ui("确认删除提示词“{}”？", prompt.title))) onDelete() }}>{ui("删除")}</button></div>}</div></div>
      <p>{prompt.prompt || ui("尚未填写提示词内容")}</p><div className="prompt-meta"><span>{prompt.groupName || ui("未分组")}</span></div>
      <div className="prompt-actions"><button onClick={onCopy}><Copy size={15}/>{ui("复制提示词")}</button><button onClick={onEdit}>{ui("编辑")}</button></div>
    </div>
  </article>
}