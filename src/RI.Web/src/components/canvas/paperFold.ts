// Pages are indexed from zero. An endpaper faces the title page.
export const spreadStart=(index:number,wide:boolean)=>wide && index>0 ? index-(index+1)%2 : index
export const nextSpread=(index:number,dir:number,wide:boolean)=>wide?
  (dir>0 && index===0?1:dir<0 && index===1?0:index+2*dir):index+dir
export type SheetSource={top:number}
export function sheetFactory(el:HTMLElement,pages:SheetSource[],lineStart:(el:HTMLElement,line:number)=>number) {
  const article=el.querySelector('article')!
  const nodes=Array.from(article.querySelectorAll<HTMLElement>('article>small,h1,h2,p,figure'))
  // Copy only the visible slice, never clone the long article for each face.
  return (index:number,includeArt=true)=>{
    const face=document.createElement('div')
    face.className='bk-sheet'
    face.dataset.sheet=String(index)
    if(!pages[index]){
      face.classList.add('bk-endpaper')
      face.textContent='IR  ·  STUDIO'
      return face
    }
    const top=pages[index].top,bottom=pages[index+1]?.top??Infinity
    const clip=document.createElement('div')
    clip.className='bk-cut'
    if(Number.isFinite(bottom))clip.style.height=bottom-top+'px'
    const inner=document.createElement('article')
    inner.className='bk-print'
    let lo=0,hi=nodes.length
    while(lo<hi){
      const i=(lo+hi)>>>1
      if(nodes[i].offsetTop+nodes[i].offsetHeight<=top)lo=i+1
      else hi=i
    }
    for(let i=lo;i<nodes.length;i++){
      const node=nodes[i],y=node.offsetTop
      if(y>=bottom)break
      // A single paragraph may span a whole novel. Keep only intersecting lines
      // on the moving surfaces, preserving the browser's original line breaks.
      const slice=node.tagName==='P' && node.childNodes.length===1 && node.firstChild instanceof Text &&
        node.offsetHeight>el.parentElement!.clientHeight
      const copy=node.cloneNode(!slice) as HTMLElement
      let shift=0
      if(slice){
        const start=Math.max(0,Math.round((top-y)/32))
        const stop=Math.min(node.offsetHeight/32,Math.ceil((bottom-y)/32))
        shift=start*32
        copy.textContent=node.textContent!.slice(lineStart(node,start),
          stop*32>=node.offsetHeight?undefined:lineStart(node,stop))
      }
      copy.style.cssText+=';position:absolute;margin:0;top:'+(y+shift-top)+'px;left:'+ (node.offsetLeft+article.offsetLeft)+'px;width:'+node.offsetWidth+'px'
      for(const svg of copy.querySelectorAll('[data-book-diagram]'))svg.removeAttribute('data-book-diagram')
      for(const img of copy.querySelectorAll('img'))img.loading='eager'
      if(node.tagName==='FIGURE'){
        copy.querySelectorAll('input,.bk-handle,.bk-image-actions').forEach(e=>e.remove())
        const original=node.querySelector('button')!
        copy.querySelector('button')!.onclick=()=>original.click()
      }
      inner.append(copy)
    }
    clip.append(inner)
    face.append(clip)
    const artwork=includeArt&&el.parentElement?.querySelector<HTMLElement>(':scope > .journal-layer[data-art-page="'+index+'"]')
    if(artwork&&artwork.querySelector('[data-sticker],[data-stroke]')){
      const print=artwork.cloneNode(true) as HTMLElement
      print.style.cssText='inset:0;width:100%;height:100%;display:block'
      print.querySelectorAll('.sticker-tools,.sticker-grip,.ink-badge,.card-orbit').forEach(x=>x.remove())
      print.querySelectorAll('.selected').forEach(x=>x.classList.remove('selected'))
      face.append(print)
    }
    return face
  }
}

type Factory=ReturnType<typeof sheetFactory>
export function mountFold(leaf:HTMLElement,sheet:Factory,wide:boolean,from:number,to:number) {
  const forward=to>from
  const w=leaf.clientWidth/(wide?2:1),h=leaf.clientHeight
  const left=(i:number)=>wide&&i===0?-1:i
  const right=(i:number)=>wide?(i===0?0:i+1):i
  const stage=document.createElement('div')
  stage.className='bk-fold'
  stage.inert=true
  const add=(i:number,side:number)=>{
    const face=sheet(i)
    face.style.width=w+'px'
    face.style.left=side*w+'px'
    stage.append(face)
    return face
  }
  if(wide)add(forward?left(from):right(from),forward?0:1)
  const side=wide&&forward?1:0
  add(forward?right(to):left(to),side)
  const front=add(forward?right(from):left(from),side)
  const back=sheet(wide?(forward?left(to):right(to)):from)
  const shadow=document.createElement('div')
  shadow.className='bk-curve'
  // One live verso, with four narrow stops painted by a single gradient.
  // Keep the lip layers free of text, images and filter surfaces.
  const strips=[back,...Array.from({length:4},()=>document.createElement('i'))]
  back.style.cssText='width:'+w+'px;left:'+side*w+'px;transform-origin:0 0;will-change:transform'
  if(!wide)back.classList.add('bk-verso')
  shadow.append(...strips)
  stage.append(shadow)
  leaf.append(stage)
  const bevels=strips.slice(1)
  const shades=['transparent','#fffb','#39251366','#12090022','transparent']
  bevels.forEach((band,i)=>{
    band.className='bk-sheet bk-band'
    band.style.cssText='position:absolute;top:0;width:19px;height:300%;transform-origin:0 0;background:linear-gradient(90deg,'+shades[i]+','+shades[i+1]+');pointer-events:none'
  })
  function draw(p:number,lift:number){
    const wave=Math.sin(p*Math.PI)
    const angle=wave*Math.min(.34,Math.max(-.34,lift))
    const nx=(forward?1:-1)*Math.cos(angle),ny=Math.sin(angle)
    // Signed distance from the crease in the original page's coordinates.
    const c=nx*(forward?w*(1-p):w*p)+ny*h*.62
    const edge=(y:number,d:number)=>(c+d-ny*y)/nx
    const radius=Math.min(52,w*.115)*wave
    const lip=radius*.36
    const x0= edge(0,-lip),x1=edge(h,-lip)
    const limit=forward?0:w
    front.style.clipPath='polygon('+limit+'px 0,'+x0+'px 0,'+x1+'px 100%,'+limit+'px 100%)'
    const shift=2*(nx*w-c)+lip
    back.style.transform='matrix('+[-1+2*nx*nx,2*nx*ny,-2*nx*ny,1-2*ny*ny,w-nx*shift,-ny*shift].join(',')+')'
    const sideX=forward?0:w
    back.style.clipPath='polygon('+sideX+'px 0,'+(w-edge(0,0))+'px 0,'+(w-edge(h,0))+'px 100%,'+sideX+'px 100%)'
    const tilt=Math.atan2(ny,Math.abs(nx))*(forward?1:-1)
    bevels.forEach((band,i)=>{
      band.style.transform='translateX('+(side*w+x0)+'px) rotate('+tilt+'rad) scaleX('+(forward?wave:-wave)+') translate('+((i-2)*18)+'px,-33%)'
    })
  }
  return {draw,remove:()=>stage.remove()}
}
