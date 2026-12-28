import {duplicateArt} from '../../utils/creativeExchange'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {rows,siblings,affected,ancestors,rootSelection,move,validate,selectedIds,pick,preserveClips} from '../../utils/artTree'
import {FolderPlus,CornerDownRight,Grid2X2,Folder,ArrowUpFromLine} from 'lucide-react'
import {blends,blendGroups} from '../../utils/artFill'
import {PaintBucket} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FolderOpen,
  GripVertical,
  Layers,
  Lock,
  Merge,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Star,
  Trash2,
  Unlock
} from 'lucide-react'
import {
  composite,
  initialStack,
  layer,
  paint,
  selected,
  uid,
  type Layer,
  type Mask,
  type Stack,
  type Style
} from '../../utils/artRenderer'
import type { SketchPageMeta } from '../../utils/notebookBookshelfModel'
import { loadSketchPage } from '../../utils/sketchbookStore'
import type { Pen, Prefs, Tip } from '../../utils/brushEngine'
import { invoke } from '../../bridge'
import { safeGetJson, safeSetJson } from '../../utils/safeStorage'
import { setInk } from '../../utils/inkStore'
import { pens } from './InkSettings'
import { InkColorPicker } from './InkColorPicker'

type ThumbSource=(item?:Layer)=>HTMLCanvasElement|null|undefined
export function ArtThumb({
  source,
  item,
  stack,
  meta,
  book,
  maxWidth = 168
}: {
  source?:ThumbSource
  item?:Layer
  stack?: Stack
  meta: SketchPageMeta
  book?: string
  maxWidth?: number
}) {
  useUiLocale()

  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let alive = true
    const draw = (data: Stack) => {
      if (!alive) return
      const w = Math.max(64, maxWidth)
      const h = Math.max(1, Math.min(Math.round(w * 1.8), Math.round((meta.height / Math.max(1, meta.width)) * w)))
      // A live gesture can temporarily change the committed canvas. Wait for
      // its end rather than showing the preview or replaying its history.
      const pixels=source?.(item)
      if(source&&pixels===null){
        timer=window.setTimeout(()=>draw(data),100)
        return
      }
      el.width = w
      el.height = h
      if(pixels?.width){
        const g=el.getContext('2d')!
        g.globalAlpha=(item?.opacity??100)/100
        g.drawImage(pixels,0,0,w,h)
        return
      }
      composite(
        el.getContext('2d', { willReadFrequently: true })!,
        data,
        (1000 * meta.height) / Math.max(1, meta.width),
        undefined,
        meta.width,
        meta.height
      )
    }
    let timer = 0
    const obs = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      obs.disconnect()
      timer = window.setTimeout(() => {
        if (stack) draw(stack)
        else if (book) {
          void loadSketchPage(book, meta.id, meta)
            .then(p => draw(p.stack ?? initialStack(p.strokes)))
            .catch(() => { if (alive) el.title = ui("画页读取失败") })
        }
      }, stack ? 120 : 90)
    })
    obs.observe(el)
    return () => {
      alive = false
      clearTimeout(timer)
      obs.disconnect()
    }
  }, [meta.id, meta.width, meta.height, stack ? undefined : meta.updated, stack?.layers, book, maxWidth])
  return (
    <canvas
      ref={ref}
      style={{
        background: meta.paper === 'transparent' ? 'transparent' : (meta.paper || '#ffffff'),
        aspectRatio: `${meta.width}/${meta.height}`
      }}
    />
  )
}

export function ArtPagesPanel({
  bookId,
  pages,
  safeIdx,
  coverPageId,
  liveStack,
  source,
  deleted,
  disabled,
  onSelectPage,
  onAddPage,
  onCopyPage,
  onRenamePage,
  onMovePage,
  onDeletePage,
  onRestorePage,
  onSetCoverPage
}: {
  bookId: string
  pages: SketchPageMeta[]
  safeIdx: number
  coverPageId?: string
  source:ThumbSource
  liveStack: Stack
  deleted?: { page: SketchPageMeta; index: number }
  disabled?: boolean
  onSelectPage: (index: number) => void
  onAddPage: () => void
  onCopyPage: () => void
  onRenamePage: (page: SketchPageMeta, name: string) => void
  onMovePage: (targetIndex: number) => void
  onDeletePage: () => void
  onRestorePage: () => void
  onSetCoverPage: (pageId: string) => void
}) {
  useUiLocale()

  const currentMeta = pages[safeIdx] ?? pages[0]
  return (
    <div className="art-drawer-panel art-pages-panel" data-art-pages-panel>
      <header className="art-panel-head">
        <div className="art-panel-title">
          <strong>{ui("画页")}</strong>
          <span className="art-count-badge">{safeIdx + 1} / {pages.length}</span>
        </div>
        <div className="art-panel-head-actions">
          <button
            type="button"
            className="art-layer-icon-btn"
            disabled={disabled}
            title={ui("复制当前画页")}
            aria-label={ui("复制画页")}
            onClick={onCopyPage}
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            className="art-head-accent-btn"
            disabled={disabled}
            title={ui("新建画页")}
            aria-label={ui("新建画页")}
            onClick={onAddPage}
          >
            <Plus size={14} />
            <span>{ui("新建")}</span>
          </button>
        </div>
      </header>

      <div className="art-pages-list">
        {pages.map((p, i) => {
          const isCurrent = i === safeIdx
          const isCover = coverPageId === p.id
          return (
            <article
              key={p.id}
              data-art-page={p.id}
              className={`art-page-card ${isCurrent ? 'is-active' : ''}`}
              aria-current={isCurrent || undefined}
            >
              <button
                type="button"
                className="art-page-thumb-btn"
                disabled={disabled}
                onClick={() => onSelectPage(i)}
              >
                <div
                  className={`art-page-thumb-box ${p.paper === 'transparent' ? 'is-transparent' : ''}`}
                  style={p.paper && p.paper !== 'transparent' ? { backgroundColor: p.paper } : undefined}
                >
                  <ArtThumb source={isCurrent?source:undefined} book={bookId} stack={isCurrent ? liveStack : undefined} meta={p} maxWidth={184} />
                </div>
                <span className="art-page-index">{i + 1}</span>
                {isCover && (
                  <span className="art-page-cover-tag" title={ui("当前画本封面页")}>
                    <Star size={10} fill="currentColor" /> {ui("封面")}
                  </span>
                )}
              </button>

              <div className="art-page-foot">
                <input
                  type="text"
                  aria-label={ui("画页名称")}
                  maxLength={50}
                  disabled={disabled}
                  value={p.name ?? ui("画页 {}", i + 1)}
                  onChange={e => onRenamePage(p, e.target.value)}
                />
                <div className="art-page-actions">
                  <button
                    type="button"
                    disabled={disabled}
                    className={isCover ? 'is-starred' : ''}
                    title={isCover ? ui("取消指定封面页") : ui("设为画本封面页")}
                    aria-label={ui("设为画本封面页")}
                    onClick={() => onSetCoverPage(p.id)}
                  >
                    <Star size={12} fill={isCover ? 'currentColor' : 'none'} />
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      <footer className="art-pages-footer">
        <span className="art-pages-dim" title={ui("当前画布尺寸与分辨率")}>
          {currentMeta ? `${currentMeta.width}×${currentMeta.height}` : ''}
        </span>
        <div className="art-pages-nav">
          <button
            type="button"
            disabled={disabled || safeIdx <= 0}
            title={ui("上移当前画页")}
            aria-label={ui("上移画页")}
            onClick={() => onMovePage(safeIdx - 1)}
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            disabled={disabled || safeIdx >= pages.length - 1}
            title={ui("下移当前画页")}
            aria-label={ui("下移画页")}
            onClick={() => onMovePage(safeIdx + 1)}
          >
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            disabled={disabled || pages.length <= 1}
            title={ui("删除当前画页")}
            aria-label={ui("删除画页")}
            onClick={onDeletePage}
          >
            <Trash2 size={13} />
          </button>
          {deleted && (
            <button
              type="button"
              disabled={disabled}
              title={ui("恢复刚删除的画页")}
              aria-label={ui("恢复删除的画页")}
              onClick={onRestorePage}
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            disabled={disabled || safeIdx <= 0}
            title={ui("上一页")}
            aria-label={ui("上一页")}
            onClick={() => onSelectPage(safeIdx - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            disabled={disabled || safeIdx >= pages.length - 1}
            title={ui("下一页")}
            aria-label={ui("下一页")}
            onClick={() => onSelectPage(safeIdx + 1)}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </footer>
    </div>
  )
}

function LayerThumb({ item, state, page, source }: { source:ThumbSource; item: Layer; state: Stack; page: SketchPageMeta }) {
  // The layer and its referenced masks are immutable. Unrelated strokes do not invalidate it.
  const snapshot = useMemo(() => ({ ...state, layers: [{ ...item, visible: true,parent:undefined,clip:false,blend:undefined }] }), [item])
  return <ArtThumb item={item} source={source} stack={snapshot} meta={{ ...page, paper: 'transparent' }} maxWidth={88} />
}

export function LayerPanel({
  source,
  notify,
  state,
  change,
  page,
  fault,
  onPaperChange,
  disabled
}: {
  state: Stack
  source:ThumbSource
  notify: (msg:string)=>void
  change: (s: Stack) => void
  page: SketchPageMeta
  fault?: boolean
  onPaperChange?: (paper: string) => void
  disabled?: boolean
}) {
  const locale = useUiLocale()
  const options = useMemo(() => blendGroups.map(({label,modes}) => (
    <optgroup key={label} label={label}>
      {modes.map(mode => <option key={mode} value={mode}>{blends[mode]}</option>)}
    </optgroup>
  )), [locale])

  const { layers } = state
  const active = selected(state)
  const [dropId,setDropId]=useState<string>()
  const [folded,fold]=useState(new Set<string>())
  const shown=rows(layers,folded),ids=selectedIds(state)
  const roots=rootSelection(layers,ids),tree=affected(layers,ids)
  const peers=siblings(layers,active.parent),i=peers.indexOf(active),lower=peers[i-1]
  const protectedByGroup=(l:Layer)=>ancestors(layers,l).some(a=>a.locked)
  const frozen=!!disabled||protectedByGroup(active)||active.locked
  const canMerge=!frozen&&ids.length===1&&lower&&!lower.locked&&lower.visible&&active.visible&&
    ![active,lower].some(l=>l.group||l.blend||l.clip||l.alphaLock)&&!peers[i+1]?.clip
  function apply(next:Layer[],id=active.id,selection=[id],clipChange=false){
    if(disabled)return
    try{
      validate(next)
      if(!clipChange)preserveClips(layers,next)
      change(pick({...state,layers:next},selection,id))
    }catch(e){notify((e as Error).message)}
  }
  function patch(l:Layer,p:Partial<Layer>){
    if(protectedByGroup(l)||l.locked&&!('locked' in p||'visible' in p))return
    apply(layers.map(a=>a===l?{...a,...p}:a),active.id,ids,'clip' in p)
  }
  function batch(p:Partial<Layer>){
    if(roots.some(l=>protectedByGroup(l)||l.locked&&'tag' in p))return
    apply(layers.map(l=>roots.includes(l)?{...l,...p}:l),active.id,ids)
  }
  function choose(l:Layer,e:React.MouseEvent){
    if(disabled)return
    const from=shown.findIndex(r=>r.l===active),to=shown.findIndex(r=>r.l===l)
    let next=[l.id]
    if(e.shiftKey&&from>=0)next=shown.slice(Math.min(from,to),Math.max(from,to)+1).map(r=>r.l.id)
    else if(e.ctrlKey||e.metaKey)next=ids.includes(l.id)&&ids.length>1?ids.filter(id=>id!==l.id):Array.from(new Set([...ids,l.id]))
    change(pick(state,next,next.includes(l.id)?l.id:next[0]))
  }
  function insert(l:Layer){
    if(protectedByGroup(active)||active.group&&active.locked)return notify(ui("请先解锁文件夹"))
    const next=layers.slice()
    const parent=active.group?active.id:active.parent
    let at=active.group?layers.length:layers.indexOf(active)+1
    if(!active.group)for(const a of peers.slice(i+1)){if(!a.clip)break;at=layers.indexOf(a)+1}
    next.splice(at,0,{...l,parent})
    if(parent)fold(new Set([...folded].filter(id=>id!==parent)))
    apply(next,l.id)
  }
  function makeGroup(){
    const g={...layer(ui("文件夹 ")+(layers.filter(a=>a.group).length+1)),group:true,pass:true}
    if(ids.length===1)return insert(g)
    if(roots.some(l=>l.parent!==active.parent||l.locked||protectedByGroup(l)))return notify(ui("请选择同一层级的未锁定图层"))
    const order=roots.map(l=>peers.indexOf(l))
    if(Math.max(...order)-Math.min(...order)+1!==order.length)return notify(ui("请选择连续图层，以保留合成顺序"))
    const next=layers.map(l=>roots.includes(l)?{...l,parent:g.id}:l)
    next.splice(layers.indexOf(roots[0]),0,{...g,parent:active.parent})
    apply(next,g.id)
  }
  function remove(){
    if(tree.some(l=>l.locked||protectedByGroup(l)))return notify(ui("请先解除所选内容的锁定"))
    const rest=layers.filter(l=>!tree.includes(l))
    if(!rest.length)rest.push(layer(ui("图层 1")))
    apply(rest,rest.at(-1)!.id)
  }
  function copy(){
    if(disabled)return
    try{change(duplicateArt(state,ui(" 副本")))}
    catch(e){notify((e as Error).message)}
  }
  function merge(){
    if(!canMerge)return
    const merged={...layer(lower.name+ui(" · 合并")),parent:active.parent,parts:[lower,active]}
    apply(layers.filter(l=>l!==active).map(l=>l===lower?merged:l),merged.id)
  }
  function relocate(moving:string[],parent?:string,anchor?:Layer,above=true){
    if(parent&&layers.some(l=>l.id===parent&&(l.locked||protectedByGroup(l))))return notify(ui("目标组已锁定"))
    try{
      apply(move(layers,moving,parent,anchor,above),moving.at(-1)!,moving)
      if(parent)fold(new Set([...folded].filter(id=>id!==parent)))
    }catch(e){notify((e as Error).message)}
  }

  return (
    <section className="art-layers-section" data-art-section="layers">
      <header className="art-layers-head">
        <div className="art-panel-title">
          <Layers size={14} />
          <strong>{ui("图层")}</strong>
          <span className="art-count-badge">{layers.length}</span>
        </div>
        <div className="art-layer-toolbar">
          <button title={ui("新建文件夹 · 多选时将选中层编组")} aria-label={ui("新建文件夹")} disabled={disabled||layers.length>=48} onClick={makeGroup}><FolderPlus size={14}/></button>
          <button
            type="button"
            title={ui("新建图层")}
            aria-label={ui("新建图层")}
            disabled={disabled || layers.length >= 48}
            onClick={() => insert(layer(ui("图层 ") + (layers.length + 1)))}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            title={ui("复制图层")}
            aria-label={ui("复制图层")}
            disabled={disabled || layers.length >= 48}
            onClick={copy}
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            title={canMerge?ui("向下合并"):ui("仅可合并独立、可见且已解锁的普通图层")}
            aria-label={ui("向下合并")} disabled={!canMerge} onClick={merge}
          >
            <Merge size={13} />
          </button>
          <button
            type="button"
            title={ui("删除图层")}
            aria-label={ui("删除图层")}
            disabled={disabled || layers.length === 1 || active.locked}
            onClick={remove}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </header>

      <div className="art-layer-actions">
        {ids.length>1?<>
          <span>{ui("已选")} {ids.length}</span>
          <button disabled={disabled} onClick={()=>batch({visible:!roots.every(a=>a.visible)})}>{ui("显隐")}</button>
          <button disabled={disabled} onClick={()=>batch({locked:!roots.every(a=>a.locked)})}>{ui("锁定")}</button>
        </>:active.group?<span>{ui("文件夹 ·")} {siblings(layers,active.id).length} {ui("项")}</span>:<>
          <button disabled={frozen||i===0} aria-label={ui("剪贴蒙版")} aria-pressed={!!active.clip} title={ui("剪贴至下方底层")} onClick={()=>patch(active,{clip:!active.clip})}><CornerDownRight size={13}/>{ui("剪贴")}</button>
          <button disabled={frozen} aria-label={ui("锁定透明像素")} aria-pressed={!!active.alphaLock} title={ui("只修改已有像素的颜色")} onClick={()=>patch(active,{alphaLock:!active.alphaLock})}><Grid2X2 size={13}/>{ui("锁透明")}</button>
        </>}
        {active.parent&&<button disabled={frozen} title={ui("移出当前文件夹")} aria-label={ui("移出当前文件夹")} onClick={()=>{const p=ancestors(layers,active)[0];relocate(ids,p.parent,p)}}><ArrowUpFromLine size={13}/></button>}
        <select aria-label={ui("图层颜色标签")} title={ui("图层颜色标签")} disabled={frozen} value={active.tag??''} onChange={e=>batch({tag:e.target.value})}>
          {Object.entries({'':ui("无标"),'#ee7777':ui("红色"),'#e9aa49':ui("橙色"),'#4ab790':ui("绿色"),'#5792e6':ui("蓝色"),'#a17add':ui("紫色")}).map(([v,t])=><option key={v} value={v}>{t}</option>)}
        </select>
      </div>
      <label className="art-slider-field art-layer-opacity">
        <span>{ui("不透明度")}</span>
        <input
          aria-label={ui("图层不透明度")}
          disabled={frozen}
          type="range"
          min={0}
          max={100}
          value={active.opacity}
          onChange={e => patch(active, { opacity: +e.target.value })}
        />
        <output>{active.opacity}%</output>
      </label>

      <div className="art-layer-list" role="list">
        {shown.map(({l,depth}) => {
          const isCurrent = ids.includes(l.id)
          const mode = l.group && l.pass && l.opacity === 100 ? 'pass' : l.blend ?? 'source-over'
          return (
            <div
              key={l.id}
              role="listitem"
              data-art-layer={l.id}
              style={{'--art-indent':Math.min(36,depth*10)+'px',borderLeft:l.tag?'3px solid '+l.tag:undefined} as React.CSSProperties}
              className={`art-layer-row ${isCurrent ? 'is-active' : ''} ${dropId === l.id ? 'is-drop-target' : ''} ${!l.visible ? 'is-hidden' : ''}`}
              aria-current={isCurrent || undefined}
              draggable={!disabled}
              onDragStart={e => { if (!disabled) e.dataTransfer.setData('ir/layer', l.id) }}
              onDragOver={e => { if (!disabled) { e.preventDefault(); setDropId(l.id) } }}
              onDragLeave={() => setDropId(cur => (cur === l.id ? undefined : cur))}
              onDrop={e => {
                e.preventDefault()
                setDropId(undefined)
                if (disabled) return
                const from=layers.find(a=>a.id===e.dataTransfer.getData('ir/layer'))
                if(!from||from===l)return
                const moving=ids.includes(from.id)?ids:[from.id]
                const r=e.currentTarget.getBoundingClientRect(),y=(e.clientY-r.top)/r.height
                if(l.group&&y>.2&&y<.8)relocate(moving,l.id)
                else relocate(moving,l.parent,l,y<.5)
              }}
              onDragEnd={() => setDropId(undefined)}
              onClick={e=>choose(l,e)}
            >
              <button
                type="button"
                className="art-layer-icon-btn"
                disabled={disabled}
                title={l.visible ? ui("隐藏图层") : ui("显示图层")}
                aria-label={l.visible ? ui("隐藏图层") : ui("显示图层")}
                onClick={e => {
                  e.stopPropagation()
                  patch(l, { visible: !l.visible })
                }}
              >
                {l.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>

              {l.group?<button className="art-folder-toggle" title={folded.has(l.id)?ui("展开文件夹"):ui("折叠文件夹")} aria-expanded={!folded.has(l.id)}
                onClick={e=>{e.stopPropagation();const next=new Set(folded);if(next.has(l.id))next.delete(l.id);else{next.add(l.id);if(ancestors(layers,active).includes(l))change(pick(state,[l.id],l.id))}fold(next)}}>
                {folded.has(l.id)?<Folder size={16}/>:<FolderOpen size={16}/>}
              </button>:<div className="art-layer-thumb">
                {l.clip&&<CornerDownRight size={12}/>}<LayerThumb source={source} item={l} state={state} page={page}/>
              </div>}

              <div className="art-layer-info">
                <input
                  type="text"
                  aria-label={ui("图层名称")}
                  maxLength={50}
                  disabled={disabled||l.locked||protectedByGroup(l)}
                  value={l.name}
                  onClick={e=>{e.stopPropagation();if(e.ctrlKey||e.shiftKey)e.currentTarget.blur();if(l!==active||e.ctrlKey||e.shiftKey)choose(l,e)}}
                  onChange={e => patch(l, { name: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                />
                <div className="art-layer-meta">
                  <select className="art-layer-blend" aria-label={ui("图层混合模式") + ' · ' + l.name}
                    title={mode === 'pass' ? ui("穿透") : blends[mode]}
                    disabled={disabled || l.locked || protectedByGroup(l)} value={mode}
                    onPointerDown={e => e.stopPropagation()}
                    onClick={e => e.stopPropagation()}
                    onDragStart={e => e.preventDefault()}
                    onChange={e => {
                      const value = e.currentTarget.value
                      patch(l, {
                        pass: value === 'pass',
                        blend: value === 'source-over' || value === 'pass' ? undefined : value as Layer['blend']
                      })
                    }}>
                    {l.group && <option disabled={l.opacity !== 100} value="pass">{l.opacity === 100 ? ui("穿透") : ui("穿透需 100% 不透明度")}</option>}
                    {options}
                  </select>
                  {l.alphaLock && <Grid2X2 size={12} aria-label={ui("锁定透明像素")} />}
                  <small>{l.opacity}%</small>
                </div>
              </div>

              <button
                type="button"
                className={`art-layer-icon-btn ${l.locked ? 'is-locked' : ''}`}
                disabled={disabled}
                title={l.locked ? ui("解锁图层") : ui("锁定图层")}
                aria-label={l.locked ? ui("解锁图层") : ui("锁定图层")}
                onClick={e => {
                  e.stopPropagation()
                  patch(l, { locked: !l.locked })
                }}
              >
                {l.locked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <GripVertical size={12} className="art-layer-grip" aria-hidden="true" />
            </div>
          )
        })}
      </div>

      {onPaperChange && (
        <footer className="art-paper-bar">
          {fault ? (
            <strong className="art-fault-note">{ui("读取失败，已保护原画页")}</strong>
          ) : (
            <>
              <span>{ui("画纸")}</span>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={(page.paper ?? '#ffffff') === '#ffffff'}
                onClick={() => onPaperChange('#ffffff')}
              >
                {ui("白纸")}
              </button>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={page.paper === 'transparent'}
                onClick={() => onPaperChange(page.paper === 'transparent' ? '#ffffff' : 'transparent')}
              >
                {ui("透明")}
              </button>
              <input
                type="color"
                aria-label={ui("画纸底色")}
                disabled={disabled}
                value={page.paper === 'transparent' ? '#ffffff' : (page.paper ?? '#ffffff')}
                onChange={e => onPaperChange(e.target.value)}
              />
            </>
          )}
        </footer>
      )}
    </section>
  )
}

export type InkChoice = { style?: Style; assets: Stack['assets'] }

export function BrushPanel({
  cfg,
  pen,
  tool,
  recentColors,
  whole,
  diameter,
  adjust,
  choice,
  select,
  selectTool,
  onCommitColor,
  onSetWhole,
  onSetDiameter,
  notify,
  used,
  disabled
}: {
  cfg: Prefs
  pen: Pen
  tool?: Pen | 'erase' | 'pan' | 'bucket'
  recentColors?: string[]
  whole?: boolean
  diameter?: number
  adjust: (p: Partial<Prefs>) => void
  choice: InkChoice
  select: (p: InkChoice) => void
  selectTool?: (t: Pen | 'erase' | 'bucket') => void
  onCommitColor?: (hexColor: string) => void
  onSetWhole?: (w: boolean) => void
  onSetDiameter?: (d: number) => void
  notify: (s: string) => void
  used: Stack['assets']
  disabled?: boolean
}) {
  useUiLocale()

  const tip = cfg[pen]
  const update = (p: Partial<Tip>) => adjust({ [pen]: { ...tip, ...p } })
  const preview = useRef<HTMLCanvasElement>(null)
  const [keys, list] = useState<string[]>([])
  const [notice, say] = useState('')
  const [enabled, enable] = useState(() => safeGetJson('artEnabled', false))
  const [pending, setPending] = useState(false)
  const [colorOpen, setColorOpen] = useState(true)
  const [brushOpen, setBrushOpen] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const { style, assets } = choice
  const activeTool = tool ?? pen
  const isErase = activeTool === 'erase'

  function choose(p: Partial<Style>, more: Stack['assets'] = {}) {
    const next: Style = { mode: 'grain', strength: 0.82, ...style, ...p }
    const cache = { ...assets, ...more }
    select({ style: next, assets: Object.fromEntries(Object.entries(cache).filter(([id]) => id === next.tip || id === next.texture)) })
  }

  async function reload(pick = false) {
    try {
      if (pick && !(await invoke<boolean>('artBrushChoose'))) return
      const names = await invoke<string[]>('artBrushList')
      list(names)
      say(names.length ? ui("发现 {} 项，选择后加载", names.length) : ui("请关联本地资源目录"))
      if (pick) {
        enable(true)
        safeSetJson('artEnabled', true)
      }
    } catch {
      say(ui("目录不可用，已用笔迹保留。请重新关联。"))
      list([])
    }
  }

  useEffect(() => { if (enabled) void reload() }, [enabled])

  async function useMask(slot: 'tip' | 'texture', key: string) {
    if (!key) { choose({ [slot]: undefined }); return }
    setPending(true)
    try {
      const mask = await invoke<Mask>('artBrushMask', { key })
      const id = uid()
      choose({ [slot]: id }, { [id]: mask })
      say(ui("已加载 · ") + key.split('/')[0])
    } catch {
      say(ui("此资源损坏、过大或已移走，保留当前选择"))
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    const c = preview.current
    if (!c) return
    const g = c.getContext('2d')
    if (!g) return
    g.clearRect(0, 0, 440, 84)
    paint(
      g,
      {
        color: tip.color,
        size: Math.max(tip.size, 10),
        opacity: tip.opacity / 100,
        tool: pen,
        style,
        points: Array.from({ length: 75 }, (_, i) => [
          0.05 + i * 0.012,
          0.52 + 0.24 * Math.sin(i / 12),
          0.2 + 0.8 * Math.sin((i / 75) * Math.PI)
        ]),
        id: 'demo',
        pageIndex: 0
      },
      assets,
      191
    )
  }, [tip, pen, style, assets, brushOpen, isErase])

  const missing = Object.values(used).some(m => !enabled || !keys.includes(m.key))
  const effectiveRecent = recentColors ?? cfg.recent ?? []

  return (
    <div className="art-brush-sections">
      {/* Section 1: Color */}
      <section className={`art-accordion ${colorOpen ? 'is-open' : ''}`} data-art-section="color">
        <button
          type="button"
          className="art-accordion-head"
          aria-expanded={colorOpen}
          onClick={() => setColorOpen(o => !o)}
        >
          <Palette size={14} />
          <strong>{ui("颜色")}</strong>
          <span className="art-head-swatch" style={{ backgroundColor: tip.color }} />
          <span className="art-head-code">{tip.color.toUpperCase()}</span>
          {colorOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        {colorOpen && (
          <div className="art-accordion-body">
            <InkColorPicker
              color={tip.color}
              recent={effectiveRecent}
              disabled={disabled}
              onChange={color => {
                if (isErase || activeTool === 'pan') selectTool?.(pen)
                update({ color })
              }}
              onCommit={color => {
                if (isErase || activeTool === 'pan') selectTool?.(pen)
                if (onCommitColor) onCommitColor(color)
                else update({ color })
              }}
            />
          </div>
        )}
      </section>

      {/* Section 2: Brush & Stroke */}
      <section className={`art-accordion ${brushOpen ? 'is-open' : ''}`} data-art-section="brush">
        <button
          type="button"
          className="art-accordion-head"
          aria-expanded={brushOpen}
          onClick={() => setBrushOpen(o => !o)}
        >
          <SlidersHorizontal size={14} />
          <strong>{ui("画笔与笔触")}</strong>
          <span className="art-head-code">
            {isErase ? (whole ? ui("整笔橡皮") : ui("橡皮 {}px", diameter ?? 48)) : `${tip.size}px · ${tip.opacity}%`}
          </span>
          {brushOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        {brushOpen && (
          <div className="art-accordion-body art-brush-body">
            {selectTool && (
              <div className="art-tool-pills" role="group" aria-label={ui("工具切换")}>
                {pens.map(([id, name, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={activeTool === id}
                    title={name}
                    onClick={() => selectTool(id)}
                  >
                    <Icon size={13} />
                    <span>{name}</span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={isErase}
                  title={ui("橡皮擦")}
                  onClick={() => selectTool('erase')}
                >
                  <Eraser size={13} />
                  <span>{ui("橡皮")}</span>
                </button>
                <button type="button" disabled={disabled} aria-pressed={activeTool==='bucket'} title={ui("油漆桶 (G)")} onClick={()=>selectTool('bucket')}>
                  <PaintBucket size={13}/><span>{ui("填色")}</span>
                </button>
              </div>
            )}

            {isErase ? (
              <div className="art-eraser-box">
                <div className="art-mode-seg" role="group" aria-label={ui("橡皮擦模式")}>
                  <button type="button" disabled={disabled} aria-pressed={!whole} onClick={() => onSetWhole?.(false)}>{ui("局部擦除")}</button>
                  <button type="button" disabled={disabled} aria-pressed={Boolean(whole)} onClick={() => onSetWhole?.(true)}>{ui("整笔删除")}</button>
                </div>
                <label className="art-slider-field">
                  <span>{ui("橡皮直径")}</span>
                  <input
                    aria-label={ui("橡皮直径")}
                    type="range"
                    min={1}
                    max={512}
                    disabled={disabled}
                    value={diameter ?? 48}
                    onChange={e => onSetDiameter?.(+e.target.value)}
                  />
                  <output>{diameter ?? 48}px</output>
                </label>
              </div>
            ) : (
              <>
                <div className="art-brush-preview-wrap">
                  <canvas ref={preview} width={440} height={84} />
                </div>

                <select
                  className="art-select"
                  aria-label={ui("笔刷方案")}
                  disabled={disabled}
                  value={style?.mode || 'standard'}
                  onChange={e => {
                    const mode = e.target.value
                    if (mode === 'standard') select({ assets: {} })
                    else {
                      choose({ mode: mode as Style['mode'] })
                      update({ size: mode === 'wash' ? 54 : mode === 'dry' ? 34 : 20 })
                    }
                  }}
                >
                  <option value="standard">{ui("试笔纸原笔触")}</option>
                  <option value="grain">{ui("颗粒铅笔")}</option>
                  <option value="dry">{ui("干刷 · 丝缕")}</option>
                  <option value="wash">{ui("水彩 · 湿边")}</option>
                </select>

                <label className="art-slider-field">
                  <span>{ui("大小")}</span>
                  <input
                    type="range"
                    min={1}
                    max={64}
                    disabled={disabled}
                    value={tip.size}
                    onChange={e => update({ size: +e.target.value })}
                  />
                  <output>{tip.size}px</output>
                </label>

                <label className="art-slider-field">
                  <span>{ui("不透明度")}</span>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    disabled={disabled}
                    value={tip.opacity}
                    onChange={e => update({ opacity: +e.target.value })}
                  />
                  <output>{tip.opacity}%</output>
                </label>

                <label className="art-slider-field">
                  <span>{ui("平滑")}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={disabled}
                    value={tip.smooth}
                    onChange={e => update({ smooth: +e.target.value })}
                  />
                  <output>{tip.smooth}%</output>
                </label>

                <div className="art-subfold">
                  <button
                    type="button"
                    className="art-subfold-trigger"
                    aria-expanded={advancedOpen}
                    onClick={() => setAdvancedOpen(v => !v)}
                  >
                    <span>{ui("压感、纹理与 SAI2 本地笔刷")}</span>
                    {advancedOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>

                  {advancedOpen && (
                    <div className="art-subfold-body">
                      <label className="art-slider-field">
                        <span>{ui("压力曲线")}</span>
                        <select
                          className="art-select-sm"
                          aria-label={ui("压力曲线")}
                          disabled={disabled}
                          value={cfg.curve}
                          onChange={e => adjust({ curve: e.target.value })}
                        >
                          <option value="soft">{ui("轻压")}</option>
                          <option value="normal">{ui("标准压感")}</option>
                          <option value="hard">{ui("重压")}</option>
                        </select>
                        <output />
                      </label>

                      <label className="art-slider-field">
                        <span>{ui("纹理强度")}</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          disabled={disabled}
                          value={Math.round((style?.strength ?? 0) * 100)}
                          onChange={e => choose({ strength: +e.target.value / 100 })}
                        />
                        <output>{Math.round((style?.strength ?? 0) * 100)}%</output>
                      </label>

                      <div className="art-sai-actions">
                        <button type="button" disabled={disabled} onClick={() => void reload(true)}>
                          <FolderOpen size={13} />
                          <span>{enabled ? ui("重选目录") : ui("关联 SAI2")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            safeSetJson('artEnabled', !enabled)
                            enable(!enabled)
                            if (enabled) select({ assets: {} })
                          }}
                        >
                          <span>{enabled ? ui("停用") : ui("启用")}</span>
                        </button>
                        {enabled ? (
                          <button type="button" disabled={disabled} onClick={() => void reload()} title={ui("刷新 SAI2 目录")}>
                            <RefreshCw size={13} />
                            <span>{ui("刷新")}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setInk({ [pen]: tip, curve: cfg.curve, pressure: cfg.pressure })
                              safeSetJson('artPresets', { ...safeGetJson('artPresets', {}), [pen]: choice })
                              notify(ui("已保存当前笔刷默认值"))
                            }}
                          >
                            <Save size={13} />
                            <span>{ui("存默认")}</span>
                          </button>
                        )}
                      </div>

                      {enabled && (
                        <>
                          {(['tip', 'texture'] as const).map(slot => (
                            <select
                              key={slot}
                              className="art-select"
                              aria-label={slot}
                              disabled={disabled || pending}
                              value={assets[style?.[slot] || '']?.key || ''}
                              onChange={e => void useMask(slot, e.target.value)}
                            >
                              <option value="">{slot === 'tip' ? ui("笔尖 · 内置") : ui("笔触纹理 · 内置")}</option>
                              {keys
                                .filter(k => (slot === 'tip' ? k.startsWith('brshape/') : k.startsWith('brushtex/') || k.startsWith('blotmap/')))
                                .map(k => (
                                  <option key={k} value={k}>{k}</option>
                                ))}
                            </select>
                          ))}
                          <div className="art-save-default-row">
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                setInk({ [pen]: tip, curve: cfg.curve, pressure: cfg.pressure })
                                safeSetJson('artPresets', { ...safeGetJson('artPresets', {}), [pen]: choice })
                                notify(ui("已保存当前笔刷默认值"))
                              }}
                            >
                              <Save size={13} />
                              <span>{ui("保存为默认笔刷")}</span>
                            </button>
                          </div>
                        </>
                      )}

                      {notice && <small className="art-subfold-note">{notice}</small>}
                      <small className="art-subfold-note">
                        {ui("纸纹")} {keys.filter(k => k.startsWith('papertex/')).length} {ui("项单独识别，不作笔尖。")}
                      </small>
                    </div>
                  )}
                </div>
                {missing && <small className="art-subfold-note">{ui("本页有未关联笔刷，使用已存笔迹快照。")}</small>}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

