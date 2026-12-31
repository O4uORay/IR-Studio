import {pageAtOffset} from '../../utils/bookSheets.ts'
import {mountFold,nextSpread,sheetFactory,spreadStart} from './paperFold'
import type {ReadingMode} from '../../utils/notebookBookshelfModel'
import {paperSound,getPaperSettings} from '../../utils/bookSound'
import {useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {readPlace,rememberPlace,type Place} from '../../utils/bookshelfStore'

// One continuous DOM. Page boundaries are scroll offsets, never copies of the book.
type Page={top:number;anchor:()=>Place}
function lineAt(el:HTMLElement,offset:number) {
  // A caret after the final character still belongs to the last visual line.
  offset=Math.min(offset,(el.textContent?.length??0)-1)
  if(offset<=0)return 0
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
  let text=walker.nextNode()
  while(text instanceof Text && offset>=text.length){offset-=text.length;text=walker.nextNode()}
  if(!(text instanceof Text))return 0
  const range=document.createRange()
  range.setStart(text,Math.min(offset,text.length-1))
  range.collapse(true)
  return Math.max(0,Math.round((range.getBoundingClientRect().top-el.getBoundingClientRect().top-8)/32))
}
function lineStart(el:HTMLElement,line:number) {
  if(!line)return 0
  let lo=0,hi=el.textContent?.length??0
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(lineAt(el,mid)<line)lo=mid+1
    else hi=mid
  }
  return lo
}
function paginate(article:HTMLElement,height:number) {
  const pages:Page[]=[{top:0,anchor:()=>({id:'',offset:0})}]
  const items=article.querySelectorAll<HTMLElement>('p,h2,figure,h1')
  let section=''
  for(let i=0;i<items.length;i++) {
    const el=items[i], y=el.offsetTop, h=el.offsetHeight
    const owner=el.closest<HTMLElement>('[id^=book-]')
    const id=owner?.id.slice(5)??'', start=Number(el.dataset.line??0)
    const add=(top:number,line=0)=>{
      if(top<=pages.at(-1)!.top)return
      // Cache only for this measured page. A fresh pagination discards all
      // anchors, including the expensive DOM Range search for a line break.
      let anchor: Place | undefined
      pages.push({top,anchor:()=>anchor??={id,offset:start+lineStart(el,line)}})
    }
    const nextSection=owner?.dataset.sheetId??''
    if(nextSection!==section){add(y);section=nextSection}
    const room=()=>pages.at(-1)!.top+height-y
    if(el.tagName==='P' && h>height) {
      let lines=Math.floor(room()/32)
      if(lines<2){add(y);lines=Math.floor(height/32)}
      for(;lines*32<h;lines+=Math.max(1,Math.floor(height/32)))add(y+lines*32,lines)
    } else {
      const next=items[i+1]
      const following=next?.tagName==='P' && next.offsetHeight>height?64:next?.offsetHeight
      const group=el.tagName==='H2' && next ? next.offsetTop-y+following : h
      if(Math.min(group<=height?group:h,height)>room())add(y)
    }
  }
  return pages
}

function blockAtReadingLine(article:HTMLElement,y:number) {
  const blocks=article.querySelectorAll<HTMLElement>(':scope > [id^="book-"]')
  let lo=0,hi=blocks.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(blocks[mid].getBoundingClientRect().bottom<y)lo=mid+1
    else hi=mid
  }
  return blocks[lo]
}

// ResizeObserver can report the scroll view and the article in different
// deliveries. Read their final sizes once per paint, outside the observer.
function observeReadingSize(view:HTMLElement, article:HTMLElement, measure:()=>void) {
  let frame = 0
  function schedule() {
    if (frame) return
    frame = requestAnimationFrame(() => { frame = 0; measure() })
  }
  const observer = new ResizeObserver(schedule)
  observer.observe(view)
  observer.observe(article)
  return () => {
    observer.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}

export function useBookPagination(pane:RefObject<HTMLDivElement|null>,book:string,edit:boolean,blocked:boolean,search:string,mode:ReadingMode,content:unknown,opening=false,scrollPages=false) {
  const scroll=mode==='scroll'
  const {speed=1.5,effect='curl'}=getPaperSettings()
  const place=useRef<Place>(readPlace(book)??{id:'',offset:0})
  // Expose the focused anchor independently of the visible spread. Several
  // headings can share a page and scrolling does not advance the page counter.
  const [focused,setFocused]=useState(place.current)
  function focusPlace(pos:Place) {
    place.current=pos
    setFocused(old=>old.id===pos.id&&old.offset===pos.offset?old:pos)
  }
  const pages=useRef<Page[]>([])
  const [layout,layoutChanged]=useState(0)
  const current=useRef(0)
  const caretActive=useRef(false)
  // A jump near the end of a short chapter may be clamped by the viewport.
  // Preserve the selected anchor until the reader actually scrolls elsewhere.
  const jumpTop=useRef<number|null>(null)
  function scrollToAnchor(y:number){
    const el=pane.current
    if(!el)return
    el.scrollTop=y
    jumpTop.current=el.scrollTop
  }
  const activePage=useRef(0)
  const pending=useRef<{place:Place;from:number;turn:boolean}|null>(null)
  function afterChange(place:Place,turn:boolean){
    pending.current={place,turn,from:current.current}
    caretActive.current=false
  }
  const latestContent=useRef(content)
  latestContent.current=content
  // Keep the node index and per-paragraph line boundaries for one layout.
  // Artwork is still read live when each face is created.
  const print=useRef<ReturnType<typeof sheetFactory>|null>(null)
  function sheets(el:HTMLElement){
    if(!print.current){
      const starts=new WeakMap<HTMLElement,Map<number,number>>()
      print.current=sheetFactory(el,pages.current,(node,line)=>{
        let cache=starts.get(node)
        if(!cache){cache=new Map();starts.set(node,cache)}
        if(!cache.has(line))cache.set(line,lineStart(node,line))
        return cache.get(line)!
      })
    }
    return print.current
  }
  const measured=useRef<{shape:string;content:unknown;mode:ReadingMode;article:HTMLElement}|null>(null)
  const [count,setCount]=useState({number:1,total:1,end:1,wide:false,active:1})
  const wide=useRef(false)
  const fold=useRef<ReturnType<typeof mountFold>|null>(null)
  const raf=useRef(0)
  const frame=useRef<Animation|null>(null)
  const gesture=useRef<{x:number;y:number;time:number;dir:number;progress:number;lift:number;target:number}|null>(null)
  const reduce=()=>effect==='none'||matchMedia('(prefers-reduced-motion: reduce)').matches
  function stopFold(){
    cancelAnimationFrame(raf.current)
    frame.current?.cancel()
    fold.current?.remove()
    fold.current=null
    gesture.current=null
  }
  function prepare(to:number){
    stopFold()
    const el=pane.current!
    if(!reduce() && effect==="curl" && !edit)fold.current=mountFold(el.parentElement!,sheets(el),wide.current,current.current,to)
  }
  function animate(from:number,finish:boolean,lift:number){
    const surface=fold.current
    if(reduce())return
    const duration=finish?Math.max(90,500*(1-from)/speed):180/speed
    if(!surface){
      frame.current=pane.current!.animate([{opacity:.55,transform:'translateX(12px)'},{opacity:1,transform:'none'}],{duration:duration*.6})
      return
    }
    const start=performance.now()
    // The revealed page catches light underneath the turning leaf.
    frame.current=pane.current!.animate([{opacity:.83},{opacity:1}],{duration})
    function tick(now:number){
      const t=Math.min(1,Math.max(0,(now-start)/duration))
      surface!.draw(from+((finish?1:0)-from)*(.5-.5*Math.cos(Math.PI*t)),lift)
      if(t<1)raf.current=requestAnimationFrame(tick)
      else stopFold()
    }
    tick(start)
  }
  function display(n:number,save=false) {
    const el=pane.current, list=pages.current
    if(!el || !list[n])return
    const leaf=el.parentElement!
    const dual=wide.current,start=spreadStart(n,dual)
    const end=dual&&start>0?Math.min(list.length-1,start+1):start
    current.current=start
    activePage.current=n
    const page=list[n]
    const onRight=dual&&(n===0||n!==start)
    el.style.left=onRight?'50%':'0'
    el.style.height=Math.min(leaf.clientHeight-34,list[n+1]?list[n+1].top-page.top:Infinity)+'px'
    el.scrollTop=page.top
    leaf.querySelector(':scope > .bk-sheet')?.remove()
    if(dual){
      const mate=sheets(el)(onRight?n-1:n+1,false)
      mate.style.left=onRight?'0':'50%'
      if(edit && !mate.classList.contains('bk-endpaper')){
        mate.classList.add('bk-other-page')
        mate.onpointerdown=e=>{
          e.preventDefault()
          const other=onRight?n-1:n+1

          const x=e.clientX,y=e.clientY
          display(other,true)
          const hit=document.elementFromPoint(x,y)
          const input=hit?.closest('textarea')
          if(input){
            const mirror=input.parentElement!.querySelector<HTMLElement>('p,h2')!
            const row=Math.max(0,Math.floor((y-input.getBoundingClientRect().top)/32))
            const line=lineStart(mirror,row)
            const offset=Math.min(input.value.length,line+Math.round(Math.max(0,x-input.getBoundingClientRect().left)/16))
            input.focus({preventScroll:true});input.setSelectionRange(offset,offset)
          }
        }
      }
      leaf.append(mate)
    }
    if(save) {
      caretActive.current=false
      focusPlace(page.anchor())
      rememberPlace(book,place.current)
    }
    setCount(prev=>prev.active===n+1 && prev.number===start+1 && prev.total===list.length && prev.wide===dual?prev:
      {number:start+1,total:list.length,end:end+1,wide:dual,active:n+1})
  }
  function locate(pos:Place,mark?:HTMLElement|null,save=true) {
    const el=pane.current
    if(!el)return
    const block=document.getElementById('book-'+pos.id)
    const lines=block?.querySelectorAll<HTMLElement>('[data-line]')
    let target=block?.querySelector<HTMLElement>(':scope > figure')??block
    if(lines)for(const line of lines){if(Number(line.dataset.line)>pos.offset)break;target=line}
    stopFold()
    const y=mark?.offsetTop??((target?.offsetTop??0)+(target?.tagName==='P'?32*lineAt(target,pos.offset-Number(target.dataset.line)):0))
    focusPlace(pos)
    if(save)caretActive.current=false
    if(scroll){
      scrollToAnchor(target?Math.max(0,y+el.querySelector('article')!.offsetTop-el.offsetTop-10):0)
      if(save)rememberPlace(book,pos)
      return
    }
    display(pageAtOffset(pages.current,y))
    if(save)rememberPlace(book,pos)
  }
  useLayoutEffect(()=>{
    const el=pane.current!
    const leaf=el.parentElement!
    function setSpread(width:number) {
      const margin=Math.max(18,Math.min(48,width*.036))
      // Keep room for 16 full-width glyphs at 15px with .02em tracking.
      wide.current=mode==='spread' && width/2-2*margin>=16*15*1.02
      leaf.classList.toggle('bk-dual',wide.current)
    }
    // Size the empty leaf before its first paragraphs arrive. Typesetting
    // at full width first would force the whole book to wrap a second time.
    if(opening){setSpread(leaf.clientWidth);return}
    if(scroll){
      measured.current=null
      el.parentElement!.classList.remove('bk-dual')
      const article=el.querySelector('article')!
      const measureScroll=()=>{
        const content=latestContent.current
        const h=el.clientHeight
        const shape=[el.clientWidth,h,article.offsetHeight].join(':')
        if(measured.current?.shape===shape && measured.current.content===content)return
        measured.current={shape,content,mode,article}
        pages.current=paginate(article,Math.max(100,h-36))
        layoutChanged(n=>n+1)
      }
      // A plain continuous reader has no page numbers. Only the journal
      // needs a page map to anchor drawings in this mode.
      el.style.height='';el.style.left=''
      const disconnect=scrollPages?observeReadingSize(el,article,measureScroll):undefined
      if(scrollPages)measureScroll()
      else {pages.current=[];print.current=null}
      locate(place.current,null,false)
      let timer=0
      function track(closing=false){
        timer=0
        if(el.scrollTop===jumpTop.current)return
        jumpTop.current=null
        const view=el.getBoundingClientRect()
        // Margins, floating tools or the journal can cover the hit point.
        // Fall back to a bounded search over direct, document-ordered blocks.
        const hit=document.elementFromPoint(view.left+view.width/2,view.top+26)?.closest<HTMLElement>('[id^="book-"]')
        const node=hit&&el.contains(hit)?hit:blockAtReadingLine(article,view.top+26)
        if(!node||!el.contains(node))return
        if(el.scrollTop<4){if(!closing)focusPlace({id:'',offset:0});rememberPlace(book,{id:'',offset:0});return}
        let offset=0
        for(const p of node.querySelectorAll<HTMLElement>('[data-line]')){
          const dy=view.top+26-p.getBoundingClientRect().top
          if(dy<0)break
          offset=Number(p.dataset.line)+(p.tagName==='P'?lineStart(p,Math.floor(dy/32)):0)
        }
        const anchor={id:node.id.slice(5),offset}
        if(!closing)focusPlace(anchor)
        rememberPlace(book,anchor)
      }
      const onScroll=()=>{clearTimeout(timer);timer=window.setTimeout(track,110)}
      el.addEventListener('scroll',onScroll)
      return ()=>{
        disconnect?.()
        if(timer){clearTimeout(timer);if(el.isConnected&&el.clientHeight&&el.scrollTop!==jumpTop.current)track(true)}
        el.removeEventListener('scroll',onScroll)
      }
    }
    const article=el.querySelector('article')!
    const measure=()=>{
      const content=latestContent.current
      const width=leaf.clientWidth,h=leaf.clientHeight-34
      if(h<64)return
      setSpread(width)
      const shape=[width,h,article.offsetHeight].join(':')
      const cache=measured.current
      if(cache?.shape===shape&&cache.content===content&&cache.article===article&&cache.mode===mode){
        if(wide.current&&!print.current)display(activePage.current)
        return
      }
      print.current=null
      measured.current={shape,content,article,mode}
      pages.current=paginate(article,h-2)
      layoutChanged(n=>n+1)
      locate(place.current,null,false)
    }
    measure()
    // A focus change (for example Tab to the next illustration) must snap to its page.
    function focus(e:FocusEvent) {
      const block=(e.target as HTMLElement).closest('[id^="book-"]')
      if(!block||!(e.target as HTMLElement).matches(':focus-visible'))return
      const r=block.getBoundingClientRect(),view=el.getBoundingClientRect()
      if(r.bottom<=view.top||r.top>=view.bottom)locate({id:block.id.slice(5),offset:0})
    }
    el.addEventListener('focusin',focus)
    const disconnect=observeReadingSize(leaf,article,measure)
    return ()=>{el.removeEventListener("focusin",focus);disconnect();stopFold()
      print.current=null
      leaf.querySelector(':scope > .bk-sheet')?.remove()}
  },[edit,book,search,mode,opening,scrollPages])
  useLayoutEffect(()=>{
    if(opening||scroll||!pane.current||measured.current?.content===content)return
    const el=pane.current
    const field=document.activeElement
    if(!pending.current&&field instanceof HTMLTextAreaElement && el.contains(field)){
      place.current={id:field.parentElement!.id.slice(5),offset:field.selectionStart}
    }
    layoutChanged(n=>n+1)
    const article=el.querySelector('article')!,leaf=el.parentElement!
    print.current=null
    measured.current={article,content,mode,shape:[leaf.clientWidth,leaf.clientHeight-34,article.offsetHeight].join(':')}
    pages.current=paginate(article,leaf.clientHeight-36)
    locate(place.current,null,false)
  },[content,edit,mode,opening])
  useLayoutEffect(()=>{
    const task=pending.current
    if(!task||!pane.current)return
    pending.current=null
    locate(task.place)
    if(!task.turn||scroll)return
    const el=pane.current
    const dest=current.current
    if(!reduce()&&effect==='curl'&&task.from!==dest&&pages.current[task.from]){
      fold.current=mountFold(el.parentElement!,sheets(el),wide.current,task.from,dest)
    }
    paperSound('turn')
    animate(0,true,.25)
  },[content])
  function jumpPage(n:number){
    if(!pages.current[n])return
    stopFold()
    if(scroll)locate(pages.current[n].anchor())
    else display(n,true)
  }
  function step(delta:number){
    const next=nextSpread(current.current,delta,wide.current)
    if(!pages.current[next])return
    prepare(next)
    display(next,true)
    paperSound('turn')
    animate(0,true,.25)
  }
  useLayoutEffect(()=>{
    if(blocked){stopFold();return}
    if(scroll)return
    const el=pane.current!
    const leaf=el.parentElement!
    let last=-Infinity,amount=0
    function wheel(e:WheelEvent) {
      if(leaf.dataset.artBusy)return e.preventDefault()
      if(edit && (e.target as HTMLElement).closest("textarea,input"))return
      if(e.ctrlKey || (e.target instanceof HTMLElement && e.target.closest('figcaption') && e.target.scrollHeight>e.target.clientHeight))return
      e.preventDefault()
      amount+=e.deltaY*(e.deltaMode?32:1)
      if(Math.abs(amount)>=42 && performance.now()-last>Math.max(130,300/speed)){
        step(Math.sign(amount));last=performance.now();amount=0
      }
    }
    function key(e:KeyboardEvent) {
      if(leaf.dataset.artBusy)return
      if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing||
        (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')||document.querySelector('.bk-shade'))return
      const dir=['ArrowRight','PageDown'].includes(e.key)?1:['ArrowLeft','PageUp'].includes(e.key)?-1:0
      if(dir){e.preventDefault();e.stopImmediatePropagation();step(dir)}
    }
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    const stop=()=>{if(motion.matches)stopFold()}
    function down(e:PointerEvent){
      if(e.button!==0 || !e.isPrimary || (e.target as HTMLElement).closest('button,figcaption,textarea,input,.bk-handle,.journal-layer,.ink-bar'))return
      const r=leaf.getBoundingClientRect(),x=e.clientX-r.left
      const zone=Math.min(68,r.width*.13)
      const dir=x<zone?-1:x>r.width-zone?1:0
      if(!dir)return
      const target=nextSpread(current.current,dir,wide.current)
      if(!pages.current[target])return
      e.preventDefault()
      leaf.setPointerCapture(e.pointerId)
      prepare(target)
      gesture.current={x:e.clientX,y:e.clientY,time:performance.now(),dir,progress:0,lift:.25,target}
      fold.current?.draw(.018,.28)
      paperSound('brush')
    }
    function move(e:PointerEvent){
      const g=gesture.current
      if(!g||!leaf.hasPointerCapture(e.pointerId))return
      g.progress=Math.max(0,Math.min(1,(g.x-e.clientX)*g.dir/leaf.clientWidth))
      g.lift=Math.max(-.32,Math.min(.32,.12+(g.y-e.clientY)/leaf.clientHeight))
      cancelAnimationFrame(raf.current)
      raf.current=requestAnimationFrame(()=>{if(gesture.current===g)fold.current?.draw(g.progress,g.lift)})
    }
    function release(e:PointerEvent){
      const g=gesture.current
      if(!g)return
      cancelAnimationFrame(raf.current)
      gesture.current=null
      const done=e.type==='pointerup' && (Math.hypot(e.clientX-g.x,e.clientY-g.y)<6 ||
        g.progress>.4 || (g.progress>.13 && performance.now()-g.time<245))
      if(done)display(g.target,true)
      paperSound(done?'turn':'cancel')
      animate(g.progress,done,g.lift)
    }
    leaf.addEventListener('pointerdown',down)
    leaf.addEventListener('pointermove',move)
    leaf.addEventListener('pointerup',release)
    leaf.addEventListener('pointercancel',release)
    leaf.addEventListener('lostpointercapture',release)
    motion.addEventListener('change',stop)
    window.addEventListener('keydown',key,true)
    leaf.addEventListener('wheel',wheel,{passive:false})
    return ()=>{
      leaf.removeEventListener('pointerdown',down)
      leaf.removeEventListener('pointermove',move)
      leaf.removeEventListener('pointerup',release)
      leaf.removeEventListener('pointercancel',release)
      leaf.removeEventListener('lostpointercapture',release)
      motion.removeEventListener('change',stop)
      window.removeEventListener('keydown',key,true)
      leaf.removeEventListener('wheel',wheel)
    }
  },[edit,blocked,mode,speed,effect])
  return {...count,step,locate,place,focused,pages,layout,caretActive,afterChange,jumpPage,scrollToAnchor}
}
