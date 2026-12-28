import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commitImage,imageRecord,planImage,sameImageRecord } from '../src/assistant/imageActions.ts'
import { createGalleryTools,currentImage } from '../src/assistant/galleryModel.ts'

const actor=(id,name,status='confirmed',work='海岸')=>({
  id,name,work,status,source:status==='confirmed'?'manual':'suggested',
  aliases:[name+'别名'],tags:['保留'],referenceIds:[67]
})
const asset={id:3,kind:'image',name:'a',path:'X:/Demo/a.jpg',modifiedAt:1798237038000,sizeBytes:2000,
  width:100,height:100,folderId:1,favorite:false,hidden:false,indexedAt:2,extension:'.jpg',note:'原始备注'}
const manual=actor('m','Ray')
const rejected=actor('n','不再提示','rejected')
const patch={note:'冬日灵感',characters:[{name:'白梅',work:'小院'}],tags:['蓝色','雪景','白发']}
function setup() {
  const s={ready:true,activeImage:asset,assets:[asset],selected:new Set([asset.path]),
    muted:new Set(),privateIds:new Set(),phoneFolders:new Set(),notes:{},people:{3:[manual,rejected]}}
  let db=imageRecord(s,3,['原标签','蓝色'])
  const writes=[]
  const ports={
    read:async()=>db,
    commit:async change=>{
      assert(sameImageRecord(change.before,db))
      db=change.after
      writes.push(change)
      if(db.note===null)delete s.notes[3]
      else s.notes[3]=db.note
      s.people[3]=db.characters
    }
  }
  const tools=createGalleryTools(()=>s,{})
  const verify=(override,source='chat',scope='visible')=>tools.call('ir_image_check',{
    id:asset.id,modifiedAt:asset.modifiedAt,sizeBytes:asset.sizeBytes,...override
  },scope,source)
  return {s,ports,verify,writes,row:()=>db,apply:()=>commitImage(()=>s,asset,ports,{apply:patch}),
    undo:change=>commitImage(()=>s,asset,ports,{undo:change})}
}
test('Only a single, active, current inspector image is authorized',async()=>{
  const {s,verify}=setup()
  assert.equal(currentImage(s),asset)
  assert.deepEqual(await verify({}),{id:3})
  assert.deepEqual(await verify({},'chat','selection'),{id:3})
  for(const source of ['local','mcp'])await assert.rejects(verify({},source))
  for(const bad of [{id:4},{id:'3'},{modifiedAt:0},{sizeBytes:1999}])await assert.rejects(verify(bad))
  for(const denied of [{ready:false},{activeImage:undefined},{assets:[]},{selected:new Set()},
    {selected:new Set([asset.path,'X:/Demo/b.jpg'])},{selected:new Set(['X:/Demo/b.jpg'])},
    {muted:new Set(['x:\\demo\\'])},{privateIds:new Set([3])},{phoneFolders:new Set([1])}]){
    assert.equal(currentImage({...s,...denied}),undefined)
  }
  for(const attr of [{hidden:true},{kind:'video'},{folderId:4,phoneAlbumKey:'x'},
    {modifiedAt:55},{sizeBytes:3000},{path:'X:/Demo/other.jpg'},{id:4}]){
    assert.equal(currentImage({...s,assets:[{...asset,...attr}]}),undefined)
  }
})
test('Append tags, note and candidates together without changing any previous identity',async()=>{
  const {row,apply,undo,writes}=setup()
  const before=structuredClone(row())
  const result=await apply()
  assert.deepEqual(row().tags,['原标签','蓝色','雪景','白发'])
  assert.equal(row().note,'原始备注\n冬日灵感')
  assert.deepEqual(row().characters.slice(0,2),[manual,rejected])
  assert.deepEqual(result.before,before)
  const added=row().characters[2]
  assert.equal(added.status,'candidate')
  assert.equal(added.source,'suggested')
  assert(added.id&&added.id!==manual.id)
  assert.deepEqual([added.name,added.work],['白梅','小院'])
  await undo(result)
  assert.deepEqual(row(),before)
  assert.equal(writes.length,2)
})
test('Preserve explicit blank note, skip aliases, rejected identities, repeated candidates and existing tags',()=>{
  const {row}=setup()
  const before={...row(),note:'',tags:['Sky']}
  const after=planImage(asset,before,{tags:['ＳＫＹ','snow','Snow'],note:'冬天',
    characters:['Ray','Ray别名','不再提示','白梅','白梅'].map(name=>({name,work:'海岸'}))}).after
  assert.equal(after.note,'冬天')
  assert.deepEqual(after.tags,['Sky','snow'])
  assert.equal(after.characters.length,3)
  assert.throws(()=>planImage(asset,after,{tags:['Sky'],note:'冬天',characters:[{name:'白梅',work:'海岸'}]}))
  const namesake=planImage(asset,after,{tags:[],note:'',characters:[{name:'Ray',work:'河谷'}]}).after
  assert.equal(namesake.characters.length,4)
  assert.equal(namesake.characters[3].work,'河谷')
})
test('Requested fields only and strict caps do not truncate stored data',()=>{
  const {row}=setup()
  const unchanged=structuredClone(row())
  const tagsOnly=planImage(asset,row(),{note:'',tags:['新标签'],characters:[]}).after
  assert.equal(tagsOnly.note,null)
  assert.deepEqual(tagsOnly.characters,row().characters)
  assert.throws(()=>planImage(asset,row(),{...patch,note:'x'.repeat(8000)}))
  assert.throws(()=>planImage(asset,row(),{...patch,characters:Array.from({length:21},(_,i)=>({name:String(i),work:''}))}))
  assert.throws(()=>planImage(asset,row(),{...patch,tags:['\n']}))
  assert.throws(()=>planImage(asset,row(),{...patch,tags:Array.from({length:21},(_,i)=>String(i))}))
  assert.deepEqual(row(),unchanged)
})
test('Losing access during read or encountering a stale setting cancels the write',async()=>{
  for(const late of [{selected:new Set()},{activeImage:{...asset,id:4}},
    {privateIds:new Set([3])},{assets:[{...asset,modifiedAt:asset.modifiedAt+1}]},{notes:{3:'后续用户修改'}}]){
    const {ports,s,apply,writes,row}=setup()
    ports.read=async()=>{Object.assign(s,late);return row()}
    await assert.rejects(apply())
    assert.equal(writes.length,0)
  }
})
test('Undo refuses to overwrite manual changes even after switching away and returning',async()=>{
  const {apply,undo,writes,row,s}=setup()
  const change=await apply()
  s.notes[3]=row().note='保留手工编辑'
  await assert.rejects(undo(change))
  assert.equal(row().note,'保留手工编辑')
  assert.equal(writes.length,1)
})
test('A failed write or mismatched readback cannot be reported as success',async()=>{
  const {ports,apply}=setup()
  ports.commit=async()=>{throw Error('save failed')}
  await assert.rejects(apply(),/save failed/)
  ports.commit=async()=>{}
  await assert.rejects(apply(),/回读不一致/)
})

