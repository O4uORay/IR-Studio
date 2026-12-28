import { tr as ui } from './uiLanguage.ts'
import type {Layer,Stack} from './artRenderer'
export const siblings=(ls:Layer[],parent?:string)=>ls.filter(l=>l.parent===parent)
export const complex=(ls:Layer[])=>ls.some(l=>l.raster||l.group||l.clip||l.parent||l.alphaLock||l.strokes.some(s=>s.atop))
export function rows(ls:Layer[],folded=new Set<string>(),parent?:string,depth=0):{l:Layer;depth:number}[]{
 return siblings(ls,parent).reverse().flatMap(l=>[{l,depth},...(l.group&&!folded.has(l.id)?rows(ls,folded,l.id,depth+1):[])])
}
export function ancestors(ls:Layer[],l:Layer){
 const path:Layer[]=[]
 while(l.parent){
   const p=ls.find(a=>a.id===l.parent)
   if(!p?.group||path.includes(p)||path.length>=6)throw Error(ui("图层组结构无效或超过六级"))
   path.push(p);l=p
 }
 return path
}
export function blocked(ls:Layer[],l:Layer){
 return [l,...ancestors(ls,l)].some(a=>a.locked||!a.visible)
}
export function affected(ls:Layer[],ids:string[]){
 return ls.filter(l=>ids.includes(l.id)||ancestors(ls,l).some(a=>ids.includes(a.id)))
}
export function rootSelection(ls:Layer[],ids:string[]){
 return ls.filter(l=>ids.includes(l.id)&&!ancestors(ls,l).some(a=>ids.includes(a.id)))
}
export function validate(ls:Layer[]){
 if(!ls.length||ls.length>48||new Set(ls.map(l=>l.id)).size!==ls.length)throw Error(ui("图层数量或标识无效"))
 for(const l of ls){
   if(!l.id||!Array.isArray(l.strokes)||l.group&&(l.strokes.length||l.parts))throw Error(ui("图层内容无效"))
   if(l.raster&&(!/^[0-9A-F]{64}$/.test(l.raster.key)||l.group||
      (l.raster.affine&&(l.raster.affine.length!==6||!l.raster.affine.every(Number.isFinite)))))throw Error('图层资源标识或变换无效')
   const depth=ancestors(ls,l).length
   if(l.group&&depth>=6)throw Error(ui("文件夹最多嵌套六级"))
   if(l.clip){
     const peers=siblings(ls,l.parent)
     if(!peers.indexOf(l)||l.group)throw Error(ui("剪贴层需要同组下方的底层"))
   }
 }
}
export function move(ls:Layer[],ids:string[],parent?:string,anchor?:Layer,above=true){
 const roots=rootSelection(ls,ids),tree=affected(ls,ids)
 if(tree.some(l=>l.id===parent||l===anchor||l.locked)||roots.some(l=>ancestors(ls,l).some(p=>p.locked)))throw Error(ui("不能移动锁定图层或移入自身"))
 const rest=ls.filter(l=>!roots.includes(l))
 const pos=anchor?rest.indexOf(anchor)+Number(above):rest.length
 rest.splice(pos,0,...roots.map(l=>({...l,parent})))
 validate(rest)
 return rest
}
export function clipBase<T extends {parent?:string;clip?:boolean}>(ls:T[],l:T){
 const peers=ls.filter(a=>a.parent===l.parent)
 return peers.slice(0,peers.indexOf(l)).reverse().find(a=>!a.clip)
}
export function preserveClips(prev:Layer[],next:Layer[]){
 for(const l of next.filter(a=>a.clip)){
   const old=prev.find(a=>a.id===l.id)
   if(old?.clip&&clipBase(prev,old)?.id!==clipBase(next,l)?.id)throw Error(ui("请一并选择底层及剪贴层，或先取消剪贴"))
 }
}
export function pick(p:Stack,ids:string[],active:string):Stack{
 return {...p,active,selection:ids.includes(active)?ids:[active]}
}
export function selectedIds(p:Stack){return p.selection?.includes(p.active)?p.selection:[p.active]}
