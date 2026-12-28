import {useLayoutEffect,useRef,useState} from 'react'
import {centeredRow,mediaRows} from './mediaRows'

export function useMediaRows(open:boolean,count:number,index:number,stride:number,gap=0,overscan=8){
  const ref=useRef<HTMLDivElement>(null)
  const [height,resize]=useState(560)
  const [scrollTop,scroll]=useState(()=>centeredRow(index,count,height,stride,gap))
  useLayoutEffect(()=>{
    const node=ref.current
    if(!open||!node)return
    const h=node.clientHeight||560
    resize(h)
    const target=centeredRow(index,count,h,stride,gap)
    node.scrollTop=target
    scroll(target)
    if(typeof ResizeObserver==='undefined')return
    const observer=new ResizeObserver(()=>{if(node.clientHeight>0)resize(node.clientHeight)})
    observer.observe(node)
    return ()=>observer.disconnect()
  },[open,count,index,stride,gap])
  return {ref,scroll,...mediaRows(count,scrollTop,height,stride,overscan)}
}
