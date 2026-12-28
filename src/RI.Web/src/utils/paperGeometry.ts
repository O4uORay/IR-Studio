import type {NotePiece} from './notebookModel.ts'
export type Point={x:number;y:number}
export type Gesture={start:Point; piece:NotePiece; corner:string; pointer:number; mode:'pending'|'resize'|'rotate'|'move'}
export const clamp=(n:number,low:number,high:number)=>Math.min(high,Math.max(low,n))
const radians=Math.PI/180
export function rotated(p:NotePiece,angle:number):NotePiece {
  if(p.kind!=='image')return p
  const normalized=((angle%360)+360)%360
  const a=normalized*radians, cos=Math.abs(Math.cos(a)),sin=Math.abs(Math.sin(a))
  return {...p,angle:normalized,
    x:Math.max(p.x,(cos+sin*p.ratio-1)*p.width/2),
    y:Math.max(p.y,(sin+cos*p.ratio-p.ratio)*p.width/2)}
}
export function transform(g:Gesture,at:Point,shift=false):NotePiece {
  const {piece:p,corner:c}=g
  const dx=at.x-g.start.x,dy=at.y-g.start.y
  if(g.mode==='pending'||p.locked)return p
  const angle=p.angle??0
  if(g.mode==='rotate'&&p.kind==='image'){
    const bearing=(q:Point)=>Math.atan2(q.y-p.y-p.width*p.ratio/2,q.x-p.x-p.width/2)/radians
    const next=angle+bearing(at)-bearing(g.start)
    const snap=Math.round(next/90)*90
    return rotated(p,shift?Math.round(next/15)*15:Math.abs(next-snap)<2?snap:next)
  }
  if(!c)return rotated({...p,x:clamp(p.x+dx,0,100000),y:clamp(p.y+dy,0,1000000)},angle)
  const sx=c.endsWith('w')?-1:1,sy=c.startsWith('n')?-1:1
  if(p.kind==='text'){
    const width=clamp(p.width+dx*sx,100,sx<0?p.width+p.x:4096)
    return {...p,width,x:p.x+(sx<0?p.width-width:0)}
  }
  // Project movement onto the rotated diagonal, keeping its opposite end fixed.
  const cos=Math.cos(angle*radians),sin=Math.sin(angle*radians)
  const u=cos*sx-sin*p.ratio*sy,v=sin*sx+cos*p.ratio*sy
  const delta=clamp((dx*u+dy*v)/(1+p.ratio**2),48-p.width,4096-p.width)
  const next={...p,width:p.width+delta,x:p.x+(u-1)*delta/2,y:p.y+(v-p.ratio)*delta/2}
  return rotated({...next,x:Math.max(0,next.x),y:Math.max(0,next.y)},angle)
}

