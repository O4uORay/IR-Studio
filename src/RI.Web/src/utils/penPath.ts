import {paintShape,validShape,type ShapeMask} from '../creative/shapeMask.ts'
import type { EdgeStep } from './refineMatte.ts'
/** Resolution-independent contours, stored in document coordinates [0..1].
 * Control points are absolute. Even/odd winding supports disjoint islands and holes. */
export type XY={x:number;y:number}
export type Knot=XY & {a?:XY;b?:XY}
export type Contour={points:Knot[];closed:boolean}
export type PenPath=Contour[]
export type MaskStroke={show:boolean;radius:number;hardness:number;opacity:number;points:(XY&{p:number})[]}
export type LayerMask={shape?:ShapeMask;path:PenPath;enabled:boolean;invert:boolean;feather:number;opacity:number;strokes?:MaskStroke[];refinements?:EdgeStep[]}
export const emptyMask=():LayerMask=>({path:[],enabled:true,invert:false,feather:0,opacity:100})
const range=(v:number,a:number,b:number)=>Number.isFinite(v)&&v>=a&&v<=b
const isPoint=(p:XY)=>p&&range(p.x,-50,50)&&range(p.y,-50,50)
export function validPenPath(path:unknown):path is PenPath{
 return Array.isArray(path)&&path.length<=128&&path.every((c:Contour)=>c&&c.closed===true&&Array.isArray(c.points)&&c.points.length>=3&&c.points.length<=4096&&c.points.every(p=>isPoint(p)&&(!p.a||isPoint(p.a))&&(!p.b||isPoint(p.b))))
}
export function validLayerMask(raw:unknown):raw is LayerMask{
 const m=raw as LayerMask
 return !!m&&(!m.shape||validShape(m.shape))&&validPenPath(m.path)&&typeof m.invert==='boolean'&&typeof m.enabled==='boolean'&&range(m.feather,0,1000)&&range(m.opacity,0,100)&&
 (!m.strokes||Array.isArray(m.strokes)&&m.strokes.length<=2048&&m.strokes.every(s=>!!s&&typeof s.show==='boolean'&&range(s.radius,0,2)&&range(s.opacity,0,1)&&range(s.hardness,0,1)&&Array.isArray(s.points)&&s.points.length<=50000&&s.points.every(p=>isPoint(p)&&range(p.p,0,1))))
}
export function translateKnot(k:Knot,d:XY):Knot{
 const move=(p:XY)=>({x:p.x+d.x,y:p.y+d.y})
 return {...move(k),a:k.a&&move(k.a),b:k.b&&move(k.b)}
}
const mix=(p:XY,q:XY,t:number)=>({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t})
export function cubic(p:Knot,q:Knot,t:number):XY{
 const a=mix(p,p.b??p,t),b=mix(p.b??p,q.a??q,t),c=mix(q.a??q,q,t)
 return mix(mix(a,b,t),mix(b,c,t),t)
}
export function closestT(p:Knot,q:Knot,loc:XY,aspect:number){
 const dist=(t:number)=>{const a=cubic(p,q,t);return ((a.x-loc.x)*aspect)**2+(a.y-loc.y)**2}
 let ix=0
 for(let i=1;i<=40;i++)if(dist(i/40)<dist(ix/40))ix=i
 let lo=Math.max(0,(ix-1)/40),hi=Math.min(1,(ix+1)/40)
 for(let n=0;n<20;n++){const a=lo+(hi-lo)/3,b=hi-(hi-lo)/3;if(dist(a)<dist(b))hi=b;else lo=a}
 return Math.min(.9999,Math.max(.0001,(lo+hi)/2))
}
// Exact subdivision avoids changing the silhouette when adding an anchor.
export function insertKnot(c:Contour,i:number,t:number):Contour{
 const list=c.points.slice(),j=(i+1)%list.length,p=list[i],q=list[j]
 if(!p||!q||(!c.closed&&j===0)||!range(t,0,1))throw Error('路径区间无效')
 const a=mix(p,p.b??p,t),b=mix(p.b??p,q.a??q,t),d=mix(q.a??q,q,t)
 const e=mix(a,b,t),f=mix(b,d,t)
 list[i]={...p,b:a};list[j]={...q,a:d}
 list.splice(i+1,0,{...mix(e,f,t),a:e,b:f})
 return {...c,points:list}
}
export function tracePath(g:CanvasRenderingContext2D,path:PenPath,w:number,h:number){
 for(const {points,closed} of path){
  if(!points.length)continue
  const start=points[0];g.moveTo(start.x*w,start.y*h)
  for(let i=1;i<points.length+(closed?1:0);i++){
   const p=points[i-1],q=points[i%points.length],a=p.b??p,b=q.a??q
   g.bezierCurveTo(a.x*w,a.y*h,b.x*w,b.y*h,q.x*w,q.y*h)
  }
  if(closed)g.closePath()
 }
}
export function brushPoint(g:CanvasRenderingContext2D,s:MaskStroke,w:number,h:number,index:number,tint?:string){
 const end=s.points[index],start=s.points[index-1]??end
 const r0=Math.max(.6,s.radius*Math.min(w,h))
 const len=Math.hypot((end.x-start.x)*w,(end.y-start.y)*h)
 const count=Math.max(1,Math.ceil(len/Math.max(.8,r0*.24)))
 g.save();g.globalCompositeOperation=tint||s.show?'source-over':'destination-out';g.globalAlpha=s.opacity
 for(let i=1;i<=count;i++){
   const t=i/count,r=Math.max(.6,r0*(.1+.9*(start.p+(end.p-start.p)*t)))
   const x=(start.x+(end.x-start.x)*t)*w,y=(start.y+(end.y-start.y)*t)*h
   if(s.hardness>=.999)g.fillStyle=tint??'white'
   else{const grad=g.createRadialGradient(x,y,r*s.hardness,x,y,r);grad.addColorStop(0,tint??'white');grad.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=grad}
   g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()
 }
 g.restore()
}
export function maskCanvas(mask:LayerMask,w:number,h:number,seed?:CanvasImageSource){
 const layer=document.createElement('canvas');layer.width=w;layer.height=h
 const g=layer.getContext('2d',seed?{willReadFrequently:true}:undefined)!
 g.fillStyle='white'
 if(seed)g.drawImage(seed,0,0,w,h)
 if(mask.shape)paintShape(g,mask.shape,w,h,mask.feather)
 if(mask.path.length){
   g.save();g.beginPath();tracePath(g,mask.path,w,h)
   if(mask.feather>0)g.filter='blur('+Math.min(512,mask.feather*Math.max(w,h)/2000)+'px)'
   if(seed||mask.shape)g.globalCompositeOperation='destination-in'
   g.fill('evenodd');g.restore()
 }else if(!seed&&!mask.shape)g.fillRect(0,0,w,h)
 for(const s of mask.strokes??[])for(let i=0;i<s.points.length;i++)brushPoint(g,s,w,h,i)
 if(mask.invert){g.globalCompositeOperation='source-out';g.fillRect(0,0,w,h);g.globalCompositeOperation='source-over'}
 return layer
}
export function drawWithLayerMask(ctx:CanvasRenderingContext2D,m:LayerMask|undefined,w:number,h:number,paint:(dest:CanvasRenderingContext2D)=>void){
 if(!m?.enabled){paint(ctx);return}
 const layer=document.createElement('canvas');layer.width=w;layer.height=h
 const dest=layer.getContext('2d')!,alpha=maskCanvas(m,w,h)
 try{
  paint(dest)
  dest.globalAlpha=m.opacity/100;dest.globalCompositeOperation='destination-in'
  dest.drawImage(alpha,0,0);ctx.drawImage(layer,0,0)
 }finally{layer.width=layer.height=alpha.width=alpha.height=0}
}
