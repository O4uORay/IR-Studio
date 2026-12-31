import {useEffect, useRef, useState} from 'react'
import {ArrowLeftRight, ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleCheck, FileScan, Folder, Minus, Plus, RotateCcw, ShieldCheck, Sparkles} from 'lucide-react'
import {tr, useInterfaceLanguage} from '../utils/uiLanguage'
import {formatBytes} from '../utils/formatBytes'
import {assign, canShow, folder, memberLimit, pageCount, pixels, type Group, type Options, type Pair, type Photo, type Side} from './reviewModel'
import {usePage, type DedupeState} from './useDedupe'
import {useComparison} from './useComparison'

export function Pages({page,count,go}:{page:number;count:number;go:(page:number)=>void}){
  return count>1?<div className="dd-pages">
    <button type="button" disabled={!page} aria-label={tr('上一页')} onClick={()=>go(page-1)}><ChevronLeft size={15}/></button>
    <span>{page+1} / {count}</span>
    <button type="button" disabled={page+1>=count} aria-label={tr('下一页')} onClick={()=>go(page+1)}><ChevronRight size={15}/></button>
  </div>:null
}

export function GroupRail({state,options}:{state:DedupeState;options:Options}){
  const {kind,summary,page,pages,groups,group}=state
  const rail=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(rail.current)rail.current.scrollTop=0},[page,kind])
  return <aside className="dd-rail">
    <div className="dd-rail-title"><strong>{tr('匹配分组')}</strong><span>{tr('{} 组',summary?.[kind]??0)}</span></div>
    <div ref={rail} className="dd-groups">
      {groups?.map((item,i)=>canShow(item.keep,options.assets,options.excluded)&&
        <button key={item.id} type="button" className="dd-group" data-dd-group={item.id} aria-current={group?.id===item.id}
          onClick={()=>state.selectGroup(i)} title={item.keep.path}>
          <img src={item.keep.thumb} alt="" loading="lazy" decoding="async"/>
          <span><b>{item.keep.name}</b>
            <small>{tr('{} 张图片',item.count)}<i/> {kind==='exact'?formatBytes(item.bytes):'≥ '+item.score+'%'}</small></span>
        </button>)}
    </div>
    <Pages page={page} count={pages} go={state.go}/>
  </aside>
}

type CompareProps={state:DedupeState;group:Group;options:Options}

function Face({p,group,state,options,side,hd,choose}:{p:Photo;side:Side;hd:boolean;choose:()=>void}&CompareProps){
  const [loaded,setLoaded]=useState(false)
  const [failed,setFailed]=useState(false)
  const keep=p.id===group.keep.id
  const checked=state.picked.has(p.id)
  const asset=canShow(p,options.assets,options.excluded)
  if(!asset)return null
  const hi=pixels(p)>0&&pixels(p)===group.maxPixels
  const ai=p.ai==='ComfyUI'||p.ai==='AI'
  const resolution=pixels(p)>0?p.width+' × '+p.height:tr('尺寸待确认')
  const kind=p.name.split('.').pop()?.toUpperCase()
  return <figure className="dd-face" data-dd-asset={p.id} data-marked={checked}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();if(!state.busy)options.menu(e.clientX,e.clientY,asset)}}
    onKeyDown={e=>{
      if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
        e.preventDefault()
        const rect=e.currentTarget.getBoundingClientRect()
        options.menu(rect.x+18,rect.y+14,asset)
      }
    }}>
    <div className="dd-frame" data-dd-frame={side} tabIndex={0} role="button"
      aria-label={tr('查看原图')+' · '+p.name}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();options.preview(asset)}}}
      onClick={choose} onDoubleClick={()=>options.preview(asset)}>
      <div className="dd-zoom-layer">
        <img alt={p.name} src={p.thumb} draggable={false} decoding="async"/>
        {hd&&<img className="dd-original-image" alt="" src={p.preview} draggable={false} decoding="async"
          data-ready={loaded&&!failed} onLoad={()=>setLoaded(true)} onError={()=>setFailed(true)}/>}
      </div>
      <span className="dd-corner">{side===0?'A':'B'}</span>
      {keep&&<span className="dd-recommend"><ShieldCheck size={14}/>{state.readOnly?tr('参考图片'):tr('建议保留')}</span>}
      {hd&&failed&&<span className="dd-img-error">{tr('原图暂不可用，当前显示预览图')}</span>}
    </div>
    <figcaption>
      <div className="dd-file">
        <strong title={p.name}>{p.name}</strong>
        <button type="button" title={tr('打开查看器')} aria-label={tr('打开查看器')} onClick={()=>options.preview(asset)}><ArrowUpRight size={16}/></button>
      </div>
      <div className="dd-spec">
        <span className={hi?'dd-largest':''} title={hi?tr('本组最高分辨率'):resolution}>{resolution}</span>
        <span>{formatBytes(p.bytes)}</span>
        <span>{kind}</span>
      </div>
      <div className="dd-path" title={p.path}><Folder size={13}/><span dir="rtl"><bdi>{folder(p)}</bdi></span></div>
      <div className="dd-decision">
        <span className="dd-ai" data-ai={ai}>{ai&&<Sparkles size={12}/>}
          {p.ai==='ComfyUI'?'ComfyUI':p.ai==='AI'?tr('AI 生成参数'):p.ai==='未发现'?tr('未发现 AI 参数'):tr('AI 参数待确认')}</span>
        {!state.readOnly&&<button type="button" data-dd-mark={p.id} disabled={state.busy} role="checkbox"
          aria-checked={checked} onClick={()=>state.check(p)}>
          {checked?<CircleCheck size={16}/>:<span className="dd-ring"/>}{tr('选为副本')}
        </button>}
      </div>
    </figcaption>
  </figure>
}

export function Compare({group,state,options}:CompareProps){
  useInterfaceLanguage()
  const [page,go]=useState(0)
  const [side,choose]=useState<Side>(1)
  const [pair,change]=useState<Pair>()
  const [originals,loadOriginals]=useState(false)
  const data=usePage<Photo[]>('dedupeMembers',{revision:state.summary!.revision,groupId:group.id,
    offset:page*memberLimit,limit:memberLimit})
  const rows=data?.value
  const shown=pair??(rows&&rows.length>1?[rows[0],rows[1]] as const:undefined)
  const zoom=useComparison(shown?.[0].id,shown?.[1].id)
  // Keep both comparison frames if only the candidate strip is paged.
  const switchPage=(n:number)=>{change(shown);go(n)}
  const hd=originals||zoom.scale>1
  const missing=[...(rows??[]),...(shown??[])].filter(p=>!canShow(p,options.assets,options.excluded)).map(p=>p.id)
  const stale=Array.from(new Set(missing)).join(',')
  useEffect(()=>{if(stale)state.prune(stale.split(',').map(Number))},[stale,state.busy])
  if(data?.error)return <div role="alert" className="dd-empty">{data.error}</div>
  if(!shown||stale)return <div className="dd-empty" aria-busy="true">{tr('正在加载对比图…')}</div>
  const pages=pageCount(group.count,memberLimit)
  const pick=(p:Photo)=>{
    change(assign(shown,side,p))
    choose(side===1?0:1)
  }
  return <main className="dd-stage">
    <div className="dd-stripbar">
      <div className="dd-tagline" title={group.kind==='exact'?tr('原文件内容哈希相同'):tr('视觉匹配分数不代表文件内容一致')}>
        <FileScan size={15}/>{group.kind==='exact'?tr('内容哈希一致'):tr('组内最低相似度 {}%',group.score)}
      </div>
      <div className="dd-scale">
        <button type="button" aria-label={tr('缩小')} disabled={zoom.scale<=1} onClick={()=>zoom.set(zoom.scale/1.5)}><Minus size={15}/></button>
        <button type="button" data-dd-reset title={tr('重置缩放')} onClick={()=>zoom.set(1)}>{Math.round(zoom.scale*100)}%</button>
        <button type="button" data-dd-plus disabled={zoom.scale>=6} aria-label={tr('放大')} onClick={()=>zoom.set(zoom.scale*1.5)}><Plus size={15}/></button>
      </div>
      <button type="button" data-dd-original aria-pressed={hd} title={tr('同步查看两张原图')}
        onClick={()=>{if(hd)zoom.set(1);loadOriginals(!hd)}}>{tr('原图')}</button>
      <button type="button" title={tr('交换左右图片')} aria-label={tr('交换左右图片')} onClick={()=>change([shown[1],shown[0]])}><ArrowLeftRight size={15}/></button>
      {!state.readOnly&&<button type="button" data-dd-ignore title={tr('标记为非重复，以后忽略此组')}
        disabled={state.busy} onClick={state.ignore}>{tr('忽略本组')}</button>}
    </div>
    <div className="dd-panes" ref={zoom.panes} data-zoom={zoom.scale>1}>
      {([0,1] as const).map(i=><Face key={i+':'+shown[i].id} side={i} p={shown[i]} hd={hd} group={group}
        state={state} options={options} choose={()=>choose(i)}/>)}
    </div>
    {group.count>2&&<div className="dd-candidates">
      <div className="dd-side-picker" aria-label={tr('选择替换哪一侧')} role="group">
        {([0,1] as const).map(i=><button key={i} type="button" data-dd-choose={i} aria-pressed={side===i}
          onClick={()=>choose(i)}>{i===0?tr('换左图'):tr('换右图')}</button>)}
      </div>
      <div className="dd-film" key={page}>
        {rows?.map(item=>{
          const which=shown.findIndex(p=>p.id===item.id)
          return <button type="button" data-dd-member={item.id} key={item.id} title={item.path} aria-label={item.name}
            aria-pressed={which!==-1} onClick={()=>pick(item)}>
            <img src={item.thumb} alt="" loading="lazy" decoding="async"/>
            {which!==-1&&<span>{which===0?'A':'B'}</span>}
            {state.picked.has(item.id)&&<Check size={13}/>}
          </button>
        })}
      </div>
      <Pages page={page} count={pages} go={switchPage}/>
    </div>}
  </main>
}
