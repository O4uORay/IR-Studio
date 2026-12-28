import {brushPoint,maskCanvas,type LayerMask} from './penPath.ts'
import {refineEdges,type RefineOptions} from './refineKernel.ts'

export type Region={x:number;y:number;w:number;h:number}
export type EdgeStep=RefineOptions & {after:number;region?:Region}
export type EdgeFrame={seed:HTMLCanvasElement;rgb:HTMLCanvasElement;after:number;changed:number}
export type EdgeProgress=(n:number)=>void

export function validSteps(mask:LayerMask){
 const steps=mask.refinements
 if(steps===undefined)return true
 if(!Array.isArray(steps)||steps.length>24)return false
 return steps.every((s,i)=>{
   if(!s||!['smart','hair','clean','defringe'].includes(s.mode)||!['all','selection','edits'].includes(s.scope)||
      !Number.isInteger(s.after)||s.after<(i?steps[i-1].after:0)||s.after>(mask.strokes?.length??0)||
      s.scope==='edits'&&!s.after||![s.preserveSoft,s.protectHide,s.protectKeep].every(x=>typeof x==='boolean')||
      !Number.isFinite(s.strength)||s.strength<0||s.strength>100)return false
   if(s.scope!=='selection')return true
   const r=s.region
   return !!r&&[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.x+r.w<=1.000001&&r.y+r.h<=1.000001
 })
}

// An edge step stores parameters at its position in the brush history. Keep
// the immutable AI seed, vector strokes and full resolution out of undo bitmaps.
export function remainingMask(mask:LayerMask,frame?:EdgeFrame):LayerMask{
 return frame?{...mask,path:[],feather:0,strokes:mask.strokes?.slice(frame.after)}:mask
}
function makeCanvas(w:number,h:number){
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 return canvas
}
function sampleBackdrop(source:HTMLImageElement,seed:HTMLCanvasElement,w:number,h:number){
 const cols=Math.ceil(w/16),rows=Math.ceil(h/16),c=makeCanvas(cols,rows)
 try{
  const g=c.getContext('2d',{willReadFrequently:true})!
  g.imageSmoothingEnabled=false
  g.drawImage(source,0,0,w/16,h/16)
  const rgb=g.getImageData(0,0,cols,rows).data
  g.clearRect(0,0,cols,rows)
  g.drawImage(seed,0,0,w/16,h/16)
  const a=g.getImageData(0,0,cols,rows).data
  for(let i=3;i<a.length;i+=4)if(a[i]>5||rgb[i]!==255)rgb[i]=0
  return {w:cols,h:rows,rgba:rgb}
 }finally{free(c)}
}
function free(c:HTMLCanvasElement){c.width=c.height=0}
const cache=new WeakMap<EdgeStep,{seed:HTMLCanvasElement;source:HTMLImageElement;mask:LayerMask;frame:WeakRef<EdgeFrame>}>()
function cached(seed:HTMLCanvasElement,source:HTMLImageElement,mask:LayerMask,i:number){
 const entry=cache.get(mask.refinements![i])
 if(!entry||entry.source!==source||entry.seed!==seed)return
 const prev=entry.mask
 if(prev.path!==mask.path||prev.invert!==mask.invert||prev.feather!==mask.feather||
    prev.refinements!.slice(0,i).some((s,j)=>s!==mask.refinements![j]))return
 return entry.frame.deref()
}

// WebView2 disallows workers in the embedded document. Bound scratch reads to
// individual, overlapping tiles and yield to input between slices. Never read
// pixels back from an output tile while producing its neighbour.
export async function buildEdgeFrame(seed:HTMLCanvasElement,source:HTMLImageElement,mask:LayerMask,
 signal?:AbortSignal,progress?:EdgeProgress):Promise<EdgeFrame|undefined>{
 const steps=mask.refinements
 if(!steps?.length)return
 if(!validSteps(mask))throw Error('精修参数无效或已达 24 次，请撤销上一步再试。')
 const w=source.naturalWidth,h=source.naturalHeight,side=256,overlap=16,tile=side+2*overlap
 if(!w||!h||w*h>33554432||Math.max(w,h)>8192)throw Error('图片超过精修尺寸上限')
 signal?.throwIfAborted()
 let frame:EdgeFrame|undefined,first=steps.length
 while(first>0 && !(frame=cached(seed,source,mask,first-1)))first--
 if(first===steps.length)return frame
 const marks=makeCanvas(steps.at(-1)!.after?w:1,steps.at(-1)!.after?h:1),pen=marks.getContext('2d',{willReadFrequently:true})!
 const background=steps.some(s=>s.mode==='hair')?sampleBackdrop(source,seed,w,h):undefined
 const strokes=mask.strokes??[]
 let marked=0,lastYield=performance.now()
 try{
  for(let si=first;si<steps.length;si++){
   signal?.throwIfAborted()
   const step=steps[si]
   const current=remainingMask({...mask,strokes:strokes.slice(0,step.after)},frame)
   const alpha=maskCanvas(current,w,h,frame?.seed??seed)
   const actx=alpha.getContext('2d')!
   const final=makeCanvas(w,h),color=makeCanvas(w,h)
   const out=final.getContext('2d')!,rgb=color.getContext('2d',{willReadFrequently:true})!
   const prev=frame?.rgb??source
   // Use an independent input surface for this pass, including prior colour corrections.
   const src=makeCanvas(Math.min(w,tile),Math.min(h,tile)),read=src.getContext('2d',{willReadFrequently:true})!
   let ok=false
   try{
    for(;marked<step.after;marked++){
     const s=strokes[marked],tint=s.show!==mask.invert?'#f00':'#00f'
     for(let j=0;j<s.points.length;j++)brushPoint(pen,s,w,h,j,tint)
    }
    let changed=0
    const nx=Math.ceil(w/side),ny=Math.ceil(h/side)
    for(let y=0;y<h;y+=side)for(let x=0;x<w;x+=side){
     signal?.throwIfAborted()
     const l=Math.max(0,x-overlap),top=Math.max(0,y-overlap)
     const tw=Math.min(w,x+side+overlap)-l,th=Math.min(h,y+side+overlap)-top,n=tw*th
     read.clearRect(0,0,tw,th)
     read.drawImage(prev,l,top,tw,th,0,0,tw,th)
     const image=read.getImageData(0,0,tw,th),matte=actx.getImageData(l,top,tw,th)
     const penData=marked?pen.getImageData(l,top,tw,th).data:undefined
     const a=new Uint8ClampedArray(n),tags=new Uint8ClampedArray(n)
     const r=step.scope==='selection'?step.region:undefined
     const area=r?new Uint8ClampedArray(n):undefined
     let touches=step.scope==='all'
     for(let k=0;k<n;k++){
      const p=k*4
      a[k]=matte.data[p+3]
      if(penData&&penData[p+3]){
       tags[k]=(penData[p]>=penData[p+2]?1:2)+(penData[p+3]>=210?0:2)
       if(step.scope==='edits')touches=true
      }
      if(r&&area){
       const px=(l+k%tw+.5)/w,py=(top+Math.floor(k/tw)+.5)/h
       if(px>=r.x&&px<r.x+r.w&&py>=r.y&&py<r.y+r.h){area[k]=255;touches=true}
      }
     }
     if(touches){
      const next=refineEdges(tw,th,image.data,a,tags,area,step,background?{...background,x:l,y:top}:undefined)
      for(let yy=y-top;yy<Math.min(y+side,h)-top;yy++)for(let xx=x-l;xx<Math.min(x+side,w)-l;xx++){
       const k=yy*tw+xx,p=k*4
       if(area&&!area[k])continue
       if((tags[k]===1&&step.protectKeep)||(tags[k]===2&&step.protectHide))continue
       if(next.alpha[k]!==matte.data[p+3]||next.rgb[p]!==image.data[p]||next.rgb[p+1]!==image.data[p+1]||next.rgb[p+2]!==image.data[p+2])changed++
       matte.data[p]=matte.data[p+1]=matte.data[p+2]=255
       matte.data[p+3]=next.alpha[k]
       image.data[p]=next.rgb[p];image.data[p+1]=next.rgb[p+1];image.data[p+2]=next.rgb[p+2]
      }
     }
     out.putImageData(matte,l,top,x-l,y-top,Math.min(side,w-x),Math.min(side,h-y))
     rgb.putImageData(image,l,top,x-l,y-top,Math.min(side,w-x),Math.min(side,h-y))
     if(performance.now()-lastYield>12){
      progress?.(((si-first)+(Math.floor(y/side)*nx+x/side+1)/(nx*ny))/(steps.length-first))
      await new Promise<void>(resolve=>setTimeout(resolve,0))
      lastYield=performance.now()
     }
    }
    signal?.throwIfAborted()
    if(mask.invert){
     out.globalCompositeOperation='source-out';out.fillStyle='white';out.fillRect(0,0,w,h);out.globalCompositeOperation='source-over'
    }
    frame={seed:final,rgb:color,after:step.after,changed}
    cache.set(step,{seed,source,mask,frame:new WeakRef(frame)})
    ok=true
   }finally{
    free(alpha);free(src)
    if(!ok){free(final);free(color)}
   }
  }
  return frame
 }finally{free(marks)}
}
