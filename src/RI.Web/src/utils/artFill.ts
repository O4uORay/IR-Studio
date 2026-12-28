import { tr as ui } from './uiLanguage.ts'
// q-floodfill 1.3.1 (MIT), Pavel Kukov. See vendor/LICENSE-q-floodfill.txt.
import FloodFill from '../vendor/q-floodfill.js'
export type Options={all:boolean;connected:boolean;tolerance:number;expand:number;aa:boolean}
export const defaults:Options={all:true,connected:true,tolerance:24,expand:1,aa:true}
export type Fill={w:number;h:number;runs:number[]}

// Work on a disposable reference image. Premultiplied channels avoid treating
// invisible RGB values as boundaries. Only the frozen result enters undo.
export function region(image:ImageData,x:number,y:number,o:Options):Fill{
 const {width:w,height:h,data:d}=image
 if(x<0||y<0||x>=w||y>=h||w*h>12582912)throw Error(ui("填充范围超出画布限制"))
 const k=(y*w+x)*4,a=d[k+3],r=d[k]*a,g=d[k+1]*a,b=d[k+2]*a
 const mask=new Uint8Array(w*h),t=o.tolerance*255
 for(let i=0;i<mask.length;i++){
   const j=i*4,v=d[j+3]
   const match=Math.abs(v-a)<=o.tolerance && Math.abs(d[j]*v-r)<=t && Math.abs(d[j+1]*v-g)<=t && Math.abs(d[j+2]*v-b)<=t
   if(!o.connected){mask[i]=match?255:0;continue}
   d[j]=match?0:127;d[j+1]=d[j+2]=0;d[j+3]=255
 }
 if(o.connected){
   new FloodFill(image).fill('#ffffff',x,y,0)
   for(let i=0;i<mask.length;i++)mask[i]=d[4*i]===255?255:0
 }
 for(let pass=0;pass<o.expand;pass++){
   const old=mask.slice()
   for(let i=0;i<mask.length;i++)if(!old[i]&&(old[i-w]||old[i+w]||(i%w&&old[i-1])||(i%w<w-1&&old[i+1])))mask[i]=255
 }
 const runs:number[]=[]
 for(let row=0;row<h;row++){
   let start=0,alpha=0
   for(let col=0;col<=w;col++){
     const i=row*w+col
     let value=col===w?0:mask[i]
     if(o.aa&&col<w&&!value){
       const n=Number(!!mask[i-w])+Number(!!mask[i+w])+Number(!!(col&&mask[i-1]))+Number(!!(col<w-1&&mask[i+1]))
       value=n*32
     }
     if(value===alpha)continue
     if(alpha)runs.push(row,start,col-start,alpha)
     start=col;alpha=value
   }
   if(runs.length>1000000)throw Error(ui("区域过于破碎，请缩小容差或使用连续填充"))
 }
 return {w,h,runs}
}
const raster=new WeakMap<Fill,HTMLCanvasElement>()
let last:Fill|undefined, lastColor:string|undefined
export function drawFill(ctx:CanvasRenderingContext2D,f:Fill,color:string,w:number,h:number){
 let c=raster.get(f)
 if(!c||color!==lastColor){
   if(last)raster.delete(last)
   last=f;lastColor=color
   c=document.createElement('canvas');c.width=f.w;c.height=f.h
   const g=c.getContext('2d')!
   g.fillStyle=color
   for(let i=0;i<f.runs.length;i+=4){
     g.globalAlpha=f.runs[i+3]/255
     g.fillRect(f.runs[i+1],f.runs[i],f.runs[i+2],1)
   }
   raster.set(f,c)
 }
 ctx.drawImage(c,0,0,w,h)
}
export {blends,blendGroups} from './artBlend.ts'
