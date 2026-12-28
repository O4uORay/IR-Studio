import {test} from 'node:test'
import assert from 'node:assert/strict'
import {publicAssets,makeSources,resolveCutPaths,filteredAssets,togglePick} from '../src/utils/cutLibrary.ts'
const assets=['image','image','video','audio','image','model'].map((kind,i)=>({
  id:i+1,name:'Test'+i,hidden:i===1,kind,folderId:i===0?10:11,path:'D:/fixture/'+i,artist:i===3?'Alto':'',sizeBytes:i*50,modifiedAt:1600+i,favorite:i===2
}))
test('CUT picker · existing order retained, excluded items never cross into album and folder views',()=>{
  const list=publicAssets(assets,{privacy:{privateIds:[5]}})
  assert.deepEqual(list.map(x=>x.id),[1,3,4])
  const data=makeSources(list,[{id:41,linkedFolderId:10},{id:42,linkedFolderId:11}],
    {albums:[{id:'mix',name:'Mixed',assetIds:[5,4,3,2]}]},[assets[4].path,assets[3].path])
  assert.deepEqual(data.groups.get('album:mix').map(a=>a.id),[4,3])
  assert.deepEqual(data.groups.get('recent').map(a=>a.id),[4])
  assert.deepEqual(data.groups.get('favorite').map(a=>a.id),[3])
  assert.deepEqual(data.groups.get('folder:11').map(a=>a.id),[3,4])
  assert.equal(data.byId.has(5),false)
  assert.throws(()=>publicAssets(assets,{privacy:{privateIds:['5']}}))
})
test('CUT picker · host independently verifies ordered IDs against current private and hidden status',()=>{
  const check=ids=>resolveCutPaths(assets,new Set([5]),ids)
  assert.deepEqual(check([3,'2',5,4,2,1,0,6,3,null]),[assets[2].path,assets[3].path,assets[0].path])
  assert.deepEqual(check('D:/unauthorized.png'),[])
  assert.deepEqual(resolveCutPaths(assets.slice(2),new Set([3,4]),[3,4,1]),[])
})
test('CUT picker · cross-source range adds without losing earlier content, query sorting does not mutate input',()=>{
  const list=publicAssets(assets,{privacy:{privateIds:[5]}})
  const newer=filteredAssets(list,'test','new','all')
  assert.deepEqual(newer.map(a=>a.id),[4,3,1])
  assert.deepEqual(filteredAssets(list,'ALTO','default','audio').map(a=>a.id),[4])
  const picked=togglePick(new Set(),newer,2,undefined,false)
  const multi=togglePick(picked,newer,1,4,true)
  assert.deepEqual([...multi],[1,4,3])
  assert.deepEqual([...picked],[1])
  assert.deepEqual(list.map(a=>a.id),[1,3,4])
})

