import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Film, Image } from 'lucide-react'
import { countSelected, IMPORT_PAGE_SIZE, selectionRange, updateExclusions } from '../../utils/importSelection'
import { dropStorage } from '../../utils/dropPreferences'
import { AddAssetsHeader, AddMediaCard, AddMediaPreview, useAddText, type AddMedia } from './AddAssetsShared'
import { PortalPopover } from './PortalPopover'

type PreviewItem = AddMedia & {
  index:number; url:string; source?:'folder'|'both'|'explicit'
}
export type Preview = {
  id:string; name:string; counts:Record<string,number>; folder:boolean; total:number; skipped:number; errors:number
  matches:number[]; eligible:number[]; editor:string; recursive:boolean; offset:number; page:PreviewItem[]
  sources?:{name:string; id:string; kind:string}[]
}
type Props = {
  preview:Preview; filter:string; paging:boolean; destination:{name:string}; decision:boolean
  applyDrop:(preview:Preview,mode:string,remember:boolean)=>void
  page:(filter:string,offset?:number,recursive?:boolean)=>void
  discard:()=>void; confirm:(excluded:Set<number>)=>void
  excluded:ReadonlySet<number>; onExcluded:(ids:Set<number>)=>void
  onBack?:()=>void; onRemoveSource?:(id:string)=>void
}
type Menu = 'more' | 'sources'
const narrowScreen = '(max-width: 1040px)'

export function ImportReview({preview, filter, paging, destination, decision, applyDrop, page, discard,
  confirm, excluded, onExcluded, onBack, onRemoveSource}: Props) {
  const t = useAddText()
  const [remember, rememberChoice] = useState(false)
  const [menu, setMenu] = useState<Menu>()
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(narrowScreen).matches ?? false)
  const anchor = useRef<number | undefined>(undefined)
  const more = useRef<HTMLButtonElement>(null)
  const sources = useRef<HTMLButtonElement>(null)
  const sent = useRef(false)
  const menuAnchor = menu === 'sources' ? sources : more
  const compact = narrow || /^(en|ja)(-|$)/i.test(document.documentElement.lang)
  const sum = preview.eligible.length
  const selected = countSelected(preview.eligible, excluded)
  const matches = preview.matches
  const pages = Math.ceil(matches.length / IMPORT_PAGE_SIZE)
  const pageNo = Math.floor(preview.offset / IMPORT_PAGE_SIZE) + 1
  const removable = !!onRemoveSource && !!preview.sources?.length
  const back = !decision && onBack ? onBack : discard
  useEffect(() => {
    anchor.current = undefined
    sent.current = false
    setMenu(undefined)
  }, [preview.id, preview.recursive, filter, compact])
  useEffect(() => {
    const mq = window.matchMedia?.(narrowScreen)
    const change = () => setNarrow(mq.matches)
    mq?.addEventListener('change', change)
    return () => mq?.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    const escape = (e:KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (menu) {
        setMenu(undefined)
        menuAnchor.current?.focus({preventScroll:true})
      } else if (!e.repeat) back()
    }
    window.addEventListener('keydown',escape,true)
    return () => window.removeEventListener('keydown',escape,true)
  }, [menu, menuAnchor, back])

  if (decision) return createPortal(<div className="ir-aa-shell">
    <section className="ir-aa-dialog ir-aa-decision" data-view="decision" role="dialog" aria-modal="true"
      aria-label={t('如何处理拖入的素材？')}>
      <AddAssetsHeader title={t('如何处理拖入的素材？')} onClose={discard}/>
      <div className="ir-aa-ask-body">
        {preview.page[0] && <div className="ir-aa-ask-summary">
          <AddMediaPreview item={preview.page[0]}/><span>{preview.page[0].name} · {t('共 {} 项',sum)}</span>
        </div>}
        <div className="ir-aa-ask-actions">
          <button onClick={()=>applyDrop(preview,'gallery',remember)}>
            <Image size={20}/><strong>{t('导入画廊')}</strong>
            <small>{dropStorage()==='link' ? t('仅引用原文件') : t('复制到拖入素材')}</small>
          </button>
          <button onClick={()=>applyDrop(preview,'edit',remember)}>
            <Film size={20}/><strong>{t('直接编辑')}</strong><small>IR {preview.editor}</small>
          </button>
        </div>
        <label><input type="checkbox" checked={remember} onChange={e=>rememberChoice(e.target.checked)}/> {t('此后默认使用此方式')}</label>
        <small>{t('可在偏好设置中更改，按住 Shift 拖入可临时询问。')}</small>
      </div>
    </section>
  </div>,document.body)

  function change(ids:number[],mode:'yes'|'no'|'invert') {
    if (paging || sent.current) return
    onExcluded(updateExclusions(excluded, ids, mode))
    setMenu(undefined)
  }
  function toggle(item: PreviewItem, extend:boolean) {
    const first = anchor.current
    if (extend && first !== undefined && matches.includes(first)) {
      change(selectionRange(matches,first,item.index),'yes')
    } else change([item.index],'invert')
    anchor.current = item.index
  }
  function submit() {
    if (!selected || paging || sent.current) return
    sent.current = true
    confirm(new Set(excluded))
  }
  const captions = [
    ['all', t('全部')], ['image', t('图片')], ['video', t('视频')], ['audio', t('音频')]
  ]
  const bulk = <>
    <button className="ir-aa-btn" data-aa-all disabled={paging || !matches.length} onClick={()=>change(matches,'yes')}>{t('全选当前筛选')}</button>
    <button className="ir-aa-btn" data-aa-invert disabled={paging || !matches.length} onClick={()=>change(matches,'invert')}>{t('反选当前筛选')}</button>
    <button className="ir-aa-btn" data-aa-clear disabled={paging || !matches.length} onClick={()=>change(matches,'no')}>{t('清空选择')}</button>
  </>
  const recursion = preview.folder && <button className="ir-aa-recursion" type="button" role="switch"
    aria-checked={preview.recursive} disabled={paging} data-aa-recursive
    onClick={()=>{setMenu(undefined);page(filter,0,!preview.recursive)}}>
    <span aria-hidden="true"/>{t('包含子文件夹')}
  </button>
  return createPortal(<div className="ir-aa-shell" onClick={e=>{if (e.target===e.currentTarget) back()}}>
    <section className="ir-aa-dialog ir-aa-review" role="dialog" data-view="preview" aria-modal="true"
      aria-label={t('预览素材')} aria-busy={paging}>
      <AddAssetsHeader title={t('预览素材')} onBack={onBack} onClose={discard}/>
      <nav className="ir-aa-preview-tools" aria-label={t('预览素材')}>
        <div className="ir-aa-filters" role="group" aria-label={t('素材类型')}>
          {captions.map(([key,label])=><button key={key} type="button" data-aa-filter={key} disabled={paging}
            aria-pressed={filter===key} onClick={()=>page(key)}>
            {label} ({key==='all' ? sum : preview.counts[key] ?? 0})
          </button>)}
        </div>
        {compact ? <button className="ir-aa-btn" type="button" ref={more} data-aa-more aria-haspopup="menu"
          aria-expanded={menu==='more'} onClick={()=>setMenu(menu==='more'?undefined:'more')}>
          <Ellipsis size={15}/>{t('更多操作')}
        </button> : <>
          {recursion}
          <div className="ir-aa-bulk">
            {bulk}
            {removable && <button type="button" ref={sources} className="ir-aa-btn ghost" data-aa-sources
              aria-expanded={menu==='sources'} aria-haspopup="menu"
              onClick={()=>setMenu(menu==='sources'?undefined:'sources')}>{t('移除来源')}<ChevronDown size={13}/></button>}
          </div>
        </>}
      </nav>
      {menu && <PortalPopover open anchorEl={menuAnchor.current} align="end" minWidth={202} maxWidth={320}
        className="ir-aa-menu cs-anim-pop" onClose={()=>setMenu(undefined)}>
        <div data-aa-more-panel className="ir-aa-options">
          {compact && <>{recursion}{bulk}</>}
          {removable && <>
            <strong>{t('移除来源')}</strong>
            {preview.sources?.map(src=><button type="button" className="ir-aa-remove" key={src.id}
              data-aa-remove-source={src.id} disabled={paging}
              onClick={()=>{setMenu(undefined);onRemoveSource?.(src.id)}}>{src.name}</button>)}
          </>}
        </div>
      </PortalPopover>}
      <div className="ir-aa-preview-source">
        <span>{t('已选来源')} · {preview.sources?.length
          ? preview.sources.slice(0,3).map(item=>item.name).join(' · ')+(preview.sources.length>3?' …':'')
          : preview.name}</span>
        {(preview.skipped > 0 || preview.errors > 0) && <span>{t('跳过 {} · 无法读取 {}',preview.skipped,preview.errors)}</span>}
      </div>
      <div className="ir-aa-grid ir-aa-review-grid" key={preview.id+':'+filter+':'+preview.offset}>
        {preview.page.map(item=><AddMediaCard key={item.index} item={item} checked={!excluded.has(item.index)}
          disabled={paging} badge={excluded.has(item.index) ? t('已排除') :
            item.source==='both' ? t('目录 + 单独保留') :
            item.source==='explicit' ? t('已单独保留') :
            item.source==='folder' ? t('随目录包含') : undefined}
          onToggle={shift=>toggle(item,shift)}/>)}
        {!preview.page.length && <div className="ir-aa-empty" role="status">
          <Image size={28}/>{t('没有可预览的素材')}
        </div>}
      </div>
      <footer className="ir-aa-footer">
        <div className="ir-aa-totals">
          <strong aria-live="polite" data-aa-selected>{t('已选择 {} / {} 项',selected,sum)}</strong>
          <small>{t('批量操作适用于当前筛选的所有页')}</small>
        </div>
        {pages>1 && <div className="ir-aa-pagination">
          <button className="ir-aa-icon" type="button" data-aa-prev aria-label={t('上一页')}
            disabled={paging || pageNo===1} onClick={()=>page(filter,preview.offset-IMPORT_PAGE_SIZE)}><ChevronLeft size={16}/></button>
          <span>{pageNo} / {pages}</span>
          <button className="ir-aa-icon" type="button" data-aa-next aria-label={t('下一页')}
            disabled={paging || pageNo>=pages} onClick={()=>page(filter,preview.offset+IMPORT_PAGE_SIZE)}><ChevronRight size={16}/></button>
        </div>}
        <div className="ir-aa-confirm-buttons">
          <button type="button" className="ir-aa-btn ghost" onClick={discard}>{t('取消')}</button>
          <button type="button" className="ir-aa-btn primary" data-aa-confirm disabled={!selected||paging}
            onClick={submit} aria-label={t('添加所选到 {} ({})',destination.name||t('素材库'),selected)}>
            {t('确认添加')} ({selected})
          </button>
        </div>
      </footer>
    </section>
  </div>,document.body)
}
