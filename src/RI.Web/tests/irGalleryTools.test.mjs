import { test } from 'node:test'
import assert from 'node:assert/strict'
import {createGalleryTools,allowedItems} from '../src/assistant/galleryModel.ts'
import {MUSIC_ROOT_ID} from '../src/utils/categoryAlbums.ts'

function asset(id,kind='image',fields={}){
  return {id,kind,path:'X:/Demo/'+id+'.png',name:'画稿'+id+'.png',extension:'.png',folderId:1,sizeBytes:300,
    hidden:false,width:1920,height:1080,favorite:false,modifiedAt:245,hasAi:false,...fields}
}
function setup(){
  const assets=[asset(1,'image',{note:'历史备注'}),asset(2,'video'),asset(3,'audio',{name:'黎明 - 序曲.flac'}),
    asset(4,'audio',{name:'未分类.wav'}),asset(5,'image',{hidden:true}),asset(6),
    asset(7,'image',{phoneAlbumKey:'P'}),asset(8,'image',{folderId:7}),
    asset(9,'image',{path:'x:\\封存\\精灵.png'}),asset(10,'workflow'),asset(11,'image',{path:'X:/封存二/镜头.jpg'})]
  const state={ready:true,assets,privateIds:new Set([6]),phoneFolders:new Set([7]),
    muted:new Set(['X:/封存/']),selected:new Set([assets[0].path,assets[5].path]),
    audio:{},people:{1:[{status:'confirmed',name:'Ray',work:'故事',aliases:['蕾'],tags:['夜景']},
        {status:'candidate',name:'待确认',aliases:[],tags:[],work:''}]},notes:{4:'不要改'},
    dims:{},albums:[{name:'隐藏相册',id:'hidden',assetIds:[6]},
      {name:'空相册',id:'empty',assetIds:[]},{name:'已选',id:'mine',assetIds:[1]}]}
  let store={1:['手工','蓝色'],3:['钢琴']}
  const dropped=[]
  const ports={
    tags:async ids=>Object.fromEntries(ids.map(id=>[id,store[id]??[]])),
    audio:async ids=>ids.includes(3)?{3:{title:'序曲',artist:'朝阳',album:'黎明',durationSec:45,coverPath:'X:/Secret'}}:{},
    video:async id=>({width:1080,height:1920,seconds:125}),
    save:async(patch,verify)=>{
      verify()
      if(patch.kind==='note')state.notes=patch.after
      else if(patch.kind==='album')state.albums=patch.after
      else{
        for(const k of Object.keys(patch.before))assert.deepEqual(store[k]??[],patch.before[k])
        Object.assign(store,patch.after)
      }
    },
    drop:id=>dropped.push(id)
  }
  const {call,invalidate,clear}=createGalleryTools(()=>state,ports)
  const run=(name,args={},scope='visible',source='local')=>call(name,args,scope,source)
  const prepare=(ids,action,value,scope='visible')=>run('ir_organize',{action,ids,value},scope,'mcp')
  const apply=(draftId,scope='visible')=>run('ir_apply',{draftId},scope)
  return {state,ports,store,dropped,run,apply,prepare,invalidate,clear}
}

test('IR gallery restricts visibility before lookup, even in a muted folder, with no leaked identifiers',async()=>{
  const {state,run}=setup()
  assert.deepEqual(allowedItems(state,'visible').map(x=>x.id),[1,2,3,4,11])
  assert.deepEqual(await run('ir_status'),{total:5,image:2,video:1,audio:2,albums:2,selected:1})
  assert.deepEqual((await run('ir_albums',{},'selection')).items.map(x=>x.id),['mine'])
  for(const id of [5,6,7,8,9,10,12]){
    for(const tool of ['ir_inspect','ir_preview'])await assert.rejects(run(tool,{id}))
  }
  assert.deepEqual(await run('ir_preview',{id:1} ),{id:1})
  await assert.rejects(run('ir_preview',{id:3}))
  await assert.rejects(run('ir_inspect',{id:2},'selection'))
  state.assets=[]
  assert.equal((await run('ir_albums')).total,0)
  state.ready=false
  await assert.rejects(run('ir_search'))
})

test('IR gallery search and preview return scoped metadata, never original paths or unconfirmed identities',async()=>{
  const {run}=setup()
  const first=await run('ir_search',{minDuration:0,minHeight:0,minWidth:0,offset:0,limit:2,kind:'all'})
  assert.equal(first.next,2)
  assert.equal(first.total,5)
  assert.equal((await run('ir_search',{selected:true,limit:100})).total,1)
  assert.equal((await run('ir_search',{query:'蕾 蓝色'})).total,1)
  assert.equal((await run('ir_search',{query:'待确认'})).total,0)
  assert.equal((await run('ir_search',{untagged:true})).total,3)
  assert.equal((await run('ir_search',{minDuration:100})).total,1)
  assert.equal((await run('ir_inspect',{id:1})).characters.length,1)
  const video=await run('ir_inspect',{id:2})
  assert.equal(video.durationSec,125)
  const track=await run('ir_inspect',{id:3})
  assert.equal(track.artist,'朝阳')
  assert.equal(track.album,'黎明')
  assert(!JSON.stringify([first,video,track]).includes(':/'))
  await assert.rejects(run('ir_search',{kind:'arbitrary'}))
  await assert.rejects(run('ir_search',{selected:'false'}))
  await assert.rejects(run('ir_search',{limit:999}))
})

test('IR gallery stale replies are discarded if access changes during a media read',async()=>{
  const {ports,state,run}=setup()
  ports.tags=async ids=>{state.privateIds=new Set([1]);return {[ids[0]]:[]}}
  await assert.rejects(run('ir_inspect',{id:1}),/变化/)
})

test('IR gallery settings batches require explicit UI confirmation and support one undo',async()=>{
  const {state,run,prepare,apply}=setup()
  const previous=state.albums
  const {draftId}=await prepare([1,1,2],'album','手稿')
  assert.equal(state.albums,previous)
  for(const source of ['chat','mcp']){
    for(const method of ['ir_apply','ir_undo','ir_dismiss'])await assert.rejects(run(method,{draftId},'visible',source),/确认/)
  }
  await apply(draftId)
  assert.deepEqual(state.albums.at(-1).assetIds,[1,2])
  await assert.rejects(apply(draftId))
  await run('ir_undo')
  assert.equal(state.albums,previous)
  await assert.rejects(run('ir_undo'))
  const {draftId:id}=await prepare([1,2],'note','补充')
  await apply(id)
  assert.deepEqual(state.notes,{1:'历史备注\n补充',2:'补充',4:'不要改'})
  await run('ir_undo')
  assert.deepEqual(state.notes,{4:'不要改'})
})

test('IR gallery music classification derives actual metadata and restores previous group membership',async()=>{
  const {state,prepare,apply,run}=setup()
  await assert.rejects(prepare([1,3],'music'))
  const before=state.albums
  await apply((await prepare([3,4],'artist')).draftId)
  assert.deepEqual(state.albums.find(x=>x.id===MUSIC_ROOT_ID).assetIds,[3,4])
  assert.deepEqual(state.albums.filter(a=>a.musicGroup).map(a=>a.name),['朝阳','未知歌手'])
  await run('ir_undo')
  assert.equal(state.albums,before)
  await apply((await prepare([3,4],'musicAlbum')).draftId)
  assert.deepEqual(state.albums.filter(a=>a.musicGroup).map(a=>a.name),['黎明','未知专辑'])
})

test('IR gallery drafts invalidate on private, selection and stale record changes',async()=>{
  const {state,prepare,apply,dropped,invalidate,run,clear}=setup()
  const {draftId}=await prepare([1],'note','甲','selection')
  state.selected=new Set()
  invalidate()
  assert.deepEqual(dropped,[draftId])
  await assert.rejects(apply(draftId))
  const {draftId:b}=await prepare([1],'album','乙')
  await assert.rejects(apply(b,'selection'))
  state.privateIds=new Set([1,6])
  await assert.rejects(apply(b))
  const {draftId:c}=await prepare([2],'note','丙')
  state.notes={...state.notes,2:'其他变更'}
  await assert.rejects(apply(c))
  assert.equal(state.notes[2],'其他变更')
  const {draftId:d}=await prepare([2],'note','丁')
  await run('ir_dismiss',{draftId:d})
  await assert.rejects(apply(d))
  const {draftId:e}=await prepare([2],'note','戊')
  clear()
  await assert.rejects(apply(e))
})

test('IR gallery appends tags without deleting existing ones or repeating entries',async()=>{
  const {store,run,prepare,apply}=setup()
  const {draftId}=await prepare([1,2],'tag','手工，测试,Test,test')
  await apply(draftId)
  assert.deepEqual(store[1],['手工','蓝色','测试','Test'])
  assert.deepEqual(store[2],['手工','测试','Test'])
  await run('ir_undo')
  assert.deepEqual(store[1],['手工','蓝色'])
  assert.deepEqual(store[2],[])
  await assert.rejects(prepare([1],'tag','蓝色'))
  await assert.rejects(prepare([1,6],'tag','不允许'))
  await assert.rejects(prepare([],'tag','不允许'))
  await assert.rejects(prepare([1],'delete','不允许'))
})


test('pending drafts cannot survive a policy reset during a tag read',async()=>{
 const {ports,prepare,clear}=setup()
 let done
 ports.tags=()=>new Promise(resolve=>{done=resolve})
 const pending=prepare([1],'tag','晚霞')
 clear()
 done({1:[]})
 await assert.rejects(pending)
})
test('artist queries include metadata even before an audio item was played',async()=>{
 const {run}=setup()
 assert.equal((await run('ir_search',{query:'朝阳 黎明',kind:'audio'})).total,1)
})
