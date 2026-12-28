import { tr as ui } from './uiLanguage.ts'
// Per channel: input black, gamma, input white, output black, output white.
export type Levels = [number,number,number,number,number]
export type Point = [number,number]
export type Grade = { levels: Levels[], curves: Point[][] }
export const neutral = (): Levels => [0,1,255,0,255]
export const diagonal = (): Point[] => [[0,0],[255,255]]
export const identityGrade = (): Grade => ({
  levels: Array.from({length:4}, neutral), curves: Array.from({length:4}, diagonal)
})
export const flat = identityGrade()
export const limit = (n:number, low=0, high=255) => Math.min(high,Math.max(low,n))
export const validGrade = (g:Grade) => Array.isArray(g?.levels) && g.levels.length===4 &&
  g.levels.every(a=>Array.isArray(a) && a.length===5 && a.every((v,i)=>i===1 ?
    Number.isFinite(v) && v>=.1 && v<=10 : Number.isInteger(v) && v>=0 && v<=255) && a[0]<a[2] && a[3]<=a[4]) &&
  Array.isArray(g.curves) && g.curves.length===4 && g.curves.every(c=>Array.isArray(c) && c.length>=2 &&
    c.length<=256 && c.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isInteger(v)&&v>=0&&v<=255)
      && (!i || p[0]>c[i-1][0])) && c[0][0]===0 && c[c.length-1][0]===255)
export const gradeKey = (grade?:Grade) => JSON.stringify([grade?.levels??flat.levels,grade?.curves??flat.curves])

// Shape-preserving cubic Hermite. Harmonic interior slopes and one-sided limited endpoints.
export function curveTable(points:Point[]) {
  const n=points.length-1
  const h=points.slice(1).map(([x],i)=>x-points[i][0])
  const d=h.map((w,i)=>(points[i+1][1]-points[i][1])/w)
  function end(i:number,j:number) {
    const v=((2*h[i]+h[j])*d[i]-h[i]*d[j])/(h[i]+h[j])
    return v*d[i]<=0?0:Math.sign(v)*Math.min(Math.abs(v),3*Math.abs(d[i]))
  }
  const slope=points.map((_,i)=>{
    if(n===1)return d[0]
    if(!i)return end(0,1)
    if(i===n)return end(n-1,n-2)
    if(d[i-1]*d[i]<=0)return 0
    const a=2*h[i]+h[i-1], b=h[i]+2*h[i-1]
    return (a+b)/(a/d[i-1]+b/d[i])
  })
  const out=new Uint8Array(256)
  for(let i=0;i<n;i++){
    const [x,y]=points[i], next=points[i+1][1]
    for(let k=0;k<=h[i];k++){
      const t=k/h[i], u=1-t
      const v=y+(next-y)*t*t*(1+2*u)+h[i]*t*u*(u*slope[i]-t*slope[i+1])
      out[x+k]=Math.round(limit(v,Math.min(y,next),Math.max(y,next)))
    }
  }
  return out
}
export function level(v:number,[black,gamma,white,lo,hi]:Levels){
  return lo+(hi-lo)*Math.pow(limit((v-black)/(white-black),0,1),1/gamma)
}
export function tables(g?:Grade){
  if(g === undefined) return null
  if(!validGrade(g))throw new Error(ui("调色参数无效"))
  const curves=g.curves.map(curveTable)
  const lut=[1,2,3].map(i=>Uint8Array.from({length:256},(_,x)=>
    curves[i][curves[0][Math.round(level(level(x,g.levels[0]),g.levels[i]))]]))
  return lut.every(a=>a.every((v,i)=>i===v))?null:lut
}
export type Histogram = Float64Array[]
export const bins = ():Histogram=>Array.from({length:4},()=>new Float64Array(256))
export function processPixels(src:Uint8ClampedArray,out:Uint8ClampedArray,lut:ReturnType<typeof tables>,hist?:Histogram){
  const r=lut?.[0],g=lut?.[1],b=lut?.[2]
  for(let i=0;i<src.length;i+=4){
    const alpha=src[i+3]
    const x=r&&alpha?r[src[i]]:src[i], y=g&&alpha?g[src[i+1]]:src[i+1], z=b&&alpha?b[src[i+2]]:src[i+2]
    if(out!==src||r){out[i]=x;out[i+1]=y;out[i+2]=z;out[i+3]=alpha}
    if(hist&&alpha){
      hist[0][Math.round(.2126*x+.7152*y+.0722*z)]+=alpha
      hist[1][x]+=alpha;hist[2][y]+=alpha;hist[3][z]+=alpha
    }
  }
}

