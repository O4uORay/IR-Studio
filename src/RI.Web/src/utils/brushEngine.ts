import {clamp,point,simplify} from './bookArt.ts'
import type {ArtPoint as Pt,BookPageStroke as Stroke} from './notebookBookshelfModel.ts'
export type Pen=Stroke['tool']
export type Tip={color:string;size:number;opacity:number;smooth:number}
export type Dock=[number,number]
export const hex=(s:unknown):s is string=>typeof s==='string'&&/^#[0-9a-f]{6}$/i.test(s)
export const defaults={
  pressure:25,curve:'normal',adaptive:true,start:true,end:true,corners:true,refine:true,
  folded:false,open:[.5,0] as Dock,mini:[1,1] as Dock,recent:[] as string[],stars:[] as string[],
  pen:{color:'#DC5145',size:6,opacity:100,smooth:35},
  pencil:{color:'#8598BA',size:4,opacity:72,smooth:35},
  marker:{color:'#F6B946',size:30,opacity:43,smooth:35}
}
export type Prefs=typeof defaults
const num=(n:unknown,d:number,max=100,min=0)=>typeof n==='number'&&Number.isFinite(n)?clamp(n,min,max):d
export function restoreInk(raw:unknown):Prefs{
  const a={...defaults},v=raw as Partial<Prefs>
  if(!v||typeof v!=='object')return a
  for(const k of ['pen','pencil','marker'] as const){
    const t=v[k],b=a[k]
    if(t)a[k]={color:hex(t.color)?t.color:b.color,size:num(t.size,b.size,64,1),opacity:num(t.opacity,b.opacity,100,1),smooth:num(t.smooth,35)}
  }
  for(const k of ['adaptive','start','end','corners','refine','folded'] as const)if(typeof v[k]==='boolean')a[k]=v[k]
  for(const k of ['recent','stars'] as const)if(Array.isArray(v[k]))a[k]=v[k].filter(hex).slice(0,k==='recent'?8:24)
  for(const k of ['open','mini'] as const)if(Array.isArray(v[k]))a[k]=[num(v[k][0],a[k][0],1),num(v[k][1],a[k][1],1)]
  if(v.curve==='soft'||v.curve==='hard')a.curve=v.curve
  a.pressure=num(v.pressure,25)
  return a
}
export const recent=(list:string[],color:string)=>[color,...list.filter(c=>c!==color)].slice(0,8)
export function toHex(h:number,s:number,v:number){
  const f=(n:number)=>{
    const k=(n+h/60)%6
    return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))).toString(16).padStart(2,'0')
  }
  return ('#'+f(5)+f(3)+f(1)).toUpperCase()
}
export function hsv(color:string){
  const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255)
  const v=Math.max(r,g,b),d=v-Math.min(r,g,b)
  return [d?((v===r?(g-b)/d:v===g?2+(b-r)/d:4+(r-g)/d)+6)%6*60:0,v?d/v:0,v]
}

// Streaming correction in page pixels. Short, slow movements receive more damping.
// Raw pressure is retained separately from the display curve.
export function stabilizer(cfg:Prefs,tool:Pen,w:number,h:number){
  const strength=cfg[tool].smooth/100
  const points:Pt[]=[]
  let prior:Pt|undefined,last:Pt|undefined,time=0
  const dist=(a:Pt,b:Pt)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h)
  function corner(a:Pt,b:Pt,c:Pt){
    const ab=dist(a,b),bc=dist(b,c)
    if(!cfg.corners||Math.min(ab,bc)<4||dist(a,c)<9)return false
    const cos=((b[0]-a[0])*(c[0]-b[0])*w*w+(b[1]-a[1])*(c[1]-b[1])*h*h)/(ab*bc)
    return cos<.48&&cos>-.94
  }
  function push(p:Pt,now:number,pen:boolean){
    const tail=points.at(-1)
    if(last&&tail){
      const d=dist(last,p),dt=clamp(now-time,1,48)
      if(d<.1&&Math.abs(p[2]-last[2])<.005)return
      const turn=prior&&corner(prior,last,p)
      if(turn&&strength)points[points.length-1]=last
      const speed=cfg.adaptive?d/dt:0
      const factor=(pen?7:9)*strength*(1+strength)*(cfg.start&&points.length<4?1.35:1)
      const lag=turn||d>36?0:factor/(1+factor+speed*1.8)
      const pressureLag=pen&&d<32?cfg.pressure/110:0
      const prev=points.at(-1)!
      const q=point(p[0]+(prev[0]-p[0])*lag,p[1]+(prev[1]-p[1])*lag,p[2]+(prev[2]-p[2])*pressureLag)
      points.push(q)
    }else points.push(p)
    prior=last;last=p;time=now
  }
  function finish(){
    if(!last||points.length<2)return points
    if(cfg.end)points[points.length-1]=last
    if(!strength||points.length<4)return simplify(points,w,h)
    // Uniform arc-length samples between sharp turns; bound refinement to 1.5 px.
    const locked=new Set<Pt>()
    const path=[points[0]]
    const step=1+strength*1.8
    let carry=0
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],d=dist(a,b)
      const sharp=i+1<points.length&&corner(a,b,points[i+1])
      if(sharp)locked.add(b)
      const peak=i+1<points.length&&Math.abs(b[2]-(a[2]+points[i+1][2])/2)>.04
      for(let j=step-carry;j<d;j+=step){
        const t=j/d
        path.push(point(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t))
      }
      carry=(carry+d)%step
      if(sharp||peak||i===points.length-1||carry<.001){path.push(b);carry=0}
    }
    const refined=cfg.refine?path.map((b,i)=>{
      const a=path[i-1],c=path[i+1]
      if(!a||!c||locked.has(b)||corner(a,b,c))return b
      // Triangular smoothing suppresses alternating small deflections without
      // pulling an intentional bend across its protected vertex.
      const radius=Math.min(4,i,path.length-i-1)
      let x=0,y=0,total=radius+1
      for(let j=1;j<=radius;j++){
        const l=path[i-j],r=path[i+j],weight=radius+1-j
        x+=(l[0]+r[0]-2*b[0])*weight
        y+=(l[1]+r[1]-2*b[1])*weight
        total+=2*weight
        if(locked.has(l)||locked.has(r))break
      }
      x/=total;y/=total
      const k=Math.min(1,strength*2.5,2/(Math.hypot(x*w,y*h)||1))
      return point(b[0]+x*k,b[1]+y*k,b[2])
    }):path
    return simplify(refined,w,h)
  }
  return {points,push,finish}
}
export function brushStroke(id:string,pageIndex:number,tool:Pen,cfg:Prefs):Stroke{
  const t=cfg[tool]
  return {id,pageIndex,tool,size:t.size,color:t.color,opacity:t.opacity/100,curve:cfg.curve,corners:cfg.corners,points:[]}
}
