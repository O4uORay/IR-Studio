import {drawPixelBlend,isPixelBlend,type ArtBlend} from './artBlend.ts'
import {imageByKey} from './creativeImages.ts'
import {findRaster,storeRaster} from './artRasterCache'
import {siblings,complex,affected,selectedIds} from './artTree'
import {transformLayer} from './artGeometry'
import {drawFill,type Fill,type blends} from './artFill'
import {erase,type Matrix} from './artGeometry'
import type {BookPageStroke} from './notebookBookshelfModel'
import {drawStrokeToCanvas} from './sketchCanvasRenderer'
export type Mask={key:string,mask:string,spacing:number}
export type Style={mode:'grain'|'dry'|'wash';strength:number;tip?:string;texture?:string}
export type Stroke=BookPageStroke & {atop?:boolean;fill?:Fill;style?:Style;cut?:boolean;segmentCut?:true;affine?:Matrix}
export type Raster={key:string;affine?:Matrix;prism?:{baseKey:string;recipe:import('./imageEditing').ImageRecipe}}
export type Layer={raster?:Raster;parent?:string;group?:boolean;pass?:boolean;clip?:boolean;alphaLock?:boolean;tag?:string;id:string;name:string;visible:boolean;locked:boolean;opacity:number;blend?:keyof typeof blends;strokes:Stroke[];parts?:Layer[]}
export type Stack={selection?:string[];layers:Layer[];active:string;assets:Record<string,Mask>}
export const uid=()=>crypto.randomUUID()
export const layer=(name:string,strokes:Stroke[]=[]):Layer=>({id:uid(),name,visible:true,locked:false,opacity:100,strokes})
export function initialStack(strokes:Stroke[]):Stack{
 const first=layer('图层 1',strokes)
 return {layers:[first],active:first.id,assets:{}}
}
export const selected=(p:Stack)=>p.layers.find(l=>l.id===p.active)??p.layers[0]
export const allStrokes=(l:Layer):Stroke[]=>l.parts?[...l.parts.flatMap(allStrokes),...l.strokes]:l.strokes
export const omit=(l:Layer,ids:Set<string>):Layer=>({...l,strokes:l.strokes.filter(s=>!ids.has(s.id)),parts:l.parts?.map(x=>omit(x,ids))})
const masks=new WeakMap<Mask,Uint8Array>()
function bytes(a?:Mask){
 if(!a)return
 let m=masks.get(a)
 if(!m){m=Uint8Array.from(atob(a.mask),ch=>ch.charCodeAt(0));masks.set(a,m)}
 return m
}
function surface(w:number,h:number){
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 const g=canvas.getContext('2d',{willReadFrequently:true})
 if(!g)throw Error('画布内存不足')
 return g
}
// Stroke-local, deterministic grain. The page stores only masks actually used by this drawing.
export function paint(g:CanvasRenderingContext2D,s:Stroke,assets:Stack['assets'],vb:number,w=g.canvas.width,h=g.canvas.height,W=w,H=h){
 g.save()
 try{
   if(s.affine){
     const [a,b,c,d,e,f]=s.affine
     g.scale(w/W,h/H);g.transform(a,b,c,d,e,f);g.scale(W/w,H/h)
   }
   if(s.fill)return drawFill(g,s.fill,s.color,w,h)
   if(s.cut)return erase(g,s,w,h)
   renderInk(g,s,assets,vb,w,h)
 }finally{g.restore()}
}
function renderInk(g:CanvasRenderingContext2D,s:Stroke,assets:Stack['assets'],vb:number,w:number,h:number){
 if(!s.style)return drawStrokeToCanvas(g,s,w,h,vb)
 const {mode,strength,tip,texture}=s.style
 const shape=tip?assets[tip]:undefined
 const a=bytes(shape),b=bytes(texture?assets[texture]:undefined)
 const stamp=surface(64,64)
 const im=stamp.createImageData(64,64)
 const rgb=parseInt(s.color.slice(1),16)
 let seed=245
 for(let i=0;i<4096;i++){
   const x=i%64,y=i>>6,r=Math.hypot(x-31.5,y-31.5)/32
   seed=(seed*16807)%2147483647
   const n=seed/2147483647
   const grain=mode==='dry'?((x*37%19)<8?.08:.86):mode==='wash'?.16+.76*Math.pow(r,4):n>.51?.94:.09
   const alpha=a?a[i]/255:Math.max(0,Math.min(1,(1-r)*10))
   const textureValue=b?Math.min(1,Math.max(.02,(b[i]/255-.5)*2+.52)):grain
   im.data.set([rgb>>16,(rgb>>8)&255,rgb&255,255*alpha*(1-strength+strength*textureValue)*(mode==='wash'?.32:.72)],4*i)
 }
 stamp.putImageData(im,0,0)
 g.save()
 g.globalAlpha=s.opacity??1
 const diameter=Math.max(1,(s.size||6)*w/1000)
 const step=Math.max(.7,diameter*(shape?.spacing??(mode==='dry'?9:23))/100)
 let prev=s.points[0],carry=0
 for(const p of s.points){
   const dx=(p[0]-prev[0])*w,dy=(p[1]-prev[1])*h,len=Math.hypot(dx,dy)
   for(;carry<=len;carry+=step){
     const k=len?carry/len:1
     const v=prev[2]+(p[2]-prev[2])*k
     const d=diameter*(.22+.99*(s.curve==='soft'?Math.sqrt(v):s.curve==='hard'?v*v:v))
     g.drawImage(stamp.canvas,prev[0]*w+dx*k-d/2,prev[1]*h+dy*k-d/2,d,d)
   }
   carry-=len;prev=p
 }
 g.restore()
}
export function composite(ctx:CanvasRenderingContext2D,stack:Stack,vb:number,hide?:ReadonlySet<string>,W=ctx.canvas.width,H=ctx.canvas.height,w=ctx.canvas.width,h=ctx.canvas.height,override?:HTMLCanvasElement,offsetX=0,offsetY=0){
 ctx.save();ctx.resetTransform();ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);ctx.restore()
 function blank(target:CanvasRenderingContext2D){
   const g=surface(target.canvas.width,target.canvas.height)
   g.setTransform(target.getTransform())
   return g
 }
 function place(target:CanvasRenderingContext2D,c:HTMLCanvasElement,mode:ArtBlend|GlobalCompositeOperation='source-over',alpha=1,sx=0,sy=0){
   if(isPixelBlend(mode))return drawPixelBlend(target,c,mode,alpha,0,0,target.canvas.width,target.canvas.height,sx,sy)
   target.save();target.resetTransform();target.globalAlpha=alpha;target.globalCompositeOperation=mode
   target.drawImage(c,-sx,-sy);target.restore()
 }
 function draw(target:CanvasRenderingContext2D,l:Layer,erasing=false){
   if(!l.visible||!l.opacity)return
   if(l.id===stack.active&&override){
     return place(target,override,l.blend,l.opacity/100,offsetX,offsetY)
   }
   if(l.group){
     if(l.pass&&!l.blend&&l.opacity===100)sequence(target,siblings(stack.layers,l.id))
     else{
       const buf=blank(target)
       sequence(buf,siblings(stack.layers,l.id))
       place(target,buf.canvas,l.blend,l.opacity/100)
       buf.canvas.width=0
     }
     return
   }
   if(!l.raster&&!l.strokes.length&&!l.parts?.length){
     // A completely empty stencil still masks the entire backdrop.
     if(l.blend==='stencil-alpha'||l.blend==='stencil-luma'){
       target.save();target.resetTransform();target.globalCompositeOperation='destination-out'
       target.globalAlpha=l.opacity/100;target.fillStyle='#000'
       target.fillRect(0,0,target.canvas.width,target.canvas.height);target.restore()
     }
     return
   }
   // Draw a 100% merged group directly, preserving its child compositing order.
   const isolate=l.strokes.some(s=>s.atop)||!!l.blend || l.strokes.some(s=>s.cut) || l.opacity!==100 || (l.strokes.some(s=>s.tool==="marker") && (stack.layers.length>1||!!l.parts||l!==stack.layers[0]))
   const active=erasing||l.id===stack.active
   const matrix=target.getTransform()
   const cacheable=isolate&&!l.raster&&!hide?.size&&!erasing&&w*h<=12582912&&
     (l.strokes.some(s=>s.cut||s.atop)||l.strokes.length>=32)&&
     (override||matrix.isIdentity&&ctx.canvas.width===w&&ctx.canvas.height===h)
   const size=cacheable?[w,h,W,H,vb].join('/'):''
   const prior=cacheable?findRaster(l,size,stack.assets):undefined
   // A gesture tile may read a full raster, but must never replace one.
   if(prior&&prior.strokes.length===l.strokes.length){
     return place(target,prior.image,l.blend,l.opacity/100,offsetX,offsetY)
   }
   const g=isolate?surface(ctx.canvas.width,ctx.canvas.height):target
   if(isolate)g.setTransform(matrix)
   if(prior)g.drawImage(prior.image,0,0)
   else {
     if(l.raster){
       const image=imageByKey(l.raster.key)
       if(!image)throw Error('图片图层资源尚未载入')
       g.save();g.scale(w/W,h/H)
       if(l.raster.affine)g.transform(...l.raster.affine)
       const fit=Math.min(W/image.naturalWidth,H/image.naturalHeight)
       const iw=image.naturalWidth*fit,ih=image.naturalHeight*fit
       g.drawImage(image,(W-iw)/2,(H-ih)/2,iw,ih)
       g.restore()
     }
     for(const child of l.parts??[])draw(g,child,active)
   }
   for(let index=prior?.strokes.length??0;index<l.strokes.length;index++){
     const s=l.strokes[index]
     if(active&&hide?.has(s.id))continue
     if(s.atop){
       const buf=blank(g)
       paint(buf,s,stack.assets,vb,w,h,W,H)
       // Preserve the destination alpha byte exactly, including partial coverage.
       // Only read the stroke bounds for untransformed brush strokes.
       let x=0,y=0,r=g.canvas.width,b=g.canvas.height
       if(!s.fill&&!s.affine&&g.getTransform().isIdentity&&s.points.length){
         const pad=Math.ceil(s.size*w/1000*3)+6
         let left=r,top=b,right=0,bottom=0
         for(const p of s.points){
           left=Math.min(left,p[0]*w);right=Math.max(right,p[0]*w)
           top=Math.min(top,p[1]*h);bottom=Math.max(bottom,p[1]*h)
         }
         x=Math.max(0,Math.floor(left)-pad);y=Math.max(0,Math.floor(top)-pad)
         r=Math.min(r,Math.ceil(right)+pad);b=Math.min(b,Math.ceil(bottom)+pad)
       }
       if(r>x&&b>y){
         const dst=g.getImageData(x,y,r-x,b-y),src=buf.getImageData(x,y,r-x,b-y).data
         const d=dst.data
         for(let j=0;j<d.length;j+=4){
           const alpha=src[j+3]
           if(!d[j+3]||!alpha)continue
           for(let k=j;k<j+3;k++)d[k]=(src[k]*alpha+d[k]*(255-alpha))/255
         }
         g.putImageData(dst,x,y)
       }
       buf.canvas.width=0
     }else paint(g,s,stack.assets,vb,w,h,W,H)
   }
   if(isolate){
     place(target,g.canvas,l.blend,l.opacity/100)
     if(cacheable&&!override)storeRaster(l,size,stack.assets,g.canvas)
     else g.canvas.width=0
   }
 }
 // A clipping chain takes its alpha exactly once from the unmodified base.
 function sequence(target:CanvasRenderingContext2D,list:Layer[]){
   for(let i=0;i<list.length;i++){
     const base=list[i]
     if(base.clip)continue
     if(!list[i+1]?.clip){draw(target,base);continue}
     let end=i+1
     while(list[end]?.clip)end++
     if(base.visible&&base.opacity){
       const mask=blank(target)
       draw(mask,{...base,opacity:100,blend:undefined,pass:false})
       if(list.slice(i+1,end).every(l=>!l.blend)){
         for(let j=i+1;j<end;j++){
           const overlay=blank(target)
           draw(overlay,list[j])
           place(mask,overlay.canvas,'source-atop')
           overlay.canvas.width=0
         }
         place(target,mask.canvas,base.blend,base.opacity/100)
         mask.canvas.width=0;i=end-1;continue
       }
       const color=blank(target)
       // Unassociate the base RGB before blending, including semi-transparent edges.
       const pixels=mask.getImageData(0,0,mask.canvas.width,mask.canvas.height)
       for(let a=3;a<pixels.data.length;a+=4)pixels.data[a]=255
       color.putImageData(pixels,0,0)
       for(let j=i+1;j<end;j++)draw(color,list[j])
       place(color,mask.canvas,'destination-in')
       place(target,color.canvas,base.blend,base.opacity/100)
       mask.canvas.width=color.canvas.width=0
     }
     i=end-1
   }
 }
 sequence(ctx,siblings(stack.layers))
}
export function exportDocument(
  page: Stack,
  w: number,
  h: number,
  paper: string,
  vb: number,
  adjustments?: readonly AnyEffectNode[]
) {
  if (w * h > 12582912 || Math.max(w, h) > 8192) throw Error('超出安全画布大小')
  const g = surface(w, h)
  try {
    composite(g, page, vb)
    if (paper && paper !== 'transparent') {
      g.globalCompositeOperation = 'destination-over'
      g.fillStyle = paper
      g.fillRect(0, 0, w, h)
      g.globalCompositeOperation = 'source-over'
    }
    const activeAdj = adjustments?.filter(n => n.enabled && n.strength > 0) ?? []
    if (activeAdj.length > 0) {
      const img = g.getImageData(0, 0, w, h)
      const processed = runCpuEffectChain(img.data, w, h, activeAdj)
      g.putImageData(new ImageData(new Uint8ClampedArray(processed.buffer as ArrayBuffer), w, h), 0, 0)
    }
    const url = g.canvas.toDataURL('image/png')
    if (!url.startsWith('data:image/png,') && !url.startsWith('data:image/png;')) throw Error('PNG 编码失败')
    return url.split(',')[1]
  } finally {
    g.canvas.width = 0
  }
}

// Backdrop-dependent layers must see the newly edited pixels, in order.

import { runCpuEffectChain } from './imageCpuPipeline'
import type { AnyEffectNode } from './imageEffects'
function upper(page:Stack,i:number,w:number,h:number,W:number,H:number,vb:number){
 const layers=page.layers.slice(i+1).filter(l=>l.visible&&l.opacity)
 const groups:Layer[][]=[]
 for(const l of layers){
   const prev=groups.at(-1)
   if(!l.blend&&prev&&!prev[0].blend)prev.push(l)
   else groups.push([l])
 }
 const buffers=new Map<Layer[],HTMLCanvasElement>()
 const limit=Math.max(1,Math.floor(33554432/(w*h)))
 function render(group:Layer[]){
   const g=surface(w,h)
   const l=group[0]
   // Pixel modes apply opacity at blend time, especially when a stencil hides
   // everything outside the source shape.
   const layers=l.blend?[{...l,blend:undefined,opacity:isPixelBlend(l.blend)?100:l.opacity}]:group
   composite(g,{...page,layers},vb,undefined,W,H)
   return g.canvas
 }
 for(const group of groups.slice(0,limit))buffers.set(group,render(group))
 return {draw(ctx:CanvasRenderingContext2D,x=0,y=0,dx=w,dy=h){
   ctx.save()
   for(const group of groups){
     const c=buffers.get(group)??render(group)
     const mode=group[0].blend
     if(isPixelBlend(mode))drawPixelBlend(ctx,c,mode,group[0].opacity/100,x,y,dx,dy)
     else{
       ctx.globalCompositeOperation=mode??'source-over'
       ctx.drawImage(c,x,y,dx,dy,x,y,dx,dy)
     }
     if(!buffers.has(group))c.width=0
   }
   ctx.restore()
 },dispose(){for(const c of buffers.values())c.width=0;buffers.clear()}}
}
// Work buffers live for one gesture only. Nothing rasterized enters undo or storage.
export function preview(ctx:CanvasRenderingContext2D,page:Stack,W:number,H:number,vb:number){
 const l=selected(page),i=page.layers.indexOf(l),w=ctx.canvas.width,h=ctx.canvas.height
 const chosen=affected(page.layers,selectedIds(page))
 const custom=complex(page.layers)||chosen.length>1
 function slice(layers:Layer[]){
   if(!layers.length)return
   const g=surface(w,h)
   composite(g,{...page,layers},vb,undefined,W,H)
   return g.canvas
 }
 let x=0,y=0,right=W,bottom=H
 {
   x=y=Infinity;right=bottom=-Infinity
   function includeRaster(layer:Layer){
     if(layer.raster){
       const matrix=new DOMMatrix(layer.raster.affine)
       for(const [px,py] of [[0,0],[W,0],[W,H],[0,H]]){
         const p=matrix.transformPoint({x:px,y:py})
         x=Math.min(x,p.x);y=Math.min(y,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y)
       }
     }
     layer.parts?.forEach(includeRaster)
   }
   chosen.forEach(includeRaster)
   for(const s of chosen.flatMap(allStrokes)){
     if(s.cut)continue
     const m=new DOMMatrix(s.affine),r=s.size*W/1000+3
     for(const p of s.points){
       const {x:a,y:b}=m.transformPoint({x:p[0]*W,y:p[1]*H})
       const rx=r*(Math.abs(m.a)+Math.abs(m.c)),ry=r*(Math.abs(m.b)+Math.abs(m.d))
       x=Math.min(x,a-rx);y=Math.min(y,b-ry);right=Math.max(right,a+rx);bottom=Math.max(bottom,b+ry)
     }
   }
   if(!Number.isFinite(x))return
 }
 const k=Math.min(1,3200/Math.max(right-x,bottom-y))
 const ink=surface(Math.ceil((right-x)*k),Math.ceil((bottom-y)*k))
 ink.scale(k,k);ink.translate(-x,-y)
 composite(ink,{...page,layers:chosen.map(a=>({...a,visible:true,parent:undefined,clip:false,blend:undefined,opacity:100})).filter(a=>!a.group)},vb,undefined,W,H,W,H)
 const a=ink.canvas
 let box={x,y,w:W,h:H}
 {
   let min=a.width,top=a.height,max=-1,end=-1
   const pixels=ink.getImageData(0,0,a.width,a.height).data
   for(let j=0;j<a.height;j++)for(let z=0;z<a.width;z++){
     if(pixels[(j*a.width+z)*4+3]){
       min=Math.min(min,z);max=Math.max(max,z);top=Math.min(top,j);end=j
     }
   }
   if(max<0){a.width=0;return}
   box={x:x+min/k,y:y+top/k,w:(max-min+1)/k,h:(end-top+1)/k}
 }
 const mode=l.blend
 if(custom||isPixelBlend(mode)){
   a.width=0
   let request=0
   return {box,show(m=new DOMMatrix()){
     cancelAnimationFrame(request)
     request=requestAnimationFrame(()=>composite(ctx,{...page,layers:page.layers.map(a=>chosen.includes(a)?transformLayer(a,m):a)},vb,undefined,W,H))
   },dispose(){cancelAnimationFrame(request)}}
 }
 const nativeMode:GlobalCompositeOperation=mode??'source-over'
 const below=slice(page.layers.slice(0,i)),above=upper(page,i,w,h,W,H,vb)
 let raf=0
 function show(m=new DOMMatrix()){
   cancelAnimationFrame(raf)
   raf=requestAnimationFrame(()=>{
     ctx.clearRect(0,0,w,h)
     if(below)ctx.drawImage(below,0,0)
     ctx.save()
     ctx.globalAlpha=l.opacity/100
     ctx.globalCompositeOperation=nativeMode
     ctx.scale(w/W,h/H)
     ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f)
     ctx.drawImage(a,x,y,a.width/k,a.height/k)
     ctx.restore()
     above.draw(ctx)
   })
 }
 return {box,show,dispose(){
   cancelAnimationFrame(raf);a.width=0;if(below)below.width=0;above.dispose()
 }}
}


// One session per editable layer. Only the current cut is transient.
// Commit uses the same path as undo, reload and export, including self-intersections.
export function eraserSession(ctx:CanvasRenderingContext2D,page:Stack,W:number,H:number,vb:number){
 const {width:w,height:h}=ctx.canvas,l=selected(page),i=page.layers.indexOf(l)
 function render(layers:Layer[]){
   const g=surface(w,h)
   composite(g,{...page,layers},vb,undefined,W,H)
   return g.canvas
 }
 const custom=complex(page.layers)
 const pixelPass=!custom&&page.layers.slice(i).some(a=>a.visible&&a.opacity&&isPixelBlend(a.blend))
 // Normal groups can commit the exact layer bitmap. Alpha locks and clipping
 // chains retain the canonical full-origin replay for partial-coverage edges.
 const localCommit=custom&&!page.layers.some(a=>a.clip||a.alphaLock||a.strokes.some(s=>s.atop))
 const singleContent=page.layers.every(a=>a===l||a.group||!a.visible||!a.opacity)
 const reuse=!custom&&page.layers.length===1 && l.opacity===100 && !l.blend
 const ink=reuse?surface(w,h).canvas:render([{...l,clip:false,parent:undefined,blend:undefined,opacity:100}]),g=ink.getContext('2d')!
 if(reuse)g.drawImage(ctx.canvas,0,0)
 const below=!custom&&i?render(page.layers.slice(0,i)):null
 const above=upper(page,custom?page.layers.length:i,w,h,W,H,vb)
 const live=surface(w,h)
 live.drawImage(ink,0,0)
 // Keep a private immutable history for exact group/clip commits. Only the
 // pointer preview uses cropped composition; replay uses document coordinates.
 let committed={...l,strokes:l.strokes.slice()}
 function settle(s?:Stroke,assets:Stack['assets']=page.assets){
   if(!custom)return
   if(s)committed={...committed,strokes:[...committed.strokes,s]}
   page={...page,assets,layers:page.layers.map(a=>a.id===l.id?committed:a)}
   composite(ctx,page,vb,undefined,W,H)
 }
 let consumed=0
 let raf=0,stroke:Stroke|undefined
 type Area={x:number;y:number;r:number;b:number}
 let dirty:Area|undefined,total:Area|undefined,penArea:Area|undefined
 function union(a:Area|undefined,b:Area){
   return a?{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),r:Math.max(a.r,b.r),b:Math.max(a.b,b.b)}:b
 }
 function present(a:Area,source:HTMLCanvasElement){
   const {x,y}=a,dx=a.r-x,dy=a.b-y
   if(custom){
     // Bound transient mask readback to the touched rectangle while keeping
     // geometry, pressure and brush texture in document coordinates.
     if(dx<=0||dy<=0)return
     const tile=surface(dx,dy)
     tile.translate(-x,-y)
     composite(tile,page,vb,undefined,W,H,w,h,source,x,y)
     ctx.clearRect(x,y,dx,dy)
     ctx.drawImage(tile.canvas,x,y)
     tile.canvas.width=0
     return
   }
   ctx.clearRect(x,y,dx,dy)
   if(below)ctx.drawImage(below,x,y,dx,dy,x,y,dx,dy)
   if(isPixelBlend(l.blend))drawPixelBlend(ctx,source,l.blend,l.opacity/100,x,y,dx,dy)
   else{
     ctx.globalAlpha=l.opacity/100
     ctx.globalCompositeOperation=l.blend??'source-over'
     ctx.drawImage(source,x,y,dx,dy,x,y,dx,dy)
     ctx.globalAlpha=1
     ctx.globalCompositeOperation='source-over'
   }
   above.draw(ctx,x,y,dx,dy)
 }
 function flush(){
   raf=0
   if(!dirty||!stroke)return
   const a=dirty
   dirty=undefined
   // Carry the previous endpoint across batches. The preview accumulates
   // locally while ink remains the rollback source and exact replay target.
   erase(live,stroke,w,h,consumed)
   consumed=stroke.points.length
   present(a,live.canvas)
 }
 return {
   layerCanvas:ink,
   // Reuse the active-layer snapshot between B/E gestures. A preview must
   // never enter the rollback surface until the final smoothed stroke arrives.
   drawPen(s:Stroke,assets:Stack['assets'],commit:boolean){
     if(commit && reuse){
       // Same cached bitmap on all three surfaces, no full-frame copies.
       for(const dest of [g,live,ctx])paint(dest,s,assets,vb)
       return
     }
     if(custom||pixelPass){
       // Include the previous preview so smoothed ends cannot leave ghosts.
       const pad=Math.ceil(s.size*w/1000*3)+5
       let x=w,y=h,r=0,b=0
       for(const p of s.points){
         x=Math.min(x,Math.floor(p[0]*w)-pad);y=Math.min(y,Math.floor(p[1]*h)-pad)
         r=Math.max(r,Math.ceil(p[0]*w)+pad);b=Math.max(b,Math.ceil(p[1]*h)+pad)
       }
       const box=union(penArea,{x:Math.max(0,x),y:Math.max(0,y),r:Math.min(w,r),b:Math.min(h,b)})
       const dx=box.r-box.x,dy=box.b-box.y
       if(dx<=0||dy<=0)return
       if(pixelPass){
         // The cached ink and live surfaces share the full-page origin, while
         // all readbacks and compositing are confined to the changed region.
         if(commit)paint(g,s,assets,vb)
         live.clearRect(box.x,box.y,dx,dy)
         live.drawImage(ink,box.x,box.y,dx,dy,box.x,box.y,dx,dy)
         if(!commit)paint(live,s,assets,vb)
         present(box,live.canvas)
         penArea=commit?undefined:box
         return
       }
       if(commit&&localCommit&&!s.atop&&!s.affine){
         paint(g,s,assets,vb)
         live.clearRect(box.x,box.y,dx,dy)
         live.drawImage(ink,box.x,box.y,dx,dy,box.x,box.y,dx,dy)
         if(singleContent)present(box,ink)
         else composite(ctx,page,vb,undefined,W,H,w,h,ink)
         penArea=undefined
         return
       }
       // Rasterize final strokes at the same origin as document replay. Skia
       // can round a translated antialiased path differently near pressure edges.
       const tile=commit?surface(w,h):surface(dx,dy)
       if(!commit)tile.translate(-box.x,-box.y)
       paint(tile,s,assets,vb,w,h)
       live.clearRect(box.x,box.y,dx,dy)
       live.drawImage(ink,box.x,box.y,dx,dy,box.x,box.y,dx,dy)
       live.save()
       live.globalCompositeOperation=s.atop?'source-atop':'source-over'
       live.drawImage(tile.canvas,commit?0:box.x,commit?0:box.y);live.restore()
       tile.canvas.width=0
       if(!commit)present(box,live.canvas)
       penArea=commit?undefined:box
       if(commit){
         g.clearRect(box.x,box.y,dx,dy)
         g.drawImage(live.canvas,box.x,box.y,dx,dy,box.x,box.y,dx,dy)
         settle(s,assets)
       }
       return
     }
     live.clearRect(0,0,w,h)
     live.drawImage(ink,0,0)
     paint(live,s,assets,vb)
     present({x:0,y:0,r:w,b:h},live.canvas)
     if(commit){
       g.clearRect(0,0,w,h)
       g.drawImage(live.canvas,0,0)
     }
   },
   cancelPen(){
     penArea=undefined
     live.clearRect(0,0,w,h)
     live.drawImage(ink,0,0)
     if(custom&&!localCommit)settle()
     else present({x:0,y:0,r:w,b:h},ink)
   },
   cut(s:Stroke){
     stroke=s
     s.segmentCut=true
     const p=s.points.at(-1)!,q=s.points.at(-2)??p,pad=Math.ceil(s.size*w/2000)+2
     if(s.points.length>1 && p[0]===q[0] && p[1]===q[1] && p[2]===q[2])return
     const a={x:Math.max(0,Math.floor(Math.min(p[0],q[0])*w)-pad),y:Math.max(0,Math.floor(Math.min(p[1],q[1])*h)-pad),
       r:Math.min(w,Math.ceil(Math.max(p[0],q[0])*w)+pad),b:Math.min(h,Math.ceil(Math.max(p[1],q[1])*h)+pad)}
     dirty=union(dirty,a);total=union(total,a)
     if(!raf)raf=requestAnimationFrame(flush)
   },
   finish(commit:boolean){
     cancelAnimationFrame(raf);raf=0
     if(commit)flush()
     if(total){
       const {x,y,r,b}=total
       const dst=commit?g:live,src=commit?live.canvas:ink
       dst.clearRect(x,y,r-x,b-y)
       dst.drawImage(src,x,y,r-x,b-y,x,y,r-x,b-y)
       if(localCommit&&!singleContent)composite(ctx,page,vb,undefined,W,H,w,h,ink)
       else if(custom&&!localCommit)settle(commit?stroke:undefined)
       else if(!commit)present(total,ink)
     }
     consumed=0
     dirty=total=stroke=undefined
   },
   dispose(){
     cancelAnimationFrame(raf)
     ink.width=live.canvas.width=0
     if(below)below.width=0
     above.dispose()
   }
 }
}



