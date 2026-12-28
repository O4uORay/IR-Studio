import {useLayoutEffect,useRef,useState} from 'react'
import {Check,ChevronRight,ChevronLeft} from 'lucide-react'

export type PlayerItem={name:string;run?:()=>void;items?:PlayerItem[];disabled?:boolean;active?:boolean;shortcut?:string}
export type MenuPoint={x:number;y:number;devices?:boolean}

export function PlayerMenu({point,items,close}:{point:MenuPoint;items:PlayerItem[];close:()=>void}){
  const [index,choose]=useState(-1)
  const panel=useRef<HTMLDivElement>(null)
  const current=items[index]
  const compact=innerWidth<525
  useLayoutEffect(()=>{
    const menu=panel.current!
    const fit=(x:number,w:number,available:number)=>Math.max(5,Math.min(x,available-w-5))
    const left=fit(point.x,menu.offsetWidth,innerWidth)
    const top=fit(point.y,menu.offsetHeight,innerHeight)
    menu.style.left=left+'px'
    menu.style.top=top+'px'
    const sub=menu.querySelector<HTMLElement>('.iv-submenu')
    if(sub){
      const row=menu.querySelector('[aria-expanded=true]')!
      const right=left+menu.offsetWidth
      sub.style.left=fit(right+sub.offsetWidth+5>innerWidth?left-sub.offsetWidth+2:right-2,sub.offsetWidth,innerWidth)+'px'
      sub.style.top=fit(row.getBoundingClientRect().top-5,sub.offsetHeight,innerHeight)+'px'
    }
  },[point,index,items.length])
  useLayoutEffect(()=>{
    const outside=(e:PointerEvent)=>{if(!panel.current?.contains(e.target as Node)&&!(e.target as Element).closest('[data-video-more],[data-output-select]'))close()}
    window.addEventListener('pointerdown',outside,true)
    window.addEventListener('resize',close)
    return ()=>{window.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',close)}
  },[close])
  function rows(list:PlayerItem[],main:boolean){
    return list.map((item,i)=><button key={item.name+i} role="menuitem" disabled={item.disabled} title={item.name}
      aria-expanded={item.items?index===i:undefined}
      onPointerEnter={main&&!compact?()=>choose(item.items?i:-1):undefined}
      onClick={()=>{
        if(item.items){choose(i);return}
        close()
        item.run?.()
      }}>
      {item.active&&<Check size={13}/>}<span>{item.name}</span>
      {item.items?<ChevronRight size={14}/>:item.shortcut&&<small>{item.shortcut}</small>}
    </button>)
  }
  return <div role="menu" className="iv-menu" ref={panel} onClick={e=>e.stopPropagation()} onContextMenu={e=>e.preventDefault()}>
    {compact&&current?<><button onClick={()=>choose(-1)}><ChevronLeft size={14}/>{current.name}</button>{rows(current.items!,false)}</>
      :<>{rows(items,true)}{current?.items&&<div className="iv-submenu" role="menu">{rows(current.items,false)}</div>}</>}
  </div>
}
