import {tr as ui} from '../utils/uiLanguage.ts'
import {cloneCreativeLayer,type CreativeLayer} from './creativeLayers.ts'

export const maxCreativeLayers=32
export function selectCreative(layers:readonly CreativeLayer[],ids:string[],activeId:string,nextId:string,range=false,multiple=false){
  if(!layers.some(l=>l.id===nextId))throw Error(ui('图层已移除'))
  const anchor=layers.findIndex(l=>l.id===activeId)
  const point=layers.findIndex(l=>l.id===nextId)
  if(range&&anchor>=0)return layers.slice(Math.min(anchor,point),Math.max(anchor,point)+1).map(l=>l.id)
  if(!multiple)return [nextId]
  const result=ids.includes(nextId)&&ids.length>1?ids.filter(i=>i!==nextId):Array.from(new Set([...ids,nextId]))
  return layers.filter(l=>result.includes(l.id)).map(l=>l.id)
}
export function spliceCreative(layers:CreativeLayer[],selected:string[],items:CreativeLayer[]){
  if(!items.length)throw Error(ui('未找到可添加的图层'))
  if(layers.length+items.length>maxCreativeLayers)throw Error(ui('最多支持 32 个图层，当前操作未应用'))
  const at=layers.reduce((n,l,i)=>selected.includes(l.id)?i:n,-1)
  const index=at<0?layers.length:at+1
  const next=layers.slice()
  next.splice(index,0,...items)
  if(new Set(next.map(l=>l.id)).size!==next.length)throw Error(ui('图层标识重复'))
  return {layers:next,ids:items.map(l=>l.id)}
}
export function duplicateCreative(layers:CreativeLayer[],ids:string[],base?:CreativeLayer){
  const copies=layers.filter(l=>ids.includes(l.id)).map(l=>{
    if(l.kind==='base'&&!base)throw Error(ui('原图必须先生成独立副本'))
    const copy=cloneCreativeLayer(l.kind==='base'?base!:l)
    return {...copy,name:(l.name+ui(' 副本')).slice(0,48),locked:false}
  })
  return spliceCreative(layers,ids,copies)
}
export function removeCreative(layers:CreativeLayer[],ids:string[]){
  const items=layers.filter(l=>ids.includes(l.id))
  if(!items.length||items.some(l=>l.kind==='base'||l.locked))throw Error(ui('无法移除原图或锁定图层'))
  const next=layers.filter(l=>!ids.includes(l.id))
  return {layers:next,ids:[next[Math.max(0,layers.indexOf(items[0])-1)].id]}
}
export function moveCreative(layers:CreativeLayer[],ids:string[],from:number,to:number) {
  const source=layers[from],target=layers[to]
  if(!source||!target)throw Error(ui('图层已移除'))
  const chosen=ids.includes(source.id)?layers.filter(l=>ids.includes(l.id)):[source]
  if(chosen.some(l=>l.locked))throw Error(ui('请先解锁图层'))
  if(chosen.includes(target))return layers
  const next=layers.filter(l=>!chosen.includes(l))
  next.splice(next.indexOf(target)+Number(to>from),0,...chosen)
  return next
}
export const transformable=(l:CreativeLayer)=>!l.locked&&l.visible&&(l.kind==='image'||l.kind==='text'||l.kind==='mark')
export function transformCreative(layers:CreativeLayer[],ids:string[],width:number,height:number,
    dx:number,dy:number,k=1,degrees=0,center?:{x:number;y:number}) {
  const chosen=layers.filter(l=>ids.includes(l.id)&&transformable(l))
  if(!chosen.length||!Number.isFinite(dx+dy+k+degrees)||k<=0||width<=0||height<=0)throw Error(ui('先选择可移动的图片或文字'))
  const x=center?.x??chosen.reduce((n,l)=>n+(l.x??.5)*width,0)/chosen.length
  const y=center?.y??chosen.reduce((n,l)=>n+(l.y??.5)*height,0)/chosen.length
  const cos=Math.cos(degrees*Math.PI/180)*k,sin=Math.sin(degrees*Math.PI/180)*k
  return layers.map(l=>{
    if(!chosen.includes(l))return l
    const ox=(l.x??.5)*width-x,oy=(l.y??.5)*height-y
    const point=<P extends {x:number;y:number}>(p:P)=>{
      const x0=p.x*width-x,y0=p.y*height-y
      return {...p,x:(x+x0*cos-y0*sin+dx)/width,y:(y+x0*sin+y0*cos+dy)/height}
    }
    const m=l.mask
    const mask=m&&{...m,
      shape:m.shape&&{...point(m.shape),width:Math.min(4,Math.max(.001,m.shape.width*k)),height:Math.min(4,Math.max(.001,m.shape.height*k)),
        rotation:((m.shape.rotation+degrees+540)%360)-180},
      path:m.path.map(c=>({...c,points:c.points.map(p=>({...point(p),a:p.a&&point(p.a),b:p.b&&point(p.b)}))})),
      strokes:m.strokes?.map(s=>({...s,radius:Math.min(2,s.radius*k),points:s.points.map(p=>point(p))}))}
    return {...l,...(mask?{mask}:{}),x:(x+ox*cos-oy*sin+dx)/width,y:(y+ox*sin+oy*cos+dy)/height,
      scale:Math.min(8,Math.max(.05,(l.scale??1)*k)),rotation:(((l.rotation??0)+degrees+180)%360+360)%360-180}
  })
}
