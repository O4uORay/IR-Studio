import {useLayoutEffect,type RefObject} from 'react'

// Resize the wrapper, never the underlying file or its zoom transform.
export function useImageFit(ref:RefObject<HTMLImageElement|null>,active:boolean,width?:number,height?:number,identity?:string){
 useLayoutEffect(()=>{
   const image=ref.current,box=image?.parentElement,frame=box?.parentElement
   if(!active||!image||!box||!frame)return
   const fit=()=>{
     const w=width||image.naturalWidth,h=height||image.naturalHeight
     if(!w||!h)return
     const factor=Math.min(1,frame.clientWidth/w,frame.clientHeight/h)
     box.style.width=w*factor+'px'
     box.style.height=h*factor+'px'
     box.dataset.fit='true'
   }
   const observer=new ResizeObserver(fit)
   observer.observe(frame)
   image.addEventListener('load',fit)
   fit()
   return ()=>{observer.disconnect();image.removeEventListener('load',fit)}
 },[active,width,height,ref,identity])
}
