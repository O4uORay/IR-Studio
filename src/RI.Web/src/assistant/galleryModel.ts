import {tr as ui, inEnglish} from '../utils/uiLanguage.ts'
import type { Asset } from '../types.ts'
import { normalizePath } from '../utils/normalizePath.ts'
import { normalizeAudioTrackInfo, type AudioMetaEntry } from '../utils/audioLibraryAggregation.ts'
import { readAssetNote, updateAssetNote } from '../utils/assetNotes.ts'
import { terms, type ImageCharacters } from '../utils/imageCharacters.ts'
import {
  addAssetsToCategoryAlbum, addAssetsToMusicGroup, changeMusicMembership, createCategoryAlbum,
  createMusicGroup, MUSIC_ROOT_ID, type CategoryAlbum
} from '../utils/categoryAlbums.ts'

export type Scope = 'visible' | 'selection'
export type Source = 'local' | 'mcp' | 'chat'
type Args = Record<string, unknown>
type Notes = Record<string,string>
type Tags = Record<string,string[]>
type Audio = Record<string,AudioMetaEntry>
export interface GalleryState {
  ready: boolean
  activeImage?: Asset
  assets: Asset[]
  privateIds: ReadonlySet<number>
  selected: ReadonlySet<string>
  muted: ReadonlySet<string>
  phoneFolders: ReadonlySet<number>
  albums: CategoryAlbum[]
  audio: Audio
  notes: Notes
  people: ImageCharacters
  dims: Record<string,{ w:number; h:number }>
}
export type Patch =
  | {kind:'album';before:CategoryAlbum[];after:CategoryAlbum[]}
  | {kind:'note';before:Notes;after:Notes}
  | {kind:'tag';before:Tags;after:Tags}

interface Plan {
  patch: Patch
  title: string
  summary: string
  count: number
}
interface Draft extends Plan {
  scope: Scope
  items: Asset[]
}
export interface Ports {
  tags(ids:number[]):Promise<Tags>
  audio(ids:number[]):Promise<Audio>
  video(id:number):Promise<{width:number;height:number;seconds:number}|null>
  save(patch:Patch,verify:()=>void):Promise<void>
  drop(id:string):void
}

const stale = '素材、授权范围或整理内容已经变化，请重新生成方案'
const outside = '素材不在当前授权范围内'
function check(ok: unknown, message=ui('参数无效')): asserts ok {
  if (!ok) throw Error(ui(message))
}
function integer(value:unknown,min:number,max=Number.MAX_SAFE_INTEGER){
  check(typeof value==='number' && Number.isSafeInteger(value) && value>=min && value<=max)
  return value
}
function text(value:unknown,max=128) {
  if (value===undefined || value===null) return ''
  check(typeof value==='string' && value.length<=max && !value.includes('\0'))
  return value.trim()
}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase()
const clean=(s:string)=>s.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,256)
const label=(a:Asset)=>clean(a.name.split(/[\\/]/).pop()??'')
const selected=(s:GalleryState,a:Asset)=>s.selected.has(a.path)

// Recheck even when the view itself is filtered. A user can navigate into a
// muted folder or the private/trash pages without authorizing an assistant.
export function allowedItems(s:GalleryState,scope:Scope) {
  check(s.ready,ui('图库尚未就绪'))
  check(scope==='selection'||scope==='visible',ui('无效的图库范围'))
  const roots=[...s.muted].filter(path=>!path.startsWith('phone:')).map(normalizePath)
  return s.assets.filter(a=>{
    if (a.hidden || a.phoneAlbumKey || s.phoneFolders.has(a.folderId) || s.privateIds.has(a.id) ||
      (scope==='selection'&&!selected(s,a)) || !['image','audio','video'].includes(a.kind))return false
    if(!roots.length)return true
    const path=normalizePath(a.path)
    return !roots.some(root=>path===root||path.startsWith(root+'/'))
  })
}
function authorizedAlbums(s:GalleryState,assets:Asset[],scope:Scope) {
  const ids=new Set(assets.map(a=>a.id))
  const list=[]
  for(const album of s.albums){
    const count=album.assetIds.reduce((n,id)=>n+Number(ids.has(id)),0)
    if(count||(assets.length>0&&!album.assetIds.length&&scope==='visible')){
      list.push({id:album.id,name:clean(album.name),kind:album.mediaType??'all',musicGroup:album.musicGroup,count})
    }
  }
  return list
}
function characters(s:GalleryState,id:number){
  return (s.people[id]??[]).filter(r=>r.status==='confirmed')
}
function describe(s:GalleryState,a:Asset,audio:Audio) {
  const dim=s.dims[a.id]
  const track=a.kind==='audio'?normalizeAudioTrackInfo(a,audio):undefined
  return {id:a.id,name:label(a),kind:a.kind,width:a.width||dim?.w,height:a.height||dim?.h,
    durationSec:track?.durationSec??a.durationSec??undefined,
    ...(track&&{artist:clean(track.artist),album:clean(track.album),title:clean(track.title)}),
    favorite:a.favorite,sizeBytes:a.sizeBytes,selected:selected(s,a)}
}
function matches(s:GalleryState,a:Asset,q:string,tags:string[],audio:Audio){
  if(!q)return true
  const info=describe(s,a,audio)
  const fields=[info.name,info.artist,info.title,info.album,readAssetNote(s.notes,a),...tags,
    ...characters(s,a.id).flatMap(c=>[c.name,c.work,...c.aliases,...c.tags])]
    .map(x=>norm(x??''))
  return q.split(/[\s+]+/u).filter(Boolean).every(term=>fields.some(f=>f.includes(term)))
}
async function readTags(ports:Ports,ids:number[]){
  const result=await ports.tags(ids)
  check(ids.every(id=>Array.isArray(result[id])&&result[id].every(t=>typeof t==='string')),ui('标签读取不完整，请刷新图库'))
  return result
}
function sameItem(a:Asset | undefined,b:Asset){
  return !!a && a.path===b.path && a.kind===b.kind && a.modifiedAt===b.modifiedAt && a.sizeBytes===b.sizeBytes
}

export function sameImage(a:Asset|undefined,b:Asset){
  return a?.id===b.id&&b.kind==='image'&&sameItem(a,b)
}

// The inspector's last focus may survive an Esc or Ctrl-click. Authorize
// only an active, single selected image still present in the current view.
export function currentImage(s:GalleryState):Asset|undefined{
  const active=s.activeImage
  if(!s.ready||!active||active.hidden||active.kind!=='image'||s.selected.size!==1||!selected(s,active))return
  const item=s.assets.find(a=>a.id===active.id)
  if(!item||!sameImage(item,active))return
  return allowedItems({...s,assets:[item]},'selection')[0]
}

function planAlbums(s:GalleryState,items:Asset[],action:string,value:string,audio:Audio):Plan {
  let after=s.albums
  let title:string
  let count=0,summary=''
  if(action==='album'){
    check(value,ui('请输入相册名称'))
    const targets=after.filter(a=>!a.mediaType&&norm(a.name)===norm(value))
    check(targets.length<2,ui('存在多个同名分类相册，请选用其他名称'))
    const ids=items.map(a=>a.id)
    if(!targets.length){
      const created=createCategoryAlbum(after,value,Date.now(),ids)
      check(created,ui('无法创建相册'))
      after=created.albums
      count=items.length
    }else{
      const added=addAssetsToCategoryAlbum(after,targets[0].id,ids)
      after=added.albums
      count=added.addedCount
    }
    title=inEnglish()?(targets.length?'Add to album “':'Create album “')+value+'”':targets.length?ui('加入分类相册「{}」',value):ui('新建分类相册「{}」',value)
    summary=inEnglish()?count+' new, '+(items.length-count)+' existing':ui('新增 {} 项，已存在 {} 项',count,items.length-count)
  }else{
    check(items.every(a=>a.kind==='audio'),ui('音乐整理仅适用于音频素材'))
    const root=changeMusicMembership(after,items,'add')
    after=root.albums
    count=root.changedCount
    title=ui('归入音乐')
    summary=inEnglish()?count+' new tracks, '+(items.length-count)+' existing':ui('新增 {} 首，已存在 {} 首',count,items.length-count)
    if(action!=='music'){
      const type=action==='artist'?'artist':'album'
      const groups=new Map<string,{name:string;ids:number[]}>()
      for(const a of items){
        const name=value||normalizeAudioTrackInfo(a,audio)[type]
        check(name.length<=180,ui('分组名称过长，请指定较短名称'))
        const key=norm(name)
        const group=groups.get(key)??{name,ids:[]}
        group.ids.push(a.id)
        groups.set(key,group)
      }
      count=0
      for(const [key,{name,ids}] of groups){
        const matching=after.filter(a=>a.musicGroup===type&&norm(a.name)===key)
        check(matching.length<2,ui('存在多个同名音乐分组，请检查后重试'))
        let group=matching[0]
        if(!group){
          const created=createMusicGroup(after,type,name)
          check(created,ui('无法创建音乐分组'))
          after=created.albums
          group=created.created
        }
        check(group.parentId===MUSIC_ROOT_ID)
        const added=addAssetsToMusicGroup(after,group.id,ids)
        after=added.albums
        count+=added.addedCount
      }
      title=inEnglish()?(value?'Add to '+type+' “'+value+'”':'Group by '+type):value?(type==='artist'?ui('归入歌手「{}」',value):ui('归入专辑「{}」',value)):(type==='artist'?ui('按歌手分组'):ui('按专辑分组'))
      summary=inEnglish()?count+' links added, '+root.changedCount+' tracks added to music.':ui('新增 {} 条分组关联，其中 {} 首同时归入音乐。',count,root.changedCount)+
        [...groups.values()].slice(0,4).map(g=>clean(g.name)+' × '+g.ids.length).join('、')+(groups.size>4?ui(' 等 {} 组',groups.size):'')
    }
  }
  check(count>0,ui('素材已在目标分类中，无需重复添加'))
  return {patch:{kind:'album',before:s.albums,after},title,count,summary}
}
async function plan(s:GalleryState,items:Asset[],args:Args,ports:Ports):Promise<Plan>{
  const action=text(args.action)
  check(['note','tag','album','music','artist','musicAlbum'].includes(action),ui('未知的整理操作'))
  const value=text(args.value,action==='note'?1000:action==='tag'?500:120)
  if(action==='note'){
    check(value,ui('请输入要追加的随记'))
    let edits:Notes={}
    for(const a of items){
      const old=readAssetNote(s.notes,a)
      const next=old?old+'\n'+value:value
      check(next.length<=8000,ui('追加后随记将超过 8000 字符'))
      edits=updateAssetNote(edits,a.id,next)
    }
    return {patch:{kind:'note',before:s.notes,after:{...s.notes,...edits}},title:ui('追加灵感随记'),
      count:items.length,summary:inEnglish()?'Append “'+value+'” to '+items.length+' items and keep existing notes':ui('{} 项，保留原文并追加「{}」',items.length,value)}
  }
  if(action==='tag'){
    const extra=terms(value)
    check(extra.length>0&&extra.length<=20&&extra.every(t=>t.length<=64),ui('请输入 1–20 个标签，每个不超过 64 字符，使用逗号分隔'))
    const previous=await readTags(ports,items.map(a=>a.id))
    const before:Tags={},after:Tags={}
    for(const a of items){
      const tags=previous[a.id]
      const names=new Set(tags.map(norm))
      const next=[...tags]
      for(const tag of extra)if(!names.has(norm(tag))){next.push(tag);names.add(norm(tag))}
      if(tags.length!==next.length){
        check(next.length<=256&&next.every(t=>t.length>=1&&t.length<=128),ui('该素材标签太多或过长，请先手动整理'))
        before[a.id]=tags
        after[a.id]=next
      }
    }
    const count=Object.keys(before).length
    check(count>0,ui('所选素材已有这些标签，无需重复添加'))
    return {patch:{kind:'tag',before,after},title:ui('追加标签'),
      count,summary:inEnglish()?'Add “'+extra.join(', ')+'” to '+count+' items and keep existing tags':ui('{} 项新增「{}」，保留已有标签',count,extra.join('、'))}
  }
  let audio=s.audio
  if((action==='artist'||action==='musicAlbum')&&!value){
    check(items.every(a=>a.kind==='audio'),ui('音乐整理仅适用于音频素材'))
    audio={...s.audio,...await ports.audio(items.map(a=>a.id))}
  }
  return planAlbums(s,items,action,value,audio)
}


// These are the only replies crossing the assistant boundary. Paths, original
// image URLs, credentials, prompts, workflows and unconfirmed people stay local.
async function search(s:GalleryState,assets:Asset[],args:Args,ports:Ports,guard:()=>void){
  const kind=text(args.kind)||'all'
  check(['all','image','audio','video'].includes(kind))
  const offset=integer(args.offset??0,0),limit=integer(args.limit??30,1,100)
  const width=integer(args.minWidth??0,0),height=integer(args.minHeight??0,0)
  const duration=args.minDuration??0
  check(typeof duration==='number'&&Number.isFinite(duration)&&duration>=0)
  const query=norm(text(args.query,256))
  check(args.selected==null||typeof args.selected==='boolean')
  check(args.untagged==null||typeof args.untagged==='boolean')
  let list=assets.filter(a=>(kind==='all'||a.kind===kind)&&(!args.selected||selected(s,a))&&(!duration||a.kind!=='image'))
  const metadata:Audio={...s.audio}
  // Read uncached music metadata before matching a typed artist/album. Keep
  // automatic disk probes bounded even with a very large library.
  const pendingAudio=query?list.filter(a=>a.kind==='audio'&&!metadata[a.id]&&(!a.artist||!a.album)):[]
  if(pendingAudio.length&&pendingAudio.length<=100){
    guard()
    Object.assign(metadata,await ports.audio(pendingAudio.map(a=>a.id)))
    guard()
  }
  if(duration||width||height){
    const missing=list.filter(a=>{
      const info=describe(s,a,metadata)
      return (a.kind==='video'&&((width&&!info.width)||(height&&!info.height)||(duration&&!info.durationSec)))||
        (a.kind==='audio'&&duration&&!info.durationSec&&!width&&!height)
    })
    check(missing.length<=100,ui('部分素材尚无尺寸或时长，请缩小到 100 项以内再筛选'))
    const audio=missing.filter(a=>a.kind==='audio')
    if(audio.length){
      guard()
      Object.assign(metadata,await ports.audio(audio.map(a=>a.id)))
    }
    const probes=new Map<number,Awaited<ReturnType<Ports['video']>>>()
    for(const a of missing){
      if(a.kind!=='video')continue
      guard()
      probes.set(a.id,await ports.video(a.id))
    }
    list=list.map(a=>{
      const m=probes.get(a.id)
      return m?{...a,width:m.width,height:m.height,durationSec:m.seconds}:a
    }).filter(a=>{
      const info=describe(s,a,metadata)
      return (info.width??0)>=width&&(info.height??0)>=height&&(info.durationSec??0)>=duration
    })
  }
  if(query||args.untagged){
    const matchesList:Asset[]=[]
    for(let i=0;i<list.length;i+=500){
      guard()
      const batch=list.slice(i,i+500)
      const tags=await readTags(ports,batch.map(a=>a.id))
      for(const a of batch){
        if(args.untagged&&tags[a.id].length)continue
        if(matches(s,a,query,tags[a.id],metadata))matchesList.push(a)
      }
    }
    list=matchesList
  }
  const slice=list.slice(offset,offset+limit)
  const missing=slice.filter(a=>a.kind==='audio'&&!metadata[a.id]&&!a.artist&&!a.album)
  if(missing.length){
    guard()
    Object.assign(metadata,await ports.audio(missing.map(a=>a.id)))
  }
  guard()
  return {total:list.length,...(pendingAudio.length>100?{warning:ui("未缓存的音乐信息超过 100 项，请缩小范围后检索歌手或专辑")}:{}),items:slice.map(a=>describe(s,a,metadata)),next:offset+limit<list.length?offset+limit:undefined}
}

function flip(patch:Patch):Patch {
  switch(patch.kind){
    case 'album': return {kind:'album',before:patch.after,after:patch.before}
    case 'note': return {kind:'note',before:patch.after,after:patch.before}
    case 'tag': return {kind:'tag',before:patch.after,after:patch.before}
  }
}
function verifyInput(s:GalleryState,patch:Patch){
  if(patch.kind==='album')check(s.albums===patch.before,stale)
  if(patch.kind==='note')check(s.notes===patch.before,stale)
}

export function createGalleryTools(current:()=>GalleryState,ports:Ports){
  let generation=0
  const drafts=new Map<string,Draft>()
  let history:Draft|undefined
  let busy=false

  function drop(id:string){
    if(drafts.delete(id))ports.drop(id)
  }
  function validate(d:Draft,scope:Scope){
    const s={...current()}
    const strict=scope==='selection'||d.scope==='selection'?'selection':'visible'
    const map=new Map(allowedItems(s,strict).map(a=>[a.id,a]))
    check(d.items.every(a=>sameItem(map.get(a.id),a)),stale)
    verifyInput(s,d.patch)
  }
  function invalidate(){
    if(!drafts.size||busy)return
    for(const [id,d] of drafts){
      try {validate(d,d.scope)}catch{drop(id)}
    }
  }
  async function commit(id:string,scope:Scope,undo:boolean){
    check(!busy,ui('请等待本次整理完成'))
    const d=undo?history:drafts.get(id)
    check(d,undo?ui('没有可撤销的整理'):ui('整理方案已失效'))
    const verify=()=>validate(d,scope)
    busy=true
    try{
      verify()
      await ports.save(d.patch,verify)
      history=undo?undefined:{...d,patch:flip(d.patch)}
      if(!undo)drop(id)
      return {summary:inEnglish()?(undo?'Undone · ':'Applied · ')+d.title+' · '+d.count+' items':undo?ui('已撤销 · {} · {} 项',d.title,d.count):ui('已应用 · {} · {} 项',d.title,d.count)}
    }finally{
      busy=false
      invalidate()
    }
  }
  async function call(name:string,args:Args,scope:Scope,source:Source){
    check(scope==='visible'||scope==='selection')
    if(['ir_apply','ir_dismiss','ir_undo'].includes(name)){
      check(source==='local',ui('请在 IR 窗口中确认操作'))
      if(name==='ir_undo')return commit('',scope,true)
      const id=text(args.draftId)
      check(id.length)
      if(name==='ir_apply')return commit(id,scope,false)
      check(!busy,ui('正在整理'))
      drop(id)
      return {summary:ui('已取消整理')}
    }
    check(['mcp','chat','local'].includes(source))
    const s={...current()}
    if(name==='ir_image_check'){
      const image=currentImage(s)
      check(source==='chat'&&image&&image.id===args.id&&image.modifiedAt===args.modifiedAt&&
        image.sizeBytes===args.sizeBytes,outside)
      return {id:image.id}
    }
    const assets=allowedItems(s,scope)
    const byId=new Map(assets.map(a=>[a.id,a]))
    const get=(id:unknown)=>{
      const a=byId.get(integer(id,1))
      check(a,outside)
      return a
    }
    const guard=()=>{
      const fresh=current()
      check(fresh.ready&&fresh.assets===s.assets&&fresh.privateIds===s.privateIds&&fresh.selected===s.selected&&
        fresh.muted===s.muted&&fresh.phoneFolders===s.phoneFolders&&fresh.people===s.people&&fresh.notes===s.notes,stale)
    }
    switch(name){
      case 'ir_status':
        return {total:assets.length,image:assets.filter(a=>a.kind==='image').length,
          audio:assets.filter(a=>a.kind==='audio').length,video:assets.filter(a=>a.kind==='video').length,
          selected:assets.filter(a=>selected(s,a)).length,albums:authorizedAlbums(s,assets,scope).length}
      case 'ir_albums':{
        const list=authorizedAlbums(s,assets,scope)
        const offset=integer(args.offset??0,0),limit=integer(args.limit??100,1,100)
        return {total:list.length,items:list.slice(offset,offset+limit),next:offset+limit<list.length?offset+limit:undefined}
      }
      case 'ir_preview':{
        const a=get(args.id)
        check(a.kind==='image'||a.kind==='video',ui('仅支持图片或视频缩略图'))
        return {id:a.id}
      }
      case 'ir_inspect':{
        const a=get(args.id)
        const tags=(await readTags(ports,[a.id]))[a.id]
        guard()
        const audio=a.kind==='audio'?{...s.audio,...await ports.audio([a.id])}:s.audio
        const video=a.kind==='video'?await ports.video(a.id):null
        guard()
        const info=describe(s,a,audio)
        return {...info,...(video&&{width:video.width,height:video.height,durationSec:video.seconds}),
          tags:tags.slice(0,100).map(clean),note:readAssetNote(s.notes,a).slice(0,1000),
          characters:characters(s,a.id).slice(0,20).map(c=>({name:clean(c.name),work:clean(c.work),
            aliases:c.aliases.slice(0,20).map(clean),tags:c.tags.slice(0,20).map(clean)}))}
      }
      case 'ir_search':return search(s,assets,args,ports,guard)
      case 'ir_organize':{
        check(Array.isArray(args.ids)&&args.ids.length&&args.ids.length<=100,ui('请选择 1–100 项素材'))
        const items=[...new Set(args.ids)].map(get)
        const started=generation
        const change=await plan(s,items,args,ports)
        check(started===generation,stale)
        guard()
        verifyInput(current(),change.patch)
        const draftId=crypto.randomUUID()
        if(drafts.size>=10)drop(drafts.keys().next().value!)
        drafts.set(draftId,{...change,items,scope})
        return {draftId,title:change.title,summary:change.summary,count:change.count,samples:items.map(label)}
      }
      default:throw Error(ui('未知图库操作'))
    }
  }
  function clear(){generation++;for(const id of drafts.keys())drop(id)}
  return {call,invalidate,clear}
}

