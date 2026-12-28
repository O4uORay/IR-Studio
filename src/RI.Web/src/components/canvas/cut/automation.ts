import { tr as ui } from '../../../utils/uiLanguage.ts'
import { clamp, uid, type Key, type Value, type Clip, type Track, type Sequence } from './types.ts'
const eps=1e-6
const labels:Record<string,string>={feather:'羽化',tint:'色调',vibrance:'自然饱和度',shadows:'阴影',highlights:'高光',whites:'白场',blacks:'黑场',amount:'数量',direction:'方向',clarity:'清晰度',texture:'纹理',lineHeight:'行距',shadowOffsetX:'阴影 X',shadowOffsetY:'阴影 Y',x:'位置 X',y:'位置 Y',anchorX:'锚点 X',anchorY:'锚点 Y',scaleX:'缩放 X',scaleY:'缩放 Y',opacity:'不透明度',rotation:'旋转',color:'颜色',volume:'音量',pan:'声像',strength:'效果强度',width:'宽度',height:'高度',radius:'圆角',strokeWidth:'描边宽度',strokeColor:'描边颜色',content:'文字',fontSize:'字号',exposure:'曝光',brightness:'亮度',contrast:'对比度',saturation:'饱和度',temperature:'色温',hue:'色相',luminance:'明度',letterSpacing:'字距',shadowBlur:'阴影模糊'}
export function keyLabel(path:string){
  const end=path.split('.').pop()!
  const name=labels[end] ? ui(labels[end]) : path.split('.params.').pop()!
  return path.startsWith('mask.')?ui("蒙版 · ")+name:name
}
// Only allow own leaf values. Resolve effects by immutable ID so reordering never rebinds keys.
function address(c:Clip,path:string){
  const parts=path.split('.')
  if(parts[0]==='effects'){
    const ix=c.effects.findIndex(n=>n.id===parts[1])
    if(ix<0 || !['strength','params'].includes(parts[2]))return
    parts[1]=String(ix)
  }else if(!['x','y','scaleX','scaleY','anchorX','anchorY','rotation','opacity','width','height','radius','color','strokeWidth','strokeColor','volume','pan','text','mask'].includes(parts[0]))return
  let child:any=c
  for(const part of parts){
    if(!child||typeof child!=='object'||!Object.hasOwn(child,part)||['__proto__','prototype','constructor','length'].includes(part))return
    child=child[part]
  }
  if(typeof child==='number'||typeof child==='string')return {parts,value:child}
}
export function getValue(c:Clip,path:string):Value|undefined{return address(c,path)?.value}
function assign(c:Clip,path:string,value:Value):Clip {
  const a=address(c,path)
  if(!a||typeof value!==typeof a.value||a.value===value)return c
  const out={...c}
  let branch:any=out
  for(const k of a.parts.slice(0,-1))branch=branch[k]=Array.isArray(branch[k])?branch[k].slice():{...branch[k]}
  branch[a.parts.at(-1)!]=value
  return out
}
const bez=(a:number,b:number,t:number)=>3*(1-t)*t*((1-t)*a+t*b)+t*t*t
export type Curve=NonNullable<Key['curve']>
export function curveFor(k:Key):Curve{
  switch(k.ease){case 'bezier':return k.curve??[.42,0,.58,1]; case 'both':return [.42,0,.58,1];case 'in':return [.42,0,1,1];case 'out':return [0,0,.58,1];default:return [0,0,1,1]}
}
function solve(x:number,[a,,b]:Curve) {
  let lo=0,hi=1
  for(let i=0;i<22;i++){const m=(lo+hi)/2;if(bez(a,b,m)<x)lo=m;else hi=m}
  return (lo+hi)/2
}
function mix(a:Value,b:Value,t:number):Value{
  if(typeof a==='number'&&typeof b==='number')return a+(b-a)*t
  if(typeof a==='string'&&typeof b==='string'&&/^#[\da-f]{6}$/i.test(a)&&/^#[\da-f]{6}$/i.test(b)){
    return '#'+[1,3,5].map(i=>Math.round(clamp(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t,0,255)).toString(16).padStart(2,'0')).join('')
  }
  return a
}
export function sample(keys:Key[],t:number):Value {
  if(t<=keys[0].t+eps)return keys[0].value
  let lo=0,hi=keys.length
  while(hi-lo>1){const i=(lo+hi)>>1;if(keys[i].t<=t+eps)lo=i;else hi=i}
  const a=keys[lo],b=keys[hi]
  if(!b||a.ease==='hold'||t<=a.t+eps)return a.value
  const x=(t-a.t)/(b.t-a.t)
  if(a.ease==='linear')return mix(a.value,b.value,x)
  const p=curveFor(a)
  return mix(a.value,b.value,bez(p[1],p[3],solve(x,p)))
}
export function evaluate(c:Clip,t:number):Clip{
  let v=c
  const levels=new Set<string>()
  for(const [path,keys] of Object.entries(c.keys)){
    if(!keys.length)continue
    v=assign(v,path,sample(keys,t))
    if(path.includes('.grade.levels.'))levels.add(path.slice(0,path.lastIndexOf('.')))
  }
  for(const row of levels){
    const n=(i:number)=>Number(getValue(v,row+'.'+i))
    const low=clamp(Math.round(n(0)),0,254),out=clamp(Math.round(n(3)),0,255)
    ;[low,clamp(n(1),.1,10),clamp(Math.round(n(2)),low+1,255),out,clamp(Math.round(n(4)),out,255)].forEach((val,i)=>{v=assign(v,row+'.'+i,val)})
  }
  return v
}
function put(c:Clip,path:string,t:number,value:Value):Clip {
  const keys=(c.keys[path]??[]).slice()
  const i=keys.findIndex(k=>Math.abs(k.t-t)<eps)
  if(i<0)keys.push({t,value,ease:path==='text.content'?'hold':'linear'})
  else keys[i]={...keys[i],value}
  return {...c,keys:{...c.keys,[path]:keys.sort((a,b)=>a.t-b.t)}}
}
export function setValue(c:Clip,path:string,local:number,value:Value):Clip{
  return c.keys[path]?.length?put(c,path,clamp(local,0,c.duration),value):assign(c,path,value)
}
export function toggleKey(c:Clip,path:string,local:number):Clip{
  const t=clamp(local,0,c.duration),value=getValue(evaluate(c,t),path)
  if(value===undefined)return c
  const list=c.keys[path]??[]
  if(!list.some(k=>Math.abs(k.t-t)<eps))return put(c,path,t,value)
  const keys={...c.keys,[path]:list.filter(k=>Math.abs(k.t-t)>=eps)}
  if(keys[path].length)return {...c,keys}
  delete keys[path]
  return assign({...c,keys},path,value)
}

// De Casteljau subdivision keeps both sides of an eased animation unchanged at the cut.
function insertBoundary(keys:Key[],t:number):Key[]{
  if(keys.some(k=>Math.abs(k.t-t)<eps))return keys
  const i=keys.findIndex(k=>k.t>t)
  if(i<=0)return keys
  const a=keys[i-1], b=keys[i],mid:Key={t,value:sample(keys,t),ease:a.ease}
  const left={...a}
  if(a.ease!=='linear'&&a.ease!=='hold'){
    const p=curveFor(a),dt=b.t-a.t
    // A sharp curve can have crossed handles. Splitting directly near either
    // endpoint can put the normalized opposite tangent outside the project
    // format's 0..1 range. Its two parametric halves have monotone handles.
    const middle=a.t+dt*bez(p[0],p[2],.5)
    if((p[0]>p[2]||p[1]>p[3])&&Math.abs(t-middle)>eps&&dt>16*eps){
      return insertBoundary(insertBoundary(keys,middle),t)
    }
    const u=Math.abs(t-middle)<1e-12 ? .5 : solve((t-a.t)/dt,p)
    mid.value=mix(a.value,b.value,bez(p[1],p[3],u))
    function axis(m:number,n:number){
      const l=m*u, r=n+(1-n)*u, d=m+(n-m)*u
      const s=l+(d-l)*u,h=d+(r-d)*u, v=s+(h-s)*u
      return [l/(v||1),s/(v||1),(h-v)/(1-v||1),(r-v)/(1-v||1)]
    }
    const x=axis(p[0],p[2]),y=axis(p[1],p[3])
    left.ease=mid.ease='bezier'
    const unit=(v:number)=>clamp(v,0,1)
    left.curve=[unit(x[0]),unit(y[0]),unit(x[1]),unit(y[1])]
    mid.curve=[unit(x[2]),unit(y[2]),unit(x[3]),unit(y[3])]
  }
  return [...keys.slice(0,i-1),left,mid,...keys.slice(i)]
}
export function sliceClip(c:Clip,from:number,to:number):Clip{
  const keys:Clip['keys']={}
  for(const [p,list] of Object.entries(c.keys)){
    if(!list.length)continue
    const kk=insertBoundary(insertBoundary(list,from),to).filter(k=>k.t>=from-eps&&k.t<=to+eps)
    keys[p]=kk.length?kk.map(k=>({...k,t:clamp(k.t-from,0,to-from)})):[{t:0,value:sample(list,from),ease:'linear'}]
  }
  return {...c,keys,start:c.start+from,duration:to-from,offset:Math.max(0,c.offset+from*c.speed),
    fadeIn:clamp(c.fadeIn,0,to-from),fadeOut:clamp(c.fadeOut,0,to-from),audioIn:clamp(c.audioIn,0,to-from),audioOut:clamp(c.audioOut,0,to-from)}
}
export function splitClip(c:Clip,local:number):[Clip,Clip]{
  return [{...sliceClip(c,0,local),fadeOut:0,audioOut:0},{...sliceClip(c,local,c.duration),id:uid(),fadeIn:0,audioIn:0}]
}
export function audioGains(c:Clip,s:Sequence,t:number):[number,number]{
  const track:Track=s.tracks[c.track]
  if(c.muted||track.muted||(!track.solo&&s.tracks.some(r=>r.solo)))return [0,0]
  const gain=clamp(c.keys.volume?.length?Number(sample(c.keys.volume,t)):c.volume,0,200)*track.volume/10000
  const pan=clamp(c.keys.pan?.length?Number(sample(c.keys.pan,t)):c.pan,-100,100)/100
  const level=gain*clamp(Math.min(1,c.audioIn?t/c.audioIn:1,c.audioOut?(c.duration-t)/c.audioOut:1),0,1)
  return [level*Math.min(1,1-pan),level*Math.min(1,1+pan)]
}
