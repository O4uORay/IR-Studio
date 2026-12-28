import {within} from './marks.ts'
export type ShapeKind='ellipse'|'roundRect'|'rect'
export type ShapeMask={cell?:boolean;kind:ShapeKind|'linear'|'mirror';x:number;y:number;width:number;height:number;rotation:number;radius:number}
export function validShape(value:ShapeMask){
 return value&&(value.cell===undefined||typeof value.cell==='boolean')&&['ellipse','roundRect','rect','linear','mirror'].includes(value.kind)&&
  within(value.width,.001,4)&&within(value.height,.001,4)&&within(value.x,-2,3)&&within(value.y,-2,3)&&within(value.rotation,-360,360)&&within(value.radius,0,1)
}
export function traceShape(g:CanvasRenderingContext2D,kind:ShapeKind,rx:number,ry:number,radius:number){
 if(kind==='ellipse')g.ellipse(0,0,rx,ry,0,0,2*Math.PI)
 else g.roundRect(-rx,-ry,rx*2,ry*2,kind==='roundRect'?Math.max(0,radius):0)
}
export function paintShape(g:CanvasRenderingContext2D,shape:ShapeMask,w:number,h:number,feather:number){
 const {kind,x,y,rotation}=shape
 const rx=shape.width*w/2,ry=shape.height*h/2
 g.save()
 g.translate(w*x,h*y);g.rotate(rotation*Math.PI/180)
 if(kind==='linear'||kind==='mirror'){
  const ramp=g.createLinearGradient(0,-ry,0,ry)
  ramp.addColorStop(0,'#fff0')
  if(kind==='mirror'){ramp.addColorStop(.45,'#fff');ramp.addColorStop(.55,'#fff');ramp.addColorStop(1,'#fff0')}
  else ramp.addColorStop(1,'#fff')
  g.fillStyle=ramp;const reach=4*Math.hypot(w,h)
  g.fillRect(-reach,-reach,2*reach,2*reach)
 }else{
  if(feather>0)g.filter='blur('+Math.min(512,feather*Math.max(w,h)/2000)+'px)'
  g.beginPath();traceShape(g,kind,rx,ry,shape.radius*Math.min(rx,ry));g.fill()
 }
 g.restore()
}
