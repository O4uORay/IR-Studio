import {mediaDirectory as songFolder,normalizePath} from '../utils/normalizePath.ts'
import type {Asset} from '../types'
import type {AudioPlayMode} from '../utils/mediaPlayerSettings'
export type Song=Pick<Asset,'name'|'path'|'id'|'extension'|'thumbUrl'|'sizeBytes'|'kind'|'folderId'>
export type Queue={items:Song[];custom:boolean;folder:string}
export const emptyQueue=():Queue=>({items:[],custom:false,folder:''})
export const same=(a:string,b:string)=>normalizePath(a)===normalizePath(b)
export {songFolder}
export function intoQueue(q:Queue,song:Song,current:string,next:boolean):Queue{
 if(same(song.path,current))return q
 const items=q.items.filter(s=>!same(s.path,song.path))
 const index=items.findIndex(s=>same(s.path,current))
 items.splice(next&&index>=0?index+1:items.length,0,song)
 return {...q,custom:true,items}
}
export function reconcile(q:Queue,active:Song,listing:Song[],action:string):Queue{
 const folder=songFolder(active.path)
 const exists=q.items.some(s=>same(s.path,active.path))
 if(action==='replace'||!q.items.length||(!q.custom&&folder!==q.folder&&action!=='navigate')){
  return {folder,custom:false,items:listing.some(s=>same(s.path,active.path))?listing:[active,...listing]}
 }
 if(q.custom||action==='navigate'){
   if(exists)return q
   return {...q,items:[...q.items,active]}
 }
 if(folder===q.folder&&listing.length)return {folder,custom:false,items:listing}
 return exists?q:{...q,items:[...q.items,active]}
}
export function nextInQueue(q:Queue,path:string,mode:AudioPlayMode,delta:number,random=Math.random){
 const i=q.items.findIndex(s=>same(s.path,path)),n=q.items.length
 if(n<2||i<0)return q.items[0]
 if(mode==='shuffle'&&delta>0)return q.items[(i+1+Math.floor(random()*(n-1)))%n]
 return q.items[(i+delta+n)%n]
}
export function reorder(q:Queue,index:number,target:number){
 if(index<0||target<0||index>=q.items.length||target>=q.items.length||index===target)return q
 const items=q.items.slice(),[song]=items.splice(index,1);items.splice(target,0,song)
 return {...q,items,custom:true}
}
