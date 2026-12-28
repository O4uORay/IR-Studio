import type {Layer,Stroke} from './artRenderer'

// Affine coefficients in document pixels. Strokes keep their original normalized samples.
export type Matrix=[number,number,number,number,number,number]
export type Box={x:number;y:number;w:number;h:number}
export function matrix(m:DOMMatrixReadOnly):Matrix{return [m.a,m.b,m.c,m.d,m.e,m.f]}
export function transformLayer(l:Layer,m:DOMMatrix):Layer{
 return {...l,...(l.raster?{raster:{...l.raster,affine:matrix(m.multiply(new DOMMatrix(l.raster.affine)))}}:{}),parts:l.parts?.map(p=>transformLayer(p,m)),
   strokes:l.strokes.map(s=>({...s,affine:matrix(m.multiply(new DOMMatrix(s.affine)))}))}
}
export function localPoint(s:Stroke,x:number,y:number){
 return new DOMMatrix(s.affine).inverse().transformPoint({x,y})
}
export function handleMatrix(b:Box,angle:number,sx=1,sy=1){
 return new DOMMatrix().translate(b.x+b.w/2,b.y+b.h/2).rotate(angle).scale(sx,sy)
}
export type Frame=Box & {angle:number}
export function drag(f:Frame,handle:string,dx:number,dy:number,startX:number,startY:number):Frame{
 if(handle==='move')return {...f,x:f.x+dx,y:f.y+dy}
 const center=handleMatrix(f,f.angle)
 if(handle==='rotate'){
   const x=startX-center.e,y=startY-center.f
   return {...f,angle:f.angle+(Math.atan2(y+dy,x+dx)-Math.atan2(y,x))*180/Math.PI}
 }
 const x=handle.includes('w')?-1:handle.includes('e')?1:0
 const y=handle.includes('n')?-1:handle.includes('s')?1:0
 const u=x*(dx*center.a+dy*center.b),v=y*(dx*center.c+dy*center.d)
 const k=Math.min(32,Math.max(.01,1+(u*f.w+v*f.h)/(f.w*f.w+f.h*f.h)))
 const w=x&&y?f.w*k:Math.max(.5,f.w+u),h=x&&y?f.h*k:Math.max(.5,f.h+v)
 const p=center.transformPoint({x:x*(w-f.w)/2,y:y*(h-f.h)/2})
 return {x:p.x-w/2,y:p.y-h/2,w,h,angle:f.angle}
}
export function delta(start:Box,f:Frame){
 return handleMatrix(f,f.angle,f.w/start.w,f.h/start.h).translate(-start.x-start.w/2,-start.y-start.h/2)
}
export function erase(g:CanvasRenderingContext2D,s:Stroke,w:number,h:number,start=0){
 g.save()
 g.globalCompositeOperation='destination-out'
 g.fillStyle='#000'
 g.beginPath()
 // New gestures use one deterministic union per sample, independent of frame timing.
 // Old pages retain the single-path fill, including its antialiasing.
 let prev=s.points[Math.max(0,start-1)]
 for(let index=start;index<s.points.length;index++){
   const p=s.points[index]
   if(s.segmentCut && index && p[0]===prev[0] && p[1]===prev[1] && p[2]===prev[2])continue
   const x=p[0]*w,y=p[1]*h,a=prev[0]*w,b=prev[1]*h
   const r=s.size*w/2000*p[2],q=s.size*w/2000*prev[2]
   g.moveTo(x+r,y);g.arc(x,y,r,0,2*Math.PI)
   if(x!==a||y!==b){
     const theta=Math.atan2(y-b,x-a),i=Math.sin(theta),j=-Math.cos(theta)
     g.moveTo(a+i*q,b+j*q);g.lineTo(x+i*r,y+j*r);g.lineTo(x-i*r,y-j*r);g.lineTo(a-i*q,b-j*q);g.closePath()
   }
   if(s.segmentCut){g.fill();g.beginPath()}
   prev=p
 }
 if(!s.segmentCut)g.fill()
 g.restore()
}

