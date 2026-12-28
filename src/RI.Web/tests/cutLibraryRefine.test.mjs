import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildPicker,resolveCutPaths,musicGroups} from '../src/utils/cutLibrary.ts'

function library(){
  const names=['A/L1/L2','B','A/L1','A/L1','A/L1','A/L1a','M','M','M','phone/1','phone/2','M']
  const assets=names.map((dir,n)=>({
    id:n+1,path:'D:/图/'+dir+'/'+(n<2?'01_front':n)+'.png',name:n<2?'01_front.png':n+'.png',
    kind:dir==='M'?'audio':'image',folderId:dir.startsWith('phone')?2:1,phoneAlbumKey:dir.startsWith('phone')?'cam'+n:undefined,
    hidden:n===3,favorite:true,artist:'A',album:'Blue',hasAi:n===5
  }))
  const folders=[{id:9,name:'集合'},{id:10,parentId:9,linkedFolderId:1,name:'图',rootPath:'D:/图'},
    {id:20,name:'IR Sync 1',linkedFolderId:2,rootPath:'D:/sync'}]
  const subfolders=['A','A/L1','A/L1/L2','B','A/L1a','Empty','M'].map(path=>({
    id:path,path:'D:/图/'+path,name:path.split('/').at(-1),workspaceNodeId:10,folderId:1,
    parentPath:path.includes('/')?'D:/图/'+path.substring(0,path.lastIndexOf('/')):null
  }))
  for (const n of [9,10]) subfolders.push({id:'cam'+n,workspaceNodeId:20,name:'Camera '+n,path:'phone:cam'+n,remotePath:'/DCIM/'+n,folderId:2})
  const snap={assets,folders,subfolders,phoneFolderIds:[2],recentViews:assets.map(a=>({path:a.path,lastViewedAt:a.id}))}
  const settings={privacy:{privateIds:[5]},folders:{mutedPaths:['d:\\图\\A\\l1\\','phone:cam10']},
    sidebar:{hiddenSections:['video'],customFilters:[{id:'test',group:'library',name:'AI',aiOnly:true}]},
    categoryAlbumsV1:{albums:[
      {id:'music-root',name:'音乐',assetIds:[7,8,9,12,1]},
      {id:'artist',musicGroup:'artist',name:'Custom',assetIds:[7,8,2]},
      {id:'photo',name:'Photo',mediaType:'image',assetIds:[1,2,3,4,5,7,11]},
      {id:'child',parentId:'photo',name:'Child',mediaType:'image',assetIds:[2]},
      {id:'mix',name:'Mix',assetIds:[1,2,3,4,5,7,11]}]}}
  return {settings,snap}
}
const ids=rows=>rows?.map(a=>a.id)??[]
test('Cut · directory muting follows gallery scopes, nested paths and exact targets',()=>{
  const {settings,snap}=library(), data=buildPicker(snap,settings)
  const group=key=>ids(data.groups.get(key))
  assert.deepEqual(group('all'),[2,6,7,8,9,10,12])
  assert.deepEqual(group('favorite'),group('all'))
  assert.deepEqual(group('recent'),[12,10,9,8,7,6,2])
  assert.deepEqual(group('custom:test'),[6])
  assert.deepEqual(group('folder:1'),[2,6,7,8,9,12])
  assert.deepEqual(group('node:9'),group('folder:1'))
  const sub=key=>data.nodes.find(n=>n.path===('D:/图/'+key).toLowerCase())
  assert.equal(sub('A/L1').muted,true)
  assert.equal(sub('A/L1/L2').parent,sub('A/L1').key)
  assert.deepEqual(group(sub('A').key),[6])
  assert.deepEqual(group(sub('A/L1').key),[1,3])
  assert.deepEqual(group(sub('A/L1/L2').key),[1])
  assert.ok(sub('Empty'))
  assert.deepEqual(group(sub('Empty').key),[])
  assert.deepEqual(resolveCutPaths(snap.assets,new Set([5]),[2,1,4,5,11],new Set(['phone:cam10'])),['D:/图/B/01_front.png','D:/图/A/L1/L2/01_front.png'])
})
test('Cut · exported categories retain typed subalbums, music membership, Phone boundaries and sidebar visibility',()=>{
  const {settings,snap}=library(), data=buildPicker(snap,settings)
  assert.deepEqual(ids(data.groups.get('album:photo')),[1,2,3])
  assert.deepEqual(ids(data.groups.get('album:mix')),[1,2,3,7])
  assert.equal(data.nodes.find(n=>n.key==='album:child').parent,'album:photo')
  assert.equal(data.nodes.find(n=>n.key==='album:photo').parent,'image')
  assert.deepEqual(ids(data.groups.get('music')),[7,8,9,12])
  assert.deepEqual(ids(data.groups.get('album:artist')),[7,8])
  assert.ok(!data.nodes.some(n=>n.name.startsWith('IR Sync')||n.key==='album:music-root'||n.key==='phone:cam10'))
  assert.deepEqual(ids(data.groups.get('phone:cam9')),[10])
  assert.ok(data.hidden.has('video'))
  const music=musicGroups(data,{12:{artist:'Solo',album:'Red'}})
  assert.deepEqual(ids(music.artists.find(g=>g.name==='Custom').tracks.map(t=>t.asset)),[7,8])
  assert.equal(music.albums[0].name,'Blue')
  assert.equal(music.singles[0].name,'Red')
  settings.folders.mutedPaths.push('phone:*')
  const hidden=buildPicker(snap,settings)
  assert.equal(hidden.byId.has(10),false)
  assert.ok(!hidden.nodes.some(n=>n.key.startsWith('phone:')))
})
test('Cut · recent scope caps the original ranking at 200 before eligibility filtering',()=>{
  const assets=Array.from({length:204},(_,i)=>({id:i+1,kind:'video',name:i+'.mp4',path:'D:/'+i,hidden:i===202}))
  const snap={assets,folders:[],recentViews:[{path:'missing',lastViewedAt:999},...assets.map(a=>({path:a.path,lastViewedAt:a.id})),{path:'D:/8',lastViewedAt:999}]}
  const recent=buildPicker(snap,{}).groups.get('recent')
  assert.equal(recent.length,199)
  assert.equal(recent[0].id,9)
  assert.equal(recent.at(-1).id,5)
})

