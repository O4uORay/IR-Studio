import type {ArtPoint as Point,BookPageSticker as Sticker,BookPageStroke as Stroke} from './notebookBookshelfModel.ts'

export const clamp=(n:number,min=0,max=1)=>Math.max(min,Math.min(n,max))
export const point=(x:number,y:number,p:number):Point=>[x,y,p].map(v=>Math.round(clamp(v)*10000)/10000) as Point
export function angle(degrees:number,snap=false){
  const d=snap?Math.round(degrees/15)*15:Math.round(degrees)
  return ((d+180)%360+360)%360-180
}
export function position(s:Sticker,x:number,y:number,width=s.width):Sticker {
  // Keep the centre (and a reachable part of the photo) inside the paper.
  return {...s,x:clamp(x,.065,.935),y:clamp(y,.06,.94),width:clamp(width,.1,.94)}
}
export function reorder(items:Sticker[],id:string,up:boolean){
  const sorted=[...items].sort((a,b)=>a.zIndex-b.zIndex)
  const i=sorted.findIndex(s=>s.id===id)
  if(i<0)return items
  sorted.splice(up?Math.min(i+1,items.length-1):0,0,sorted.splice(i,1)[0])
  return sorted.map((s,zIndex)=>({...s,zIndex}))
}
function fraction(x:number,y:number,dx:number,dy:number){
  return clamp((x*dx+y*dy)/(dx*dx+dy*dy||1))
}
// Iterative simplification bounds both geometric and pressure interpolation error.
export function simplify(a:Point[],w:number,h:number) {
  if(a.length<3)return a
  const keep=new Uint8Array(a.length),stack=[[0,a.length-1]]
  keep[0]=keep[a.length-1]=1
  while(stack.length){
    const [l,r]=stack.pop()!,p=a[l],q=a[r]
    const dx=(q[0]-p[0])*w,dy=(q[1]-p[1])*h
    let worst=1,index=-1
    for(let i=l+1;i<r;i++){
      const x=(a[i][0]-p[0])*w,y=(a[i][1]-p[1])*h
      const t=fraction(x,y,dx,dy)
      const err=Math.max(Math.hypot(x-dx*t,y-dy*t)/.55,Math.abs(a[i][2]-p[2]-(q[2]-p[2])*t)/.035)
      if(err>worst){worst=err;index=i}
    }
    if(index>=0){keep[index]=1;stack.push([l,index],[index,r])}
  }
  return a.filter((_,i)=>keep[i])
}

export const nib=(s:Stroke,p:number)=>s.size*(s.tool==='marker'?1:.25+1.2*p)
export function intersects(s:Stroke,p:Point,w:number,h:number,radius=7){
  const pts=s.points
  return pts.some((a,i)=>{
    const b=pts[i+1]??a,dx=(b[0]-a[0])*w,dy=(b[1]-a[1])*h
    const x=(p[0]-a[0])*w,y=(p[1]-a[1])*h,t=fraction(x,y,dx,dy)
    return Math.hypot(x-dx*t,y-dy*t)<=radius+nib(s,a[2])*w/2000
  })
}

type Pair=[number,number]
const fmt=(p:Pair)=>p.map(n=>+n.toFixed(2)).join(' ')
function smooth(points:Pair[],protect=false){
  let d=fmt(points[0])
  for(let i=1;i<points.length-1;i++){
    const a=points[i],b=points[i+1]
    if(protect){
      const prev=points[i-1]
      const dx=a[0]-prev[0],dy=a[1]-prev[1],ex=b[0]-a[0],ey=b[1]-a[1]
      if(Math.hypot(dx+ex,dy+ey)>8&&dx*ex+dy*ey<.38*Math.hypot(dx,dy)*Math.hypot(ex,ey)){
        d+=' L'+fmt(a)
        continue
      }
    }
    d+=' Q'+fmt(a)+' '+fmt([(a[0]+b[0])/2,(a[1]+b[1])/2])
  }
  return d+' L'+fmt(points[points.length-1])
}
// Build closed variable-width ribbons. Subdivide at pressure samples for
// pencil/highlighter density, without rasterising the page.
export function ribbons(s:Stroke,height=1300){
  const pts:number[][]=[]
  const response=(v:number)=>s.curve==='soft'?Math.sqrt(v):s.curve==='hard'?v*v:v
  s.points.forEach(([x,y,raw],i)=>{
    const p=response(raw)
    const a=s.points[i-1]
    if(a){
      const prev=response(a[2])
      const steps=s.tool==='pen'?(s.points.length===2?2:1):Math.ceil(Math.abs(p-prev)/.1)
      for(let j=1;j<steps;j++){
        const t=j/steps
        pts.push([(a[0]+(x-a[0])*t)*1000,(a[1]+(y-a[1])*t)*height,prev+(p-prev)*t])
      }
    }
    pts.push([1000*x,height*y,p])
  })
  const alpha=(p:number)=>s.opacity*(s.tool==='pencil'?.23+.77*p:s.tool==='marker'?.8+.2*p:1)
  if(pts.length===1){
    const [x,y,p]=pts[0],r=nib(s,p)/2
    return [{d:`M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0`,opacity:alpha(p)}]
  }
  const left:Pair[]=[],right:Pair[]=[]
  pts.forEach(([x,y,p],i)=>{
    const a=pts[i-1]??pts[i],b=pts[i+1]??pts[i]
    const dx=b[0]-a[0],dy=b[1]-a[1]
    const taper=s.tool!=='marker'&&pts.length>2&&(i===0||i===pts.length-1)?.56:1
    const k=taper*nib(s,p)/(2*(Math.hypot(dx,dy)||1))
    left.push([x-k*dy,y+k*dx]);right.push([x+k*dy,y-k*dx])
  })
  const out=[]
  let start=0
  for(let i=1;i<pts.length;i++){
    if(i<pts.length-1 && (s.tool==='pen'||Math.abs(pts[i][2]-pts[start][2])<.09))continue
    out.push({d:'M'+smooth(left.slice(start,i+1),s.corners)+' L'+smooth(right.slice(start,i+1).reverse(),s.corners)+' Z',
      opacity:alpha((pts[start][2]+pts[i][2])/2)})
    start=i
  }
  return out
}
export type History={past:Stroke[][];future:Stroke[][]}
export function change(h:History,current:Stroke[],action:'undo'|'redo'|Stroke[]){
  const from=action==='undo'?h.past:h.future
  if(!Array.isArray(action)&&!from.length)return current
  const dest=action==='undo'?h.future:h.past
  dest.push(current)
  if(dest.length>60)dest.shift()
  if(Array.isArray(action)){h.future=[];return action}
  return from.pop()!
}

// Project the pointer delta on the rotated resize axis. Half of the
// displacement goes to the centre so the opposite grip stays stationary.
export function resizeCard(s:Sticker,side:string,w:number,h:number,pageW:number,pageH:number,dx:number,dy:number){
  const rad=s.rotation*Math.PI/180,c=Math.cos(rad),v=Math.sin(rad)
  const x=side.includes('w')?-w:side.includes('e')?w:0
  const y=side.includes('n')?-h:side.includes('s')?h:0
  const ax=x*c-y*v,ay=x*v+y*c
  const delta=(dx*ax+dy*ay)/Math.max(1,ax*ax+ay*ay)
  const width=clamp(s.width*(1+delta),.1,Math.max(.94,s.width))
  const k=(width/s.width-1)/2
  return position(s,s.x+k*ax/pageW,s.y+k*ay/pageH,width)
}
