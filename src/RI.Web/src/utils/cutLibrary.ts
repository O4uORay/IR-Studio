import type { CustomSidebarFilter, Snapshot, SubfolderNode } from '../types.ts'
import { normalizePath } from './normalizePath.ts'
import { orderPhoneAlbums,readPhoneAlbumOrder } from './phoneAlbumOrder.ts'
import { mergeRecentViews } from './recentViews.ts'
import { MUSIC_ROOT_ID } from './categoryAlbums.ts'
import { aggregateMusic } from './audioSmartAggregation.ts'
import type { AudioMetaEntry } from './audioLibraryAggregation.ts'
import { phoneMuted } from './phoneVisibility.ts'
import type { Asset, FolderNode } from '../types.ts'
import { sanitizeCategoryAlbums } from './categoryAlbums.ts'
export type PickerConfig = { privacy?: { privateIds?: number[] }; categoryAlbumsV1?: unknown; folders?:{ mutedPaths?:string[] }; phoneAlbumOrderV1?:unknown; sidebar?:{hiddenSections?:string[];customFilters?:CustomSidebarFilter[]} }
export const canSendToCut = (a:Asset, privateIds:ReadonlySet<number>) =>
  !a.hidden && !privateIds.has(a.id) && (a.kind==='image'||a.kind==='video'||a.kind==='audio')

/** Resolve fresh host IDs, never hand paths from picker input to the editor. */
export function resolveCutPaths(assets:Asset[], privateIds:ReadonlySet<number>, ids:unknown, muted?:ReadonlySet<string>):string[] {
  if(!Array.isArray(ids)||!ids.length)return []
  const wanted=new Set(ids.filter(Number.isSafeInteger))
  const found=new Map<number,string>()
  for(const a of assets) if(wanted.has(a.id)&&canSendToCut(a,privateIds)&&!(muted&&phoneMuted(muted,a.phoneAlbumKey)))found.set(a.id,a.path)
  return [...new Set([...wanted].flatMap(id=>found.has(id)?[found.get(id)!]:[]))]
}
export type PickerScope = 'phone'|'music'|'smart'|`phone:${string}`|`node:${number}`|`sub:${string}`|`custom:${string}`|'all'|'image'|'video'|'audio'|'favorite'|'recent'|`folder:${number}`|`album:${string}`
export type PickerOrder = 'default'|'new'|'old'|'name'|'size'
export function publicAssets(assets:Asset[],config:PickerConfig) {
  const ids=config.privacy?.privateIds
  if(ids!==undefined && (!Array.isArray(ids)||ids.some(id=>!Number.isSafeInteger(id))))throw Error('无法确认私密相册范围')
  const excluded=new Set(ids)
  const paths = config.folders?.mutedPaths
  const muted = new Set<string>(Array.isArray(paths) ? paths.filter(p=>typeof p==='string').map(p=>p.toLowerCase()) : [])
  return assets.filter(a=>canSendToCut(a,excluded)&&!phoneMuted(muted,a.phoneAlbumKey))
}
type SourceOptions=PickerConfig & { subfolders?:SubfolderNode[]; phoneFolderIds?:number[] }
export type PickerNode={key:PickerScope;name:string;parent?:PickerScope;path?:string;muted?:boolean;section:'album'|'folder'|'phone'|'custom'}

export function buildPicker(snap:Pick<Snapshot,'assets'|'folders'|'subfolders'|'phoneFolderIds'|'recentViews'|'recentAssetPaths'>,config:PickerConfig){
  const ranked=snap.recentViews?mergeRecentViews(snap.recentViews,[]).map(row=>row.path):snap.recentAssetPaths??[]
  // Gallery truncates to 200 indexed paths before applying hidden / private filters.
  const indexed=ranked.length?new Set(snap.assets.map(a=>a.path)):undefined
  const recent=[...new Set(ranked)].filter(path=>indexed?.has(path)).slice(0,200)
  return makeSources(publicAssets(snap.assets,config),snap.folders,config.categoryAlbumsV1,recent,
    {...config,phoneFolderIds:snap.phoneFolderIds,subfolders:snap.subfolders})
}

export function makeSources(items:Asset[],folders:FolderNode[],raw:unknown,recent:string[],options:SourceOptions={}){
  const byId=new Map<number,Asset>(),byPath=new Map<string,Asset>()
  const groups=new Map<PickerScope,Asset[]>()
  const nodes:PickerNode[]=[]
  const hidden=new Set(options.sidebar?.hiddenSections)
  const append=(key:PickerScope,a:Asset)=>{
    const group=groups.get(key)
    if(group)group.push(a)
    else groups.set(key,[a])
  }
  const rules=new Set((options.folders?.mutedPaths??[]).filter(p=>typeof p==='string'&&p).map(p=>normalizePath(p).toLowerCase()))
  const muted=[...rules].filter(p=>!p.startsWith('phone:')).sort((a,b)=>b.length-a.length)
  const inside=(path:string,root:string)=>root===path||path.startsWith(root+'/')
  const phoneFolders=new Set(options.phoneFolderIds)
  const subs=options.subfolders??[]
  const cameras=subs.filter(s=>!!s.remotePath)
  for(const s of cameras)phoneFolders.add(s.folderId)
  const dirs=folders.filter(d=>d.linkedFolderId==null||!phoneFolders.has(d.linkedFolderId))
  const workspace=new Map<number,PickerNode>()
  const linked=new Map<number,PickerNode>()
  const byKey=new Map<PickerScope,PickerNode>()
  const byDir=new Map<string,PickerNode[]>()
  for(const dir of dirs){
    const path=dir.rootPath?normalizePath(dir.rootPath):undefined
    const key:PickerScope=dir.linkedFolderId==null?`node:${dir.id}`:`folder:${dir.linkedFolderId}`
    const item:PickerNode={key,name:dir.name,section:'folder',path,muted:!!path&&rules.has(path)}
    byKey.set(key,item)
    workspace.set(dir.id,item)
    if(dir.linkedFolderId!=null)linked.set(dir.linkedFolderId,item)
    nodes.push(item)
  }
  for(const dir of dirs)if(dir.parentId!=null)workspace.get(dir.id)!.parent=workspace.get(dir.parentId)?.key
  const subKey=(id:number,path:string):PickerScope=>`sub:${id}:${normalizePath(path)}`
  for(const s of subs){
    const root=workspace.get(s.workspaceNodeId)
    if(s.remotePath||!root||phoneFolders.has(s.folderId))continue
    const path=normalizePath(s.path)
    const entry:PickerNode={key:subKey(s.workspaceNodeId,path),name:s.name,path,section:'folder',
      parent:s.parentPath?subKey(s.workspaceNodeId,s.parentPath):root.key,muted:rules.has(path)}
    const siblings=byDir.get(path)??[]
    siblings.push(entry)
    byDir.set(path,siblings)
    nodes.push(entry)
  }

  // Walk only the real ancestors of each asset. Muted folders are accessible
  // by explicit navigation, but excluded from summaries and higher folders.
  const all:Asset[]=[]
  groups.set('all',all)
  for(const a of items){
    byId.set(a.id,a)
    const phone=a.phoneAlbumKey
    const path=muted.length||(!phone&&byDir.size)?normalizePath(a.path):''
    const blocker=muted.find(root=>inside(path,root))
    if(!blocker){
      all.push(a)
      if(recent.length)byPath.set(a.path,a)
      if(a.kind==='image'||a.kind==='video'||a.kind==='audio')append(a.kind,a)
      if(a.favorite)append('favorite',a)
      if(phone){append('phone',a);append(`phone:${phone}`,a)}
    }
    if(phone||phoneFolders.has(a.folderId))continue
    let folder=linked.get(a.folderId)
    for(let depth=0;folder&&depth<dirs.length;depth++){
      if(!blocker||folder.path&&inside(folder.path,blocker))append(folder.key,a)
      folder=folder.parent?byKey.get(folder.parent):undefined
    }
    for(let i=path.lastIndexOf('/');i>0;i=path.lastIndexOf('/',i-1)){
      if(blocker&&i<blocker.length)break
      const matches=byDir.get(path.slice(0,i))
      if(matches)for(const sub of matches)append(sub.key,a)
    }
  }
  for(const view of orderPhoneAlbums(cameras,readPhoneAlbumOrder(options.phoneAlbumOrderV1))){
    const key:PickerScope=`phone:${view.id}`
    if(groups.has(key))nodes.push({key,name:view.name,parent:'phone',section:'phone'})
  }
  for(const path of new Set(recent)){
    const a=byPath.get(path)
    if(a)append('recent',a)
  }
  // An explicit playlist or music membership is independent of folder muting.
  // byId excludes private, trashed and disabled Phone assets for every scope.
  const albums=sanitizeCategoryAlbums(raw)
  for(const album of albums){
    const key:PickerScope=album.id===MUSIC_ROOT_ID?'music':`album:${album.id}`
    const picks:Asset[]=[]
    for(const id of album.assetIds){
      const a=byId.get(id)
      if(a&&(!album.mediaType||a.kind===album.mediaType))picks.push(a)
    }
    groups.set(key,picks)
    if(key==='music')continue
    const parent:PickerScope|undefined=album.musicGroup?'smart':album.parentId?`album:${album.parentId}`:album.mediaType
    nodes.push({key,parent,name:album.name,section:'album'})
  }
  groups.set('smart',groups.get('music')??[])
  for(const f of options.sidebar?.customFilters??[]){
    if(f.group!=='library')continue
    const key:PickerScope=`custom:${f.id}`,term=f.tagQuery?.toLowerCase()
    groups.set(key,all.filter(a=>(!f.aiOnly||a.hasAi)&&(!f.mediaKinds?.length||f.mediaKinds.some(k=>k===a.kind))&&
      (!term||a.name.toLowerCase().includes(term)||a.path.toLowerCase().includes(term))))
    nodes.push({key,name:f.name,section:'custom'})
  }
  return {groups,albums,dirs,byId,nodes,hidden}
}
export function musicGroups(data:ReturnType<typeof makeSources>,metadata:Record<string,AudioMetaEntry>){
  return aggregateMusic(data.groups.get('music')??[],metadata,{},data.albums)
}
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
export function filteredAssets(items:Asset[],query:string,order:PickerOrder,kind:'all'|'image'|'video'|'audio') {
  const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const filtered=(kind==='all'&&!terms.length)?items:items.filter(a=>(kind==='all'||a.kind===kind)&&terms.every(t=>(a.name+' '+(a.artist??'')+' '+(a.album??'')).toLowerCase().includes(t)))
  if(order==='default')return filtered
  return [...filtered].sort((a,b)=>order==='name'?collator.compare(a.name,b.name):order==='size'?b.sizeBytes-a.sizeBytes:(order==='old'?1:-1)*(a.modifiedAt-b.modifiedAt))
}
export function togglePick(ids:ReadonlySet<number>,items:Asset[],index:number,anchor:number|undefined,range:boolean){
  const pick=new Set(ids)
  const next=items[index]
  if(!next)return pick
  const i=range&&anchor!==undefined?items.findIndex(a=>a.id===anchor):-1
  if(i>=0){for(let j=Math.min(i,index);j<=Math.max(i,index);j++)pick.add(items[j].id)}
  else if(pick.has(next.id))pick.delete(next.id)
  else pick.add(next.id)
  return pick
}


