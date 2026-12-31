import {builtins,isWeight,primaryFamily,resolveBundledFamily} from './fontRender.ts'

export type Family={
  family:string; name:string; aliases:string[]; weights:number[]
  cjk:boolean; latin:boolean; variable?:[number,number]; italic:boolean; bundled?:boolean
}
export type FontPatch={fontFamily:string; fontWeight:number; bold:boolean}
export type FontTab='all'|'favorites'|'recent'|'cjk'|'latin'
export type Choices={favorites:string[]; recent:string[]; revision:number}
export const emptyChoices:Choices={favorites:[],recent:[],revision:0}
export const fontKey=(name:string)=>name.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g,'')
const common:Record<string,string>={'Microsoft YaHei UI':'微软雅黑 UI','Microsoft JhengHei UI':'微软正黑体 UI','Microsoft YaHei':'微软雅黑','KaiTi':'楷体','FangSong':'仿宋','SimHei':'黑体','SimSun':'宋体'}
const basic=[250,300,350,400,500,600,700,800,900]
export function buildCatalog(installed:Family[]){
 const map=new Map<string,Family>()
 for(const row of installed){
   if(!row.family||row.family.startsWith('@')||!row.weights?.length||resolveBundledFamily(row.family)!==row.family)continue
   const name=row.name===row.family&&common[row.family]||row.name
   map.set(row.family.toLowerCase(),name===row.name?row:{...row,name,aliases:[...row.aliases,name]})
 }
 for(const face of builtins){
   const k=face.family.toLowerCase(),other=map.get(k)
   map.set(k,{family:face.family,name:face.name,weights:basic,variable:[250,900],italic:false,
     aliases:[...new Set([face.family,face.name,...(other?.aliases??[]),face.name.replace(/\s*(简体 )?VF$/,'')])],
     cjk:true,latin:true,bundled:true})
 }
 const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
 return [...map.values()].sort((a,b)=>Number(!!b.bundled)-Number(!!a.bundled)||collator.compare(a.name,b.name))
}
export function findFamily(rows:readonly Family[],value:string){
 const primary=primaryFamily(value).toLowerCase()
 return rows.find(f=>f.family.toLowerCase()===primary)||rows.find(f=>f.name.toLowerCase()===primary)
  ||rows.find(f=>f.aliases.some(a=>a.toLowerCase()===primary))
}
export function visibleFamilies(rows:readonly Family[],tab:FontTab,query:string,prefs:Choices){
 const tokens=query.trim().split(/\s+/).map(fontKey).filter(Boolean)
 const matches=(row:Family)=>!tokens.length||tokens.every(t=>[row.family,row.name,...row.aliases].some(alias=>fontKey(alias).includes(t)))
 const byName=new Map(rows.map(row=>[row.family,row]))
 let available:Family[]
 if(tab==='favorites'||tab==='recent'){
   available=[...new Set(prefs[tab].map(resolveBundledFamily))].map(name=>byName.get(name)).filter((r):r is Family=>!!r)
 }else available=rows.filter(row=>tab==='all'||row[tab])
 const out=available.filter(matches)
 if(!tokens.length)return out
 const exact=fontKey(query)
 function score(r:Family){
   if([r.family,r.name].some(n=>fontKey(n)===exact))return 0
   if(r.aliases.some(n=>fontKey(n)===exact))return 1
   if([r.family,r.name,...r.aliases].some(n=>fontKey(n).startsWith(exact)))return 2
   return 3
 }
 return out.sort((a,b)=>score(a)-score(b))
}
export function availableWeights(row:Family){
 const range=row.variable
 const values=row.weights.filter(isWeight)
 if(range)values.push(range[0],range[1],...basic.filter(n=>n>=range[0]&&n<=range[1]),...([100,200].filter(n=>n>=range[0]&&n<=range[1])))
 return [...new Set(values)].sort((a,b)=>a-b)
}
export function chooseWeight(row:Family,current:number){
 if(row.variable)return Math.max(row.variable[0],Math.min(current,row.variable[1]))
 return row.weights.reduce((best,n)=>Math.abs(n-current)<Math.abs(best-current)?n:best)
}
export function weightPatch(family:string,n:number):FontPatch{
 return {fontFamily:family,fontWeight:n,bold:n>=600}
}
const names:Record<number,[string,string]>={
 100:['极细','Thin'],200:['特细','Extra Light'],250:['纤细','Extra Light'],300:['细体','Light'],350:['次细','Demi Light'],
 400:['常规','Regular'],500:['中等','Medium'],600:['半粗','Semibold'],700:['粗体','Bold'],800:['特粗','Extra Bold'],900:['特黑','Black']
}
export function weightLabel(n:number,en:boolean){
 const words=names[n]
 return words?words[en?1:0]:en?'Weight':'字重'
}
export function previewSample(row:Family,text:string){
 const clean=text.replace(/\s+/g,' ').trim().slice(0,40)
 if(row.cjk)return clean||'春日序曲 Aa'
 if(row.latin && /[a-z]/i.test(clean)&&!/[\u3000-\u9fff]/.test(clean))return clean
 return 'Aa Bb 0123'
}
