import {useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {getPaperSettings,paperSound} from '../../utils/bookSound'

type Phase='opening'|'closing'|null
function motionEnabled(){
  const prefs=getPaperSettings()
  return document.documentElement.dataset.motionOff!=='true' && prefs.covers!==false && prefs.effect!=='none' && !matchMedia('(prefers-reduced-motion: reduce)').matches
}

// The shelf and reader coexist only during the handoff. All measurements are
// taken after restoring the shelf scroll position, before the first paint.
export function useBookTransition(grid:RefObject<HTMLDivElement|null>){
  const [opened,setOpened]=useState('')
  const [phase,setPhase]=useState<Phase>(null)
  const scroll=useRef(0)
  function enter(id:string){
    scroll.current=grid.current?.parentElement?.scrollTop??0
    paperSound('open')
    setOpened(id)
    setPhase(motionEnabled()?'opening':null)
  }
  function leave(){
    if(phase==='closing')return
    if(motionEnabled())setPhase('closing')
    else {paperSound('close');setPhase(null);setOpened('')}
  }
  useLayoutEffect(()=>{
    const shelf=grid.current?.parentElement
    if(!shelf)return
    shelf.scrollTop=scroll.current
    if(!phase)return
    const closing=phase==='closing'
    const finish=()=>{setPhase(null);if(closing)setOpened('')}
    const panel=shelf.parentElement?.querySelector<HTMLElement>('.bk-page')
    const leaf=panel?.querySelector<HTMLElement>('.bk-leaf')
    const cover=leaf?.querySelector<HTMLElement>('.bk-board')
    const slot=shelf.querySelector<HTMLElement>('.bk-return-slot')
    if(!panel||!leaf||!cover||!slot){finish();return}

    const view=panel.getBoundingClientRect()
    const paper=leaf.getBoundingClientRect()
    let rect=slot.getBoundingClientRect()
    if(closing && (rect.top<view.top||rect.bottom>view.bottom)){
      shelf.scrollTop+=rect.top+rect.height/2-view.top-view.height/2
      scroll.current=shelf.scrollTop
      rect=slot.getBoundingClientRect()
    }
    if(!paper.width||!paper.height||!rect.width||!rect.height){finish();return}
    const duration=750/(getPaperSettings().speed??1.5)
    const timeline:Animation[]=[]
    const play=(node:Element,frames:Keyframe[])=>{
      const animation=node.animate(frames,{duration,fill:'both',direction:closing?'normal':'reverse'})
      timeline.push(animation)
      return animation
    }
    const shade=shelf.parentElement?.querySelector('.bk-shelf-dim')
    if(shade)play(shade,[{opacity:0},{offset:.3,opacity:1},{offset:.69,opacity:1},{opacity:0}])
    const ease='cubic-bezier(.28,.06,.2,1)'
    const move=(x:number,y:number,sx=1,sy=sx)=>'translate3d('+x+'px,'+y+'px,0) scale('+sx+','+sy+')'
    const w=view.width,h=view.height
    const sy=Math.min(.91,w*.47*rect.height/(rect.width*h))
    const sx=sy*h*rect.width/rect.height/(w/2)
    // The closed book occupies the right half of the original spread.
    const centre=move(w/2-w*.75*sx,h*(1-sy)/2,sx,sy)
    const dock=move(rect.left-view.left-rect.width,rect.top-view.top,rect.width*2/w,rect.height/h)
    const outer=play(panel,[
      {offset:0,transform:move(0,0),clipPath:'inset(0 0 0 0)'},
      {offset:.16,transform:move(0,0),clipPath:'inset(0 0 0 0)',easing:'ease-in'},
      {offset:.39,transform:move(-w*.14,0,.96,.96),clipPath:'inset(0 0 0 50%)',easing:'ease-out'},
      {offset:.6,transform:centre,clipPath:'inset(0 0 0 50%)',easing:ease},
      {offset:1,transform:dock,clipPath:'inset(0 0 0 50%)'}
    ])
    const expand=move(view.left-paper.left,view.top-paper.top,w/paper.width,h/paper.height)
    play(leaf,[{offset:0,transform:move(0,0)},{offset:.16,transform:expand},{offset:1,transform:expand}])
    // The spread, ink, contents and pager are already hidden during this
    // handoff. Only the visible toolbar needs a fade. In particular, never
    // animate the continuous article or its opposite face as separate layers.
    for(const el of panel.querySelectorAll(':scope > :is(header,.bk-find,.bk-options)')){
      play(el,[{offset:0,opacity:1},{offset:.13,opacity:0},{offset:1,opacity:0}])
    }
    // Render the actual jacket at shelf size so its type and texture align
    // exactly with the underlying button on the last frame.
    const jacket=cover.firstElementChild as HTMLElement
    jacket.style.transform=move(0,0,paper.width/2/rect.width,paper.height/rect.height)
    // Close the jacket while the left leaf folds. Once the panel clips to
    // its right half (.39), the jacket and that half must have equal widths.
    play(cover,[{offset:0,transform:'rotateY(-90deg)'},{offset:.16,transform:'rotateY(-90deg)',easing:'ease-out'},
      {offset:.39,transform:'rotateY(0deg)'},{offset:1,transform:'rotateY(0deg)'}])
    const timer=closing?window.setTimeout(()=>paperSound('close'),Math.max(0,duration*.58-100)):0
    outer.onfinish=finish
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    reduced.addEventListener('change',finish)
    window.addEventListener('resize',finish)
    if(!closing)window.addEventListener('pointerdown',finish,true)
    return ()=>{
      clearTimeout(timer)
      outer.onfinish=null
      timeline.forEach(a=>a.cancel())
      reduced.removeEventListener('change',finish)
      window.removeEventListener('resize',finish)
      window.removeEventListener('pointerdown',finish,true)
    }
  },[opened,phase,grid])
  return {opened,phase,enter,leave}
}
