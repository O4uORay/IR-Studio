import type {CreativeLayer} from '../utils/creativeLayers.ts'
export type Pt={x:number;y:number}
export const markKinds=['arrow','line','rect','ellipse','ink','highlight','number','mosaic','blur','spot','lens'] as const
export type MarkKind=typeof markKinds[number]
export const arrows=['taper','normal','both','dash','elbow','curve'] as const
export type Arrow=typeof arrows[number]
export type MarkStyle={
 color:string;width:number;filled:boolean;arrow:Arrow;head:number;bend:number;outline:number;shadow:boolean
 radius:number;power:number;number:number;dashed:boolean
}
export type Mark=MarkStyle&{type:MarkKind;points:Pt[]}
export const defaultPen:MarkStyle={color:'#F04B4D',width:5,filled:false,arrow:'taper',head:23,bend:.25,outline:0,shadow:false,radius:4,power:2.4,number:1,dashed:false}
export const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(n,b))
export const within=(n:unknown,a:number,b:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=a&&n<=b
export const color6=(n:unknown):n is string=>typeof n==='string'&&/^#[0-9a-f]{6}$/i.test(n)
export function validMark(m?:Mark):m is Mark{
 return !!m&&markKinds.includes(m.type)&&arrows.includes(m.arrow)&&color6(m.color)&&
  within(m.width,.25,160)&&within(m.head,1,200)&&within(m.bend,-2,2)&&within(m.outline,0,40)&&
  within(m.radius,0,500)&&within(m.power,1,128)&&Number.isInteger(m.number)&&within(m.number,1,999)&&
  [m.filled,m.shadow,m.dashed].every(v=>typeof v==='boolean')&&Array.isArray(m.points)&&m.points.length>=2&&m.points.length<=4096&&
  (m.points.length===2||m.type==='ink'||m.type==='highlight')&&
  m.points.every(p=>p&&within(p.x,-5,5)&&within(p.y,-5,5))
}
export type Extent={canvas?:true;transparent?:boolean;left:number;right:number;top:number;bottom:number;color:string;gap?:number;round?:number}
export const blankExtent:Extent={left:0,right:0,top:0,bottom:0,color:'#FFFFFF'}
export const validExtent=(f:Extent)=>!!f&&color6(f.color)&&
 (f.transparent===undefined||typeof f.transparent==='boolean')&&
 [f.left,f.right,f.top,f.bottom].every(n=>f.canvas===true?within(n,-32,32):within(n,0,4))&&
 1+f.left+f.right>0&&1+f.top+f.bottom>0&&
 (f.gap===undefined||within(f.gap,0,.3))&&(f.round===undefined||within(f.round,0,1))
export function extendFrame(frame:Extent|undefined,width:number,height:number){
 const f=frame??blankExtent
 const x=Math.round(width*f.left),y=Math.round(height*f.top)
 return {x,y,width:Math.max(1,width+x+Math.round(width*f.right)),height:Math.max(1,height+y+Math.round(height*f.bottom))}
}
export function bbox(points:Pt[]){
 let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity
 for(const p of points){x=Math.min(x,p.x);y=Math.min(y,p.y);r=Math.max(r,p.x);b=Math.max(b,p.y)}
 return {x,y,w:r-x,h:b-y,cx:(x+r)*.5,cy:(y+b)*.5}
}
export function snapEnd(start:Pt,at:Pt,ratio:number,box:boolean):Pt{
 const dx=(at.x-start.x)*ratio,dy=at.y-start.y
 if(box){
   const v=Math.max(Math.abs(dx),Math.abs(dy))
   return {x:start.x+v*(dx<0?-1:1)/ratio,y:start.y+v*(dy<0?-1:1)}
 }
 const length=Math.hypot(dx,dy),a=Math.round(Math.atan2(dy,dx)*4/Math.PI)*Math.PI/4
 return {x:start.x+Math.cos(a)*length/ratio,y:start.y+Math.sin(a)*length}
}
export function makeMark(id:string,name:string,type:MarkKind,points:Pt[],pen:MarkStyle):CreativeLayer{
 const {cx,cy}=bbox(points)
 return {id,name,kind:'mark',opacity:type==='highlight'?42:100,visible:true,locked:false,blendMode:'source-over',
  x:cx,y:cy,scale:1,rotation:0,mark:{...pen,type,points:points.map(p=>({x:p.x-cx,y:p.y-cy}))}}
}
// Stored points are local to the layer center. Rotation is evaluated in pixels, not percentages.
export function pointsInCanvas(layer:CreativeLayer,w:number,h:number){
 const a=(layer.rotation??0)*Math.PI/180,k=layer.scale??1
 return (layer.mark?.points??[]).map(p=>({
   x:(layer.x??.5)+k*(p.x*Math.cos(a)-p.y*h/w*Math.sin(a)),
   y:(layer.y??.5)+k*(p.x*w/h*Math.sin(a)+p.y*Math.cos(a))
 }))
}
export const scaledStroke=(m:Mark,w:number,scale:number)=>Math.max(.35,m.width*w/1000*scale)
export function distanceToSegment(p:Pt,a:Pt,b:Pt){
 const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy
 const u=len?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/len,0,1):0
 return Math.hypot(p.x-a.x-dx*u,p.y-a.y-dy*u)
}
// Rectangular effects keep their local axes. Two transformed diagonal
// endpoints alone cannot describe the bounds of a rotated rectangle.
export function areaBox(layer:CreativeLayer,w:number,h:number){
 const m=layer.mark
 if(!m||!['rect','ellipse','mosaic','blur','spot'].includes(m.type))return
 const [a,b]=m.points,scale=layer.scale??1
 const cx=(layer.x??.5)*w,cy=(layer.y??.5)*h
 const rx=Math.abs(a.x-b.x)*w*scale/2,ry=Math.abs(a.y-b.y)*h*scale/2
 const rotation=layer.rotation??0
 return {cx,cy,rx,ry,rotation,radians:rotation*Math.PI/180}
}
export function hitMark(p:Pt,layer:CreativeLayer,w:number,h:number){
 const m=layer.mark
 if(!m)return false
 const points=pointsInCanvas(layer,w,h).map(t=>({x:t.x*w,y:t.y*h}))
 if(!points.length)return false
 const pt={x:p.x*w,y:p.y*h}
 const gap=Math.max(8,scaledStroke(m,w,layer.scale??1)/2+5)
 const area=bbox(points)
 if(m.type==='number')return Math.hypot(pt.x-area.cx,pt.y-area.cy)<=Math.max(11,m.head*w/1000*(layer.scale??1))+gap
 const local=areaBox(layer,w,h)
 if(local){
   const {cx,cy,rx,ry,radians}=local
   const x=pt.x-cx,y=pt.y-cy
   const u=(x*Math.cos(radians)+y*Math.sin(radians))/(rx+gap)
   const v=(y*Math.cos(radians)-x*Math.sin(radians))/(ry+gap)
   return m.type==='ellipse'||m.type==='spot'&&!m.filled?u*u+v*v<=1:Math.max(Math.abs(u),Math.abs(v))<=1
 }
 if(m.type==='lens'&&Math.hypot(pt.x-points[1].x,pt.y-points[1].y)<Math.min(w,h)*.135*(layer.scale??1)+gap)return true
 if(m.type==='arrow'&&(m.arrow==='curve'||m.arrow==='elbow')){
   if(m.arrow==='elbow')points.splice(1,0,{x:points[1].x,y:points[0].y})
   else{
     const [a,b]=points
     const c=control(a,b,m.bend)
     for(let i=1;i<24;i++){
       const t=i/24,s=1-t
       points.splice(i,0,{x:s*s*a.x+2*s*t*c.x+t*t*b.x,y:s*s*a.y+2*s*t*c.y+t*t*b.y})
     }
   }
 }
 return points.slice(1).some((b,i)=>distanceToSegment(pt,points[i],b)<=gap)
}
export const control=(a:Pt,b:Pt,bend:number)=>({x:(a.x+b.x)/2-(b.y-a.y)*bend,y:(a.y+b.y)/2+(b.x-a.x)*bend})
