import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {forwardRef,memo,useMemo,useEffect,useImperativeHandle,useLayoutEffect,useRef,useState,type PointerEvent as PE,type RefObject} from 'react'
import {createPortal} from 'react-dom'
import {Trash2,RotateCw,ZoomIn,ArrowUp,ArrowDownToLine} from 'lucide-react'
import {uid,type ArtPoint,type Book,type BookPageArtwork as Art,type BookPageStroke as Stroke,type BookPageSticker as Sticker,type Photo} from '../../utils/notebookBookshelfModel'
import {resizeCard,angle,change,clamp,intersects,point,position,reorder,ribbons,type History} from '../../utils/bookArt'
import type {useBookPagination} from './useBookPagination'
import type {BookMedia} from './bookMedia'
import '../../styles/book-journal.css'

import {InkIsland,type Tool} from './InkIsland'
import {useInk} from '../../utils/inkStore'
import {hex} from '../../utils/brushEngine'
import {computeSurfaceViewBoxHeight,createLiveInkSession} from '../../utils/inkSession'
type Page=ReturnType<typeof useBookPagination>
type Props={book:Book;save:(book:Book)=>void;page:Page;pane:RefObject<HTMLDivElement|null>;media:BookMedia;
  brush:boolean;edit:boolean;preview:(s:Sticker)=>void;off:()=>void}
export type JournalHandle={lift:(e:PE,id:string)=>void;add:(photos:Photo[],old?:string)=>void;target:(x:number,y:number)=>void}
const Ink=memo(function Ink({stroke:s,vbHeight}:{stroke:Stroke;vbHeight:number}){
  return <g data-stroke={s.id} data-tool={s.tool} fill={hex(s.color)?s.color:'var(--journal-'+s.color+')'}>
    {ribbons(s,vbHeight).map(({d,opacity},i)=><path key={i} d={d} opacity={opacity}/>)}
  </g>
})

function anchoredPage(art:Art,list:Page['pages']['current']){
  if(!art.anchor.id)return Math.min(art.pageIndex,list.length-1)
  const block=document.getElementById('book-'+art.anchor.id)
  if(!block)return Math.min(art.pageIndex,list.length-1)
  let target=block.querySelector<HTMLElement>(':scope > figure')??block
  for(const line of block.querySelectorAll<HTMLElement>('[data-line]')){
    if(Number(line.dataset.line)>art.anchor.offset)break
    target=line
  }
  let y=target.offsetTop
  if(target.tagName==='P'&&target.offsetHeight>32){
    const range=document.createRange(),walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT)
    let n=walker.nextNode(),off=art.anchor.offset-Number(target.dataset.line)
    while(n instanceof Text&&off>=n.length){off-=n.length;n=walker.nextNode()}
    if(n instanceof Text){
      range.setStart(n,Math.max(0,off));range.collapse(true)
      y+=Math.max(0,range.getBoundingClientRect().top-target.getBoundingClientRect().top)
    }
  }
  let i=0
  while(i+1<list.length&&list[i+1].top<=y)i++
  return i
}

export const BookJournal=forwardRef<JournalHandle,Props>(function BookJournal({book,save,page,pane,brush,edit,media,preview,off},ref){
  useUiLocale()

  const [lifted,lift]=useState<Sticker>()
  const undoCards=useRef<Pick<Book,'blocks'|'artwork'|'toc'>[]>([])
  const expected=useRef(book.blocks)
  useLayoutEffect(()=>{
    if(book.blocks!==expected.current)undoCards.current=[]
    expected.current=book.blocks
  },[book.blocks])
  const [selected,select]=useState('')
  const [active,activate]=useState(0)
  useLayoutEffect(()=>{if(book.mode!=='scroll')activate(page.active-1)},[page.active,book.mode,book.blocks])
  const [pressure,connected]=useState(false)
  const [tool,choose]=useState<Tool>('pen')
  const cfg=useInk()
  const [draft,draw]=useState<Stroke>()
  const [erased,erase]=useState<Set<string>>(new Set())
  const [drag,move]=useState<Sticker>()
  const [surfaceHeights,setSurfaceHeights]=useState<Record<number,number>>({})
  const histories=useRef(new Map<string,History>())
  const current=useRef<{move:(e:PointerEvent)=>void;end:(commit:boolean)=>void}|undefined>(undefined)
  const scroll=book.mode==='scroll'
  const el=pane.current,leaf=el?.parentElement
  const list=page.pages.current
  const first=page.number-1,last=page.end-1
  const dual=!scroll&&page.wide
  const index=scroll?clamp(active,0,Math.max(0,list.length-1)):clamp(active,first,last)
  const arts=book.artwork??[]
  const mapped=useMemo(()=>{
  const mapped=new Map<number,Art[]>()
  for(const a of arts){
    const n=anchoredPage(a,list)
    mapped.set(n,[...mapped.get(n)??[],a])
  }
  return mapped
  },[list,book.artwork,book.blocks,page.layout])
  const session=useRef(new Map<string,Art>())
  function at(n:number){
    const group=mapped.get(n)
    if(group?.length)return group[0]
    const anchor=list[n]?.anchor()??{id:'',offset:0}
    const key=anchor.id+'-'+anchor.offset+'-'+n
    if(!session.current.has(key))session.current.set(key,{pageId:uid(),pageIndex:n,anchor,stickers:[],strokes:[]})
    return session.current.get(key)!
  }
  function commit(changes:Art[],old?:string,inkOnly=false){
    if(!inkOnly){
      undoCards.current.push({blocks:book.blocks,artwork:book.artwork,toc:book.toc})
      if(undoCards.current.length>60)undoCards.current.shift()
    }
    const ids=new Set(changes.map(a=>a.pageId))
    const blocks=old?book.blocks.filter(b=>b.id!==old):book.blocks
    expected.current=blocks
    let toc=book.toc
    if(old&&toc){
      // Deleting a lifted picture also deletes its entry. A converted
      // sticker instead follows the destination sheet, even if its former
      // picture used to be the first block on that sheet.
      const anchor=changes[0]?.anchor
      const previousIndex=book.blocks.findIndex(b=>b.id===old)
      const neighbor=anchor?.id===old ? blocks[previousIndex]??blocks[previousIndex-1] : blocks[0]
      const target=anchor?.id&&anchor.id!==old?anchor:{id:neighbor?.id,offset:0}
      toc=anchor&&target.id ? toc.map(row=>row.id===old?{...row,...target}:row)
        : toc.filter(row=>row.id!==old)
    }
    save({...book,artwork:[...arts.filter(a=>!ids.has(a.pageId)),...changes],blocks,toc})
  }
  function owner(n:number,id:string){return mapped.get(n)?.find(a=>a.stickers.some(x=>x.id===id))??at(n)}
  // Multiple anchors can share a visible sheet after reflow. Preserve each
  // stroke's original owner across erase, clear and undo.
  const owners=useRef(new WeakMap<Stroke,string>())
  function groupAt(n:number){return mapped.get(n)??[at(n)]}
  function history(n:number){
    const key=groupAt(n).map(a=>a.pageId).sort().join(':')
    if(!histories.current.has(key))histories.current.set(key,{past:[],future:[]})
    return histories.current.get(key)!
  }
  function revise(n:number,action:'undo'|'redo'|Stroke[]){
    const group=groupAt(n)
    for(const a of group)for(const s of a.strokes)owners.current.set(s,a.pageId)
    const before=group.flatMap(a=>a.strokes),next=change(history(n),before,action)
    if(before!==next)commit(group.map(a=>({...a,strokes:next.filter(s=>(owners.current.get(s)??group[0].pageId)===a.pageId)})),undefined,true)
  }
  function hit(x:number,y:number){
    if(!el||!leaf)return first
    const rect=leaf.getBoundingClientRect()
    if(!scroll)return dual&&x>rect.left+rect.width/2?last:first
    const top=y-rect.top+el.scrollTop
    let i=0
    while(i+1<list.length&&list[i+1].top<=top)i++
    return i
  }
  const target=useRef<number|null>(null)
  useImperativeHandle(ref,()=>({
    lift(e,id){
      const b=book.blocks.find(block=>block.id===id)
      if(!leaf||!edit||brush||b?.kind!=='image'||'diagram' in b.source||e.button!==0)return
      const n=hit(e.clientX,e.clientY)
      const rect=leaf.querySelector<HTMLElement>('.journal-layer[data-art-page="'+n+'"]')?.getBoundingClientRect()
      const img=e.currentTarget.querySelector('img')
      if(!rect||!img||!rect.width)return
      const box=img.getBoundingClientRect()
      const width=Math.min(img.clientWidth,img.clientHeight*(img.naturalWidth||1)/(img.naturalHeight||1))
      const card:Sticker={id,pageIndex:n,source:b.source,rotation:angle(b.rotation??0),caption:b.caption,frameStyle:'none',
        zIndex:Math.max(-1,...at(n).stickers.map(x=>x.zIndex))+1,
        x:(box.left+box.width/2-rect.left)/rect.width,y:(box.top+box.height/2-rect.top)/rect.height,
        width:clamp(width/rect.width,.1,.94)}
      lift(card)
      manipulate(e,card,n,'drag',rect)
    },
    target(x,y){target.current=hit(x,y)},
    add(photos,old){
      if(!photos.length)return
      const n=target.current??(scroll&&leaf?hit(0,leaf.getBoundingClientRect().top+leaf.clientHeight/2):index)
      target.current=null
      const a=at(n),stickers=[...a.stickers]
      const original=book.blocks.find(b=>b.id===old)
      for(const source of photos){
        const shift=stickers.length%6
        const top=list[n]?.top??0
        const height=(list[n+1]?.top??top+(el?.clientHeight??1))-top
        const center=scroll&&el?clamp((el.scrollTop+el.clientHeight/2-top)/height,.15,.85):.5
        const item:Sticker={id:uid(),pageIndex:n,source,x:.43+shift*.046,y:clamp(center-.08+shift*.048,.1,.9),width:.43,
          rotation:original?.kind==='image'?angle(original.rotation??0):0,frameStyle:'none',
          caption:original?.kind==='image'?original.caption:'',zIndex:Math.max(-1,...stickers.map(s=>s.zIndex))+1}
        stickers.push(item)
        select(item.id)
      }
      activate(n)
      commit([{...a,stickers}],old)
    }
  }))
  useEffect(()=>{select('')},[first,edit,brush,book.mode])
  const proxy=lifted?.id===selected?lifted:undefined
  useLayoutEffect(()=>{
    if(!proxy)return
    const block=document.getElementById('book-'+proxy.id)
    if(block)block.style.visibility='hidden'
    return ()=>{if(block)block.style.visibility=''}
  },[proxy])
  useEffect(()=>{if(!selected)lift(undefined)},[selected])
  function removeCard(id:string){
    const a=arts.find(a=>a.stickers.some(x=>x.id===id))
    if(a)commit([{...a,stickers:a.stickers.filter(x=>x.id!==id)}])
    else if(proxy?.id===id)commit([],id)
    select('')
  }
  useLayoutEffect(()=>{
    if(!leaf||!el)return
    function clear(e:PointerEvent){
      if(!(e.target as Element).closest('.journal-sticker,.sticker-tools,.ink-bar,.bk-preview')){
        select('')
        if(leaf!.contains(e.target as Node))activate(hit(e.clientX,e.clientY))
      }
    }
    const freeze=(e:WheelEvent)=>{if((e.target as Element).closest('.ir-pop'))return;if(brush||current.current){e.preventDefault();e.stopImmediatePropagation()}}
    const reset=(e:Event)=>{if(!(e.target as Element).closest('.sticker-tools'))undoCards.current=[]}
    el.addEventListener('input',reset,true)
    document.addEventListener('pointerdown',clear,true)
    leaf.addEventListener('wheel',freeze,{capture:true,passive:false})
    return ()=>{el.removeEventListener('input',reset,true);document.removeEventListener('pointerdown',clear,true);leaf.removeEventListener('wheel',freeze,true)}
  })
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(current.current){if(e.key==='Escape')current.current.end(false);e.preventDefault();e.stopImmediatePropagation();return}
      if(!brush){
        if(!edit||!(e.target===document.body||leaf?.closest('.bk-page')?.contains(e.target as Node))||(e.target as Element)?.closest?.('input,textarea,[contenteditable=true]')||document.querySelector('.bk-preview'))return
        if(e.key==='Delete'&&selected)removeCard(selected)
        else if(e.key==='Escape'&&selected)select('')
        else if(e.ctrlKey&&e.key.toLowerCase()==='z'&&undoCards.current.length){
          const previous=undoCards.current.pop()!
          const currentArt=book.artwork??[]
          const restored=(previous.artwork??[]).map(a=>({...a,strokes:currentArt.find(b=>b.pageId===a.pageId)?.strokes??[]}))
          for(const a of currentArt)if(a.strokes.length&&!restored.some(b=>b.pageId===a.pageId))restored.push({...a,stickers:[]})
          expected.current=previous.blocks
          save({...book,blocks:previous.blocks,toc:previous.blocks===book.blocks?book.toc:previous.toc,artwork:restored})
          select('')
        }else return
        e.preventDefault();e.stopImmediatePropagation();return
      }
      if(e.key==='Escape'){
        if(leaf?.querySelector('.ir-pop'))return
        off()
      }else if((e.target as Element)?.closest?.('.ink-bar input'))return
      else if(e.ctrlKey&&['z','y'].includes(e.key.toLowerCase()))revise(index,e.key.toLowerCase()==='z'?'undo':'redo')
      else if(!['PageUp','PageDown','ArrowLeft','ArrowRight','ArrowUp','ArrowDown',' ','Home','End'].includes(e.key))return
      e.preventDefault();e.stopImmediatePropagation()
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  })
  useEffect(()=>()=>{current.current?.end(false)},[brush,edit,first])
  useLayoutEffect(()=>{
    if(!leaf)return
    const syncHeights=()=>{
      const next:Record<number,number>={}
      let changed=false
      leaf.querySelectorAll<SVGSVGElement>('.journal-layer[data-art-page] > .ink-surface').forEach(svg=>{
        const host=svg.parentElement
        const idx=Number(host?.dataset.artPage)
        if(!Number.isFinite(idx))return
        const r=svg.getBoundingClientRect()
        if(r.width>1&&r.height>1)next[idx]=computeSurfaceViewBoxHeight(r.width,r.height)
      })
      setSurfaceHeights(prev=>{
        const keys=Object.keys(next)
        if(!keys.length)return prev
        for(const k of keys){
          if(Math.abs((prev[Number(k)]??0)-next[Number(k)])>0.5){changed=true;break}
        }
        return changed?{...prev,...next}:prev
      })
    }
    syncHeights()
    const ro=typeof ResizeObserver==='function'?new ResizeObserver(syncHeights):null
    ro?.observe(leaf)
    return ()=>ro?.disconnect()
  },[leaf,dual,scroll,first,last,page.layout])
  // Capture on a stable paper element. The sticker itself can cross the spine.
  function start(e:PE,update:(m:PointerEvent)=>void,finish:(ok:boolean)=>void){
    e.preventDefault();e.stopPropagation()
    if(!leaf||current.current)return
    const id=e.pointerId
    leaf.dataset.artBusy='1'
    const capture=(e.target as Element).closest('.turn,.journal-sticker')??leaf
    if(!capture.hasPointerCapture(id))try{capture.setPointerCapture(id)}catch{/* synthetic pointer */}
    const move=(m:PointerEvent)=>{if(m.pointerId===id)update(m)}
    const done=(m:PointerEvent)=>{if(m.pointerId===id)end(m.type==='pointerup'||m.type==='lostpointercapture')}
    const end=(ok:boolean)=>{
      document.removeEventListener('pointermove',move,true)
      document.removeEventListener('pointerup',done,true)
      document.removeEventListener('pointercancel',done,true)
      leaf.removeEventListener('lostpointercapture',done)
      delete leaf.dataset.artBusy
      current.current=undefined
      finish(ok)
    }
    current.current={move,end}
    document.addEventListener('pointermove',move,true)
    document.addEventListener('pointerup',done,true)
    document.addEventListener('pointercancel',done,true)
    leaf.addEventListener('lostpointercapture',done)
  }
  function ink(e:PE,n:number){
    if(current.current||!brush||e.pointerType!=='pen'&&e.button!==0)return
    const strokes=groupAt(n).flatMap(a=>a.strokes),rect=e.currentTarget.getBoundingClientRect()
    const measuredVb=computeSurfaceViewBoxHeight(rect.width,rect.height)
    setSurfaceHeights(prev=>Math.abs((prev[n]??0)-measuredVb)>0.5?{...prev,[n]:measuredVb}:prev)
    const remove=tool==='erase'||(e.pointerType==='pen'&&!!(e.buttons&32))
    const kind=tool==='erase'?'pen':tool
    const liveSession=remove?null:createLiveInkSession(cfg,kind,n,rect.width,rect.height)
    const hidden=new Set<string>()
    let previous:ArtPoint|undefined,real=false
    function sample(m:PointerEvent){
      if(remove){
        const coalesced=m.getCoalescedEvents?.()??[]
        for(const event of coalesced.length?coalesced:[m]){
          const pen=event.pointerType==='pen'
          const p=point((event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height,pen?event.pressure:.54)
          const from=previous??p
          const steps=Math.max(1,Math.ceil(Math.hypot((p[0]-from[0])*rect.width,(p[1]-from[1])*rect.height)/5))
          for(let j=1;j<=steps;j++){
            const test=point(from[0]+(p[0]-from[0])*j/steps,from[1]+(p[1]-from[1])*j/steps,p[2])
            for(const s of strokes)if(!hidden.has(s.id)&&intersects(s,test,rect.width,rect.height))hidden.add(s.id)
          }
          previous=p
        }
        erase(new Set(hidden))
        return
      }
      const res=liveSession!.pushEvent(m,rect)
      if(res.isPen&&!real&&previous&&res.lastPoint&&Math.abs(previous[2]-res.lastPoint[2])>.001){connected(true);real=true}
      previous=res.lastPoint??previous
      // Synchronous live stroke update matching TryPaper: zero 1-frame rAF lag & zero mid-stroke simplify jump
      draw({...liveSession!.stroke,points:[...res.points]})
    }
    activate(n)
    start(e,sample,ok=>{
      draw(undefined);erase(new Set())
      if(!ok)return
      if(remove){if(hidden.size)revise(n,strokes.filter(s=>!hidden.has(s.id)))}
      else revise(n,[...strokes,liveSession!.finish()])
    })
    sample(e.nativeEvent)
  }
  function manipulate(e:PE,s:Sticker,n:number,action:string,original?:DOMRect){
    if(!edit||brush||current.current||e.button!==0)return
    window.getSelection()?.removeAllRanges()
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    select(s.id);activate(n)
    const a=owner(n,s.id)
    const rect=original??e.currentTarget.closest('.journal-layer')!.getBoundingClientRect()
    const cx=rect.left+s.x*rect.width,cy=rect.top+s.y*rect.height
    const theta=(x:number,y:number)=>Math.atan2(y-cy,x-cx)*180/Math.PI
    const card=e.currentTarget.closest<HTMLElement>('.journal-sticker')
    const w=card?.offsetWidth??0,h=card?.offsetHeight??0
    const converting=!!original||proxy?.id===s.id
    let next={...s,pageIndex:n}
    let frame=0
    start(e,m=>{
      if(!frame&&next.x===s.x&&next.y===s.y&&next.width===s.width&&next.rotation===s.rotation&&Math.hypot(m.clientX-e.clientX,m.clientY-e.clientY)<2)return
      if(action==='rotate')next={...next,rotation:angle(s.rotation+theta(m.clientX,m.clientY)-theta(e.clientX,e.clientY),m.shiftKey)}
      if(action!=='rotate'&&action!=='drag')next=resizeCard(s,action,w,h,rect.width,rect.height,m.clientX-e.clientX,m.clientY-e.clientY)
      if(action==='drag'){
        const x=cx+m.clientX-e.clientX,y=cy+m.clientY-e.clientY
        const pageIndex=scroll?n:hit(x,y)
        next=position({...s,pageIndex},(x-rect.left)/rect.width-(pageIndex-n),(y-rect.top)/rect.height)
      }
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;move(next)})
    },ok=>{
      cancelAnimationFrame(frame);move(undefined)
      if(!ok||next.x===s.x&&next.y===s.y&&next.rotation===s.rotation&&next.width===s.width&&next.pageIndex===n)return
      const dest=next.pageIndex
      if(converting){
        const b=at(dest)
        lift(undefined);activate(dest)
        commit([{...b,stickers:[...b.stickers,next]}],s.id)
      }else if(dest===n)commit([{...a,stickers:a.stickers.map(x=>x.id===s.id?next:x)}])
      else{
        const b=at(dest)
        activate(dest)
        commit([{...a,stickers:a.stickers.filter(x=>x.id!==s.id)},
          {...b,stickers:[...b.stickers,{...next,zIndex:Math.max(-1,...b.stickers.map(x=>x.zIndex))+1}]}])
      }
    })
  }
  function sticker(s:Sticker,n:number){
    const chosen=selected===s.id&&edit&&!brush
    const a=owner(n,s.id)
    const converting=proxy?.id===s.id
    const convert=(items:Sticker[])=>{lift(undefined);commit([{...a,stickers:items}],s.id)}
    const patch=(changes:Partial<Sticker>)=>converting?convert([...a.stickers,{...s,...changes}]):commit([{...a,stickers:a.stickers.map(x=>x.id===s.id?{...x,...changes}:x)}])
    const order=(up:boolean)=>converting?convert(reorder([...a.stickers,s],s.id,up)):commit([{...a,stickers:reorder(a.stickers,s.id,up)}])
    const grips=chosen&&!drag
    return <div key={s.id} className="journal-item" style={{left:s.x*100+'%',top:s.y*100+'%',zIndex:drag?.id===s.id?9999:chosen?9998:s.zIndex+1,width:s.width*100+'%'}}>
      <div className={'journal-sticker'+(chosen?' selected':'')+(drag?.id===s.id?' raised':'')}
        style={{transform:'translate(-50%,-50%) rotate('+s.rotation+'deg)'}} data-frame={s.frameStyle}
        data-sticker={s.id} data-angle={s.rotation} onPointerDown={e=>manipulate(e,s,n,'drag')}
        onDoubleClick={()=>preview(s)}>
        <img src={media.url(s.source)} draggable={false} alt={s.caption||ui("书页贴图")}/>
        {s.caption&&<span>{s.caption}</span>}
        {chosen&&<>
          {['nw','ne','sw','se','n','e','s','w'].map(side=><button key={side} className={'sticker-grip '+side+(side.length===1?' edge':' corner')} aria-label={ui("等比缩放")}
            style={{cursor:['ew','nwse','ns','nesw'][(Math.round(s.rotation/45)+8+['e','se','s','sw','w','nw','n','ne'].indexOf(side))%4]+'-resize'}}
            onPointerDown={e=>manipulate(e,s,n,side)} onDoubleClick={e=>e.stopPropagation()}/>)}
          {['nw','ne','sw','se'].map(side=><span key={side} className={'card-orbit orbit-'+side} title={ui("拖动旋转")} onPointerDown={e=>manipulate(e,s,n,'rotate')}/>)}
          <button className={'sticker-grip turn'+(s.y<.3?' below':'')} title={ui("旋转 · Shift 每 15° 对齐 · 双击归正")} aria-label={ui("旋转贴图")}
            onPointerDown={e=>manipulate(e,s,n,'rotate')} onDoubleClick={e=>{e.stopPropagation();patch({rotation:0})}}><RotateCw size={14}/></button>
          {drag?.id===s.id&&<b className="ink-badge">{s.rotation}°</b>}
        </>}
      </div>
      {grips&&<div className="sticker-tools" style={{left:'0px',transform:'translateX(-50%) translateX('+((clamp(s.x,.35,.65)-s.x)*100)+'cqw)',top:s.y<.6?'calc('+(1-s.y)*100+'cqh - 104px)':'calc(10px - '+s.y*100+'cqh)'}}>
        {(['none','polaroid','tape'] as const).map((style,i)=><button key={style} aria-pressed={style===s.frameStyle} onClick={()=>patch({frameStyle:style})}>{[ui("无框"),ui("拍立得"),ui("胶带")][i]}</button>)}
        <button title={ui("上移一层")} onClick={()=>order(true)}><ArrowUp size={14}/></button>
        <button title={ui("置底")} onClick={()=>order(false)}><ArrowDownToLine size={14}/></button>
        <button title={ui("大图预览")} onClick={()=>preview(s)}><ZoomIn size={14}/></button>
        <button title={ui("删除贴图")} onClick={()=>removeCard(s.id)}><Trash2 size={14}/></button>
        <input aria-label={ui("贴图图注")} placeholder={ui("图注")} value={s.caption??''} onChange={e=>patch({caption:e.target.value})}/>
      </div>}
    </div>
  }
  if(!el||!leaf||!list.length)return null
  const layers=[]
  for(let n=scroll?0:Math.max(0,first-2);n<=(scroll?list.length-1:Math.min(last+2,list.length-1));n++){
    const visible=scroll||n>=first&&n<=last,group=mapped.get(n)??[]
    const right=dual&&(n===0||n!==first)
    const stickers=group.flatMap(a=>a.stickers).filter(s=>s.id!==drag?.id)
    if(proxy?.pageIndex===n&&proxy.id!==drag?.id)stickers.push(proxy)
    if(drag?.pageIndex===n)stickers.push(drag)
    if(!visible&&!group.length||scroll&&!brush&&!edit&&!stickers.length&&!group.length)continue
    const top=scroll?list[n].top:0
    const vbHeight=surfaceHeights[n]??1300
    layers.push(<div key={n} data-art-page={n} data-side={right?'right':'left'}
      className={'journal-layer'+(brush?' drawing':edit?' arranging':'')}
      style={{display:visible?'block':'none',left:right?'50%':'0',width:dual?'50%':'100%',top,
        height:scroll?((list[n+1]?.top??(top+el.clientHeight))-top):'100%'}}>
      {stickers.map(s=>sticker(s,n))}
      <svg className="ink-surface" viewBox={'0 0 1000 '+vbHeight} preserveAspectRatio="none"
        onContextMenu={e=>e.preventDefault()} onPointerDown={e=>ink(e,n)}>
        {group.flatMap(a=>a.strokes).map(s=>erased.has(s.id)?null:<Ink key={s.id} stroke={s} vbHeight={vbHeight}/>)}
        {draft?.pageIndex===n&&<Ink stroke={draft} vbHeight={vbHeight}/>}
      </svg>
    </div>)
  }
  const h=history(index)
  return <>{scroll?createPortal(layers,el):layers}
    {brush&&<InkIsland tool={tool} choose={choose} pressure={pressure} page={index+1}
      undo={!!h.past.length} redo={!!h.future.length} revise={action=>revise(index,action)}/>}
  </>
})
