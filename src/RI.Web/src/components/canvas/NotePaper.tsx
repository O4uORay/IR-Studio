import { useMemo, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ImagePlus, RotateCcw, RotateCw, MoreHorizontal, Lock, Unlock, Type, Undo2, Redo2, GripHorizontal, Trash2, BringToFront, SendToBack } from 'lucide-react'
import { PaperMenu, buttonAnchor, type MenuAnchor } from './PaperMenu'
import { notebookStore } from '../../utils/notebookStore'
import type { NotebookNote, NotePiece } from '../../utils/notebookModel'
import { tr as ui } from '../../utils/uiLanguage'
import { toHdMediaUrl } from '../../utils/colorAndMedia'
import { importPhoto } from './bookMedia'
import '../../styles/note-paper.css'

export function noteText(note:NotebookNote) {
  if(!note.pieces?.length)return note.content
  return [note.content,...(note.pieces??[]).map(p=>p.kind==='text'?p.text:'')].join('\n')
}

import { transform, rotated, clamp, type Point, type Gesture } from '../../utils/paperGeometry'
import {getNotebookImageRefKey,type NotebookImageRef} from '../../utils/notebookModel'
type Piece=NotePiece & {link?:NotebookImageRef}
type Props={
  openPicker:()=>void
  insertRefs:{current:((refs:NotebookImageRef[])=>void)|null}
  lightbox:(name:string,url:string)=>void
  assetUrl:(ref:NotebookImageRef)=>string|undefined
  measure:(ta:HTMLTextAreaElement,start:number,end:number)=>{top:number;height:number;left:number;right:number}
  note:NotebookNote; children:ReactNode; edit:boolean; saved:()=>void; toast:(msg:string)=>void}
function pictureUrl(p:Piece,assetUrl:Props['assetUrl']){
  if(p.kind!=='image')return
  if(p.link)return assetUrl(p.link)
  if(p.source.key.startsWith('ref:'))return
  return 'https://ir-media.local/book-image/'+p.source.key
}

export function NotePaper({openPicker,insertRefs,assetUrl,lightbox,measure,note,edit,children,saved,toast}:Props) {
  const viewport=useRef<HTMLDivElement>(null)
  const sheet=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [menu,setMenu]=useState<'insert'|'actions'|null>(null)
  const [anchor,placeMenu]=useState<MenuAnchor>({x:0,top:0,bottom:0})
  const [rotating,rotate]=useState(false)
  const timer=useRef<number|undefined>(undefined)
  const replacing=useRef('')
  const pieces=useMemo<Piece[]>(()=> (note.pieces??[]).map(p=>
    p.kind==='image'&&p.source.key.startsWith('ref:')?{...p,link:note.images[Number(p.source.key.slice(4))]}:p
  ),[note.pieces,note.images])
  const [selected,select]=useState('')
  const [draft,preview]=useState<NotePiece>()
  const [busy,loading]=useState(false)
  const [over,highlight]=useState(false)
  const gesture=useRef<Gesture|null>(null)
  const past=useRef<Piece[][]>([]),future=useRef<Piece[][]>([])
  const latest=useRef(pieces)
  const boardAction=useRef(false)
  const pendingFocus=useRef('')
  // Text-only notes keep native textarea scrolling. On the first insertion or
  // last removal, carry its document offset across to the other scroll owner.
  const pendingOffset=useRef<number|undefined>(undefined)
  function scrollOwner() {
    return (!latest.current.length && sheet.current?.querySelector<HTMLTextAreaElement>('.cs-nb-content-input')) || viewport.current!
  }
  useLayoutEffect(()=>{latest.current=pieces},[pieces])
  useLayoutEffect(()=>{
    if(pendingOffset.current!==undefined) {
      scrollOwner().scrollTop=pendingOffset.current
      pendingOffset.current=undefined
    }
    if(!pendingFocus.current)return
    const el=sheet.current?.querySelector<HTMLElement>('[data-piece="'+pendingFocus.current+'"]')
    pendingFocus.current=''
    el?.scrollIntoView({block:'nearest',inline:'nearest'})
    ;(el?.querySelector('textarea')??el)?.focus({preventScroll:true})
  },[pieces])
  function cancel(){
    clearTimeout(timer.current)
    gesture.current=null
    rotate(false)
    preview(undefined)
  }
  useLayoutEffect(()=>{
    cancel();select('');setMenu(null)
    return ()=>clearTimeout(timer.current)
  },[edit])
  useLayoutEffect(()=>{
    if(!menu)return
    const close=(e:Event)=>{if(!(e.target as Element)?.closest('.nb-tools-popup,.nb-floating,.nb-paper-tools'))setMenu(null)}
    document.addEventListener('pointerdown',close,true)
    return ()=>document.removeEventListener('pointerdown',close,true)
  },[menu])

  function write(next:Piece[]) {
    if(Boolean(latest.current.length)!==Boolean(next.length))pendingOffset.current=scrollOwner().scrollTop
    latest.current=next
    // References remain references. Compact their slots and geometry together
    // so undo and portable packages never point to the wrong image.
    const images:NotebookImageRef[]=[]
    const slots=new Map<string,number>()
    const layout=next.map(({link,...p})=>{
      if(p.kind!=='image'||!link)return p
      const key=getNotebookImageRefKey(link)
      let slot=slots.get(key)
      if(slot===undefined){slot=images.push(link)-1;slots.set(key,slot)}
      return {...p,source:{key:'ref:'+slot}}
    })
    notebookStore.updateNote(note.id,{pieces:layout,images})
    boardAction.current=true
    saved()
  }
  function commit(next:Piece[]) {
    past.current=[...past.current.slice(-49),latest.current]
    future.current=[]
    write(next)
  }
  function travel(redo:boolean) {
    const from=redo?future:past, to=redo?past:future
    const next=from.current.pop()
    if(!next)return
    // Layout undo must preserve text edited after a move or resize.
    const texts=new Map(latest.current.flatMap(p=>p.kind==='text'?[[p.id,p.text] as const]:[]))
    to.current.push(latest.current)
    select('')
    write(next.map(p=>p.kind==='text'?{...p,text:texts.get(p.id)??p.text}:p))
    viewport.current?.focus({preventScroll:true})
  }
  function point(e:{clientX:number;clientY:number}):Point {
    const rect=sheet.current!.getBoundingClientRect()
    return {x:e.clientX-rect.left,y:e.clientY-rect.top+(latest.current.length?0:scrollOwner().scrollTop)}
  }
  function place(width:number,at?:Point) {
    const v=viewport.current!
    const inset=16+(latest.current.length%5)*18
    const x=at?.x??v.scrollLeft+inset
    return {x:clamp(x,0,Math.max(0,v.scrollLeft+v.clientWidth-width-8)),
      y:clamp(at?.y??scrollOwner().scrollTop+inset+32,0,1000000),width,id:crypto.randomUUID()}
  }
  function insert(items:Piece[]) {
    const last=items.at(-1)
    if(!last)return
    pendingFocus.current=last.id
    select(last.id)
    commit([...latest.current,...items])
  }
  function linked(link:NotebookImageRef,box:ReturnType<typeof place>):Piece {
    return {...box,kind:'image',link,source:{key:'ref:0'},ratio:.75}
  }
  useLayoutEffect(()=>{
    insertRefs.current=refs=>{
      if(!viewport.current)return
      const width=clamp(viewport.current.clientWidth*.42,100,300)
      const first=place(width)
      insert(refs.map((r,i)=>linked(r,place(width,{x:first.x,y:first.y+i*(width*.75+16)}))))
    }
    return ()=>{insertRefs.current=null}
  })
  // Adopt pre-02 references once, below the existing text and objects.
  useLayoutEffect(()=>{
    if(!note.images.length)return
    const placed=new Set(pieces.map(p=>p.link))
    const missing=note.images.filter(r=>!placed.has(r))
    if(!missing.length||!sheet.current||latest.current!==pieces)return
    const prose=sheet.current.querySelector<HTMLElement>('.cs-nb-content-input,.cs-nb-content-preview')
    let y=note.content?(prose?.scrollHeight??0)+20:16
    for(const child of sheet.current.querySelectorAll<HTMLElement>('[data-piece]'))
      y=Math.max(y,child.getBoundingClientRect().bottom-sheet.current.getBoundingClientRect().top+20)
    const width=clamp(viewport.current!.clientWidth*.5,100,320)
    write([...pieces,...missing.map((r,i)=>linked(r,place(width,{x:10,y:y+i*(width*.75+20)})))])
  },[note.images,pieces])
  function text(at?:Point) {
    const width=clamp(viewport.current!.clientWidth-(at?at.x-viewport.current!.scrollLeft:32)-12,120,260)
    insert([{...place(width,at),kind:'text',text:''}])
  }
  async function add(files:File[],at?:Point) {
    if(busy||!files.length)return
    loading(true)
    const items:Piece[]=[]
    try {
      for(const file of files) {
        try {
          const photo=await importPhoto(file)
          if(!('key' in photo)||!viewport.current)return
          const img=new Image()
          img.src=URL.createObjectURL(file)
          try {await img.decode()} finally {URL.revokeObjectURL(img.src)}
          if(!viewport.current)return
          const ratio=img.naturalHeight/img.naturalWidth
          if(!Number.isFinite(ratio)||ratio<=0||ratio>1000)throw Error()
          const width=Math.max(48,Math.min(340,viewport.current.clientWidth*.6,img.naturalWidth,420/ratio))
          const box=place(width,at)
          items.push({...box,kind:'image',source:photo,ratio})
          at={x:box.x,y:box.y+width*ratio+16}
        } catch {toast(ui('图片未插入，请使用 16 MiB 以内的 PNG、JPEG 或 WebP'))}
      }
      if(viewport.current){
        const id=replacing.current
        replacing.current=''
        const photo=items[0]
        if(id&&photo?.kind==='image'){
          commit(latest.current.map(p=>p.id===id?{...p,kind:'image',link:undefined,source:photo.source,ratio:photo.ratio}:p))
        }else insert(items)
      }
    } finally {loading(false)}
  }
  function start(e:PointerEvent<HTMLDivElement>,p:NotePiece) {
    // Keep the selection and its overflow geometry stable during a context click.
    // Otherwise the sheet clears the corner handles before contextmenu is delivered.
    if(edit && e.button===2 && p.kind==='image'){
      e.stopPropagation()
      e.preventDefault()
      select(p.id)
      return
    }
    if(!edit||e.button!==0||gesture.current)return
    e.stopPropagation()
    select(p.id)
    setMenu(null)
    if(e.target instanceof HTMLTextAreaElement)return
    e.preventDefault()
    e.currentTarget.focus({preventScroll:true})
    if(p.locked)return
    e.currentTarget.setPointerCapture(e.pointerId)
    const {corner='',rotate:rotateCorner}=(e.target as HTMLElement).dataset
    const g:Gesture={piece:p,start:point(e),corner,pointer:e.pointerId,
      mode:rotateCorner?'rotate':!corner?'move':p.kind==='image'?'pending':'resize'}
    gesture.current=g
    if(g.mode==='rotate')rotate(true)
    if(g.mode==='pending')timer.current=window.setTimeout(()=>{
      if(gesture.current===g&&g.mode==='pending'){g.mode='rotate';rotate(true)}
    },350)
  }
  function move(e:PointerEvent) {
    const g=gesture.current
    if(!g||g.pointer!==e.pointerId)return
    const pos=point(e)
    if(g.mode==='pending'){
      if(Math.hypot(pos.x-g.start.x,pos.y-g.start.y)<=5)return
      clearTimeout(timer.current);g.mode='resize'
    }
    const v=viewport.current!,rect=v.getBoundingClientRect()
    if(g.mode!=='rotate'){
      if(e.clientY>rect.bottom-12)v.scrollTop+=16
      if(e.clientY<rect.top+12)v.scrollTop-=16
    }
    preview(transform(g,point(e),e.shiftKey))
  }
  function finish(e:PointerEvent) {
    const g=gesture.current
    if(!g||g.pointer!==e.pointerId)return
    const pos=point(e)
    if(g.mode==='pending'&&Math.hypot(pos.x-g.start.x,pos.y-g.start.y)>5)g.mode='resize'
    const next=transform(g,pos,e.shiftKey),p=g.piece
    cancel()
    if(p.x!==next.x||p.y!==next.y||p.width!==next.width||p.angle!==next.angle)
      commit(latest.current.map(i=>i.id===p.id?next:i))
  }
  const active=pieces.find(p=>p.id===selected)
  const rest=pieces.filter(p=>p.id!==selected)
  function replace(next:Piece){
    commit(pieces.map(p=>p.id===next.id?next:p))
    setMenu(null)
  }
  function duplicate(){
    if(active)insert([{...active,id:crypto.randomUUID(),x:active.x+20,y:active.y+20,locked:false}])
    setMenu(null)
  }
  function filePicker(id=''){
    replacing.current=id
    setMenu(null)
    if(input.current){input.current.multiple=!id;input.current.click()}
  }
  function remove(){setMenu(null);cancel();if(active){commit(rest);select('');viewport.current?.focus({preventScroll:true})}}
  useLayoutEffect(()=>{
    if(!edit||!active)return
    const onKey=(e:KeyboardEvent)=>{
      if(e.isComposing||!sheet.current?.closest('.nb-paper')?.contains(e.target as Node)||document.querySelector('[aria-modal=true]')||
         (e.target as Element)?.closest?.('textarea,input,[contenteditable=true]'))return
      if(e.key==='Escape'){cancel();setMenu(null);select('')}
      else if(e.key==='Delete'||e.key==='Backspace')remove()
      else if(e.ctrlKey&&e.key.toLowerCase()==='d')duplicate()
      else return
      e.preventDefault();e.stopImmediatePropagation()
    }
    window.addEventListener('keydown',onKey,true)
    return ()=>window.removeEventListener('keydown',onKey,true)
  })
  const image=active?.kind==='image'?active:undefined
  const shown=draft??image
  const tilt=(shown?.angle??0)*Math.PI/180
  const extra=shown?.kind==='image'?shown.width*(Math.abs(Math.sin(tilt))+(Math.abs(Math.cos(tilt))-1)*shown.ratio)/2:0
  const tools=image&&edit&&<>
    <button disabled={image.locked} title={ui('向左旋转')} onClick={()=>replace(rotated(image,(image.angle??0)-90))}><RotateCcw/></button>
    <button disabled={image.locked} title={ui('向右旋转')} onClick={()=>replace(rotated(image,(image.angle??0)+90))}><RotateCw/></button>
    <button title={image.locked?ui('解锁'):ui('锁定')} onClick={()=>replace({...image,locked:!image.locked})}>{image.locked?<Unlock/>:<Lock/>}</button>
    <button title={ui('更多操作')} onClick={e=>{placeMenu(buttonAnchor(e.currentTarget));setMenu(menu==='actions'?null:'actions')}}><MoreHorizontal/></button>
    <button title={ui('删除图片')} onClick={remove}><Trash2/></button>
  </>
  return <div className="nb-paper" onKeyDown={e=>{
    if(!edit||e.nativeEvent.isComposing)return
    if(e.key==='Escape'&&selected){
      cancel();setMenu(null);select('');viewport.current?.focus();e.stopPropagation();return
    }
    const typing=e.target instanceof HTMLTextAreaElement
    if(!typing&&active&&(e.key==='Delete'||e.key==='Backspace')){e.preventDefault();e.stopPropagation();remove()}
    const key=e.key.toLowerCase()
    if((e.ctrlKey||e.metaKey)&&(key==='z'||key==='y')&&(!typing||boardAction.current)){
      e.preventDefault();e.stopPropagation();travel(key==='y'||e.shiftKey)
    }
  }} onPaste={e=>{
    if(!edit||!e.clipboardData.files.length)return
    e.stopPropagation();e.preventDefault();void add(Array.from(e.clipboardData.files))
  }}>
    {edit&&<div className="nb-paper-tools">
      <input hidden ref={input} type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{
        void add(Array.from(e.target.files??[]));e.target.value=''
      }}/>
      <button disabled={busy} aria-expanded={menu==='insert'} onClick={()=>setMenu(menu==='insert'?null:'insert')}><ImagePlus/>{busy?'…':ui('插入图片')}</button>
      <button onClick={()=>text()}><Type/>{ui('文字块')}</button>
      <button disabled={!past.current.length} title={ui('撤销排版')} onClick={()=>travel(false)}><Undo2/></button>
      <button disabled={!future.current.length} title={ui('重做排版')} onClick={()=>travel(true)}><Redo2/></button>
      {active?<><button title={ui('移至上层')} onClick={()=>commit([...rest,active])}><BringToFront/></button>
        <button title={ui('移至下层')} onClick={()=>{commit([active,...rest]);select('')}}><SendToBack/></button>
        <button title={ui('删除所选对象')} onClick={remove}><Trash2/></button>
        {image&&!image.locked&&<span>{ui('拖圆点缩放 · 拖角外旋转')}</span>}</>:
        <span>{ui('双击空白处写字 · 拖入或粘贴图片')}</span>}
    </div>}
    {edit&&menu==='insert'&&<div className="nb-tools-popup">
      <button onClick={()=>filePicker()}>{ui('从电脑选图')}</button>
      <button onClick={()=>{setMenu(null);openPicker()}}>{ui('从素材库插入图片')}</button>
      <button onClick={async()=>{
        setMenu(null)
        try{
          const data=await navigator.clipboard.read()
          const files:File[]=[]
          for(const i of data){
            const type=i.types.find(t=>['image/png','image/jpeg','image/webp'].includes(t))
            if(type)files.push(new File([await i.getType(type)],'paste.'+type.split('/')[1],{type}))
          }
          if(!files.length)throw Error()
          await add(files)
        }catch{toast(ui('请在正文中按 Ctrl+V 粘贴图片'))}
      }}>{ui('从剪贴板粘贴')}</button>
    </div>}
    {edit&&image&&menu==='actions'&&<PaperMenu anchor={anchor} close={()=>setMenu(null)}>
      <button onClick={duplicate}>{ui('创建副本')} · Ctrl+D</button>
      <button onClick={()=>{const url=pictureUrl(image,assetUrl);if(url)lightbox(image.link?.name??ui('笔记插图'),url);setMenu(null)}}>{ui('查看原图')}</button>
      <button onClick={()=>filePicker(image.id)}>{ui('替换图片')}</button>
      <button onClick={()=>replace({...image,flipX:!image.flipX})}>{ui('水平翻转')}</button>
      <button onClick={()=>replace({...image,flipY:!image.flipY})}>{ui('垂直翻转')}</button>
      <button onClick={()=>replace({...image,angle:0})}>{ui('重置旋转')}</button>
      <button onClick={()=>{commit([...rest,image]);setMenu(null)}}>{ui('置于顶层')}</button>
      <button onClick={()=>{commit([image,...rest]);setMenu(null);select('')}}>{ui('置于底层')}</button>
      <button onClick={remove}>{ui('删除图片')}</button>
    </PaperMenu>}
    <div ref={viewport} tabIndex={-1} className={'nb-sheet-scroll'+(pieces.length?' has-pieces':'')+(over?' is-over':'')}
      onDragOver={e=>{if(edit&&e.dataTransfer.types.includes('Files')){e.preventDefault();e.stopPropagation();highlight(true)}}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))highlight(false)}}
      onDrop={e=>{highlight(false);if(edit&&e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();void add(Array.from(e.dataTransfer.files),point(e))}}}>
      <div ref={sheet} className="nb-sheet" onPointerDown={()=>{select('');setMenu(null);boardAction.current=false}}
        onInput={()=>{boardAction.current=false}}
        onDoubleClick={e=>{
          if(!edit||(e.target as HTMLElement).closest('[data-piece]'))return
          const ta=sheet.current?.querySelector<HTMLTextAreaElement>('.cs-nb-content-input')
          const at=point(e)
          // Chromium selects the last word even on a double-click far below the text.
          if(ta&&ta.value.slice(ta.selectionStart,ta.selectionEnd).trim()){
            const r=measure(ta,ta.selectionStart,ta.selectionEnd)
            if(at.x>=r.left-2&&at.x<=r.right+2&&at.y>=r.top-5&&at.y<=r.top+r.height+5)return
            ta.setSelectionRange(ta.selectionEnd,ta.selectionEnd)
          }
          text({x:at.x-6,y:at.y-13})
        }}>
        {children}
        {pieces.map(item=>{
          const p:Piece=draft?.id===item.id?draft:item
          const chosen=edit&&selected===p.id
          return <div key={p.id} data-piece={p.id} className={'nb-piece '+p.kind+(chosen?' chosen':'')}
            onContextMenu={e=>{if(edit&&p.kind==='image'){e.stopPropagation();e.preventDefault();select(p.id);e.currentTarget.focus({preventScroll:true});placeMenu({x:e.clientX,top:e.clientY,bottom:e.clientY});setMenu('actions')}}}
            style={{left:p.x,top:p.y,width:p.width,transform:p.angle?'rotate('+p.angle+'deg)':undefined,cursor:rotating?'grabbing':p.locked?'default':undefined}} tabIndex={edit?0:undefined}
            onPointerDown={e=>start(e,p)} onPointerMove={move} onPointerUp={finish}
            onPointerCancel={cancel} onLostPointerCapture={e=>{if(gesture.current?.pointer===e.pointerId)cancel()}}>
            {p.kind==='image'?<img draggable={false} loading="lazy" decoding="async" alt={ui('笔记插图')}
              style={{aspectRatio:1/p.ratio,transform:'scale('+(p.flipX?-1:1)+','+(p.flipY?-1:1)+')'}}
              onLoad={e=>{
                if(!p.link||!e.currentTarget.naturalWidth)return
                const ratio=e.currentTarget.naturalHeight/e.currentTarget.naturalWidth
                if(Math.abs(ratio-p.ratio)>.005&&ratio>0&&ratio<=1000)
                  write(latest.current.map(x=>x.id===p.id&&x.kind==='image'?{...x,ratio}:x))
              }}
              src={toHdMediaUrl(pictureUrl(p,assetUrl),
                Math.ceil(item.width*window.devicePixelRatio/256)*256)}/>:
              edit?<textarea value={p.text} aria-label={ui('文字块')} placeholder={ui('输入文字')}
                onFocus={()=>{select(p.id);boardAction.current=false}}
                onChange={e=>{
                  write(latest.current.map(i=>i.id===p.id?{...p,text:e.target.value}:i))
                  future.current=[];boardAction.current=false
                }}/>:<div>{p.text}</div>}
            {edit&&p.kind==='text'&&<span className="nb-grip" style={p.y<18?{top:0}:undefined} title={ui('拖动文字块')}><GripHorizontal size={16}/></span>}
            {chosen&&!p.locked&&p.kind==='image'&&['nw','ne','sw','se'].map(c=>
              <span key={'rotate-'+c} data-rotate={c} title={ui('拖动旋转 · Shift 每次 15°')}/>)}
            {chosen&&!p.locked&&(p.kind==='image'?['nw','ne','se','sw']:['sw','se']).map(c=>
              <i key={c} title={p.kind==='image'?ui('拖动缩放 · 长按旋转'):ui('缩放')} data-corner={c}/>)}
          </div>
        })}
        {tools&&shown?.kind==='image'&&<div className="nb-floating nb-paper-tools"
          onPointerDown={e=>e.stopPropagation()} style={{left:Math.max(0,shown.x+shown.width/2-78),
          top:shown.y-extra<44?shown.y+shown.width*shown.ratio+extra+9:shown.y-extra-40}}>
          {rotating?<strong>{(shown.angle??0).toFixed(1)}°</strong>:tools}
        </div>}
      </div>
    </div>
  </div>
}
