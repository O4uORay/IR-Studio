import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createLayoutWriter,restoreView,layoutKey,viewKey} from '../src/utils/layoutPersistence.ts'
import {resolveComfyAnalysis,shareDetailRead} from '../src/utils/assetComfy.ts'
import {hasComfyInfo} from '../src/utils/comfyVisibility.ts'
import {assetToImmediateDetail} from '../src/utils/inspectorInstant.ts'

test('Comfy: ordinary media and explicit host null do not trigger a second request',async()=>{
 const calls=[]
 const graph={isValidApiPrompt:true}
 const read=async path=>{calls.push(path);return graph}
 for(const kind of ['image','video','audio']){
  const a={path:kind,kind,hasAi:false}
  assert.equal(await resolveComfyAnalysis(a,read),undefined)
  assert.equal(hasComfyInfo(a,graph),false)
  const empty={...a,hasAi:true,comfyAnalysis:null}
  assert.equal(await resolveComfyAnalysis(empty,read),undefined)
  assert.equal(hasComfyInfo(empty,graph),false)
  assert.equal(hasComfyInfo({...empty,workflowJson:'{}'}),true)
  assert.equal(await resolveComfyAnalysis({...empty,comfyAnalysis:graph},read),graph)
 }
 assert.deepEqual(calls,[])
 assert.equal(await resolveComfyAnalysis({path:'legacy',hasAi:true},read),graph)
 assert.deepEqual(calls,['legacy'])
 await assert.rejects(resolveComfyAnalysis({hasAi:true},async()=>{throw Error('unavailable')}),/unavailable/)
})

test('Comfy: same-path replacement cannot borrow old metadata and pending detail reads retire',async()=>{
 const cached={id:1,path:'asset',modifiedAt:10,sizeBytes:5,hasAi:true,prompt:'old',comfyAnalysis:{isValidApiPrompt:true}}
 const next=assetToImmediateDetail({id:1,path:'asset',modifiedAt:11,sizeBytes:5,hasAi:false},cached)
 assert.equal(next.prompt,undefined)
 assert.equal(next.comfyAnalysis,undefined)
 let count=0
 const fetch=shareDetailRead(async path=>{count++;return {path}})
 const a=fetch('a'),b=fetch('b')
 assert.equal(a,fetch('a'))
 assert.equal((await b).path,'b')
 assert.equal((await a).path,'a')
 await fetch('a')
 assert.equal(count,3)
})

test('Layout: 100 position saves skip legacy maps, preserve final view, exit and structural changes',()=>{
 let serializations=0
 const big={toJSON(){serializations++;return [4,3,2,1]}}
 const stored=new Map(), sent=[]
 const save=createLayoutWriter((k,v)=>stored.set(k,JSON.parse(JSON.stringify(v))),p=>sent.push(p))
 const layout={},view={}
 const prefs={customOrder:['b','a'],columnMap:{a:1},slotMapsByScope:big}
 for(let scrollTop=0;scrollTop<=100;scrollTop++)save({...prefs,lastView:{section:'all',scrollTop}},layout,view)
 assert.equal(serializations,1)
 assert.deepEqual(sent[0],{customOrder:['b','a'],lastView:{section:'all',scrollTop:0}})
 assert.deepEqual(sent.at(-1),{lastView:{section:'all',scrollTop:100}})
 save({...prefs,lastView:{section:'all',scrollTop:100}},layout,view)
 assert.equal(sent.length,101)
 const reloaded=restoreView(stored.get(layoutKey),stored.get(viewKey))
 assert.deepEqual(reloaded.lastView,{section:'all',scrollTop:100})
 assert.deepEqual(reloaded.slotMapsByScope,[4,3,2,1])
 assert.equal(restoreView(reloaded,{}),reloaded)
 save({...prefs,lastView:{section:'image',scrollTop:100}},layout,{})
 assert.equal(sent.at(-1).lastView.section,'image')
 save({...prefs,sidebarOpen:true,lastView:reloaded.lastView},{},view)
 assert.equal(sent.at(-1).sidebarOpen,true)
 assert.equal(serializations,2)
})

test('Layout: coalesced view changes and retries preserve pending preferences through exit flush',async()=>{
 const bridge='data:text/javascript,'+encodeURIComponent('export const invoke=(name,args)=>globalThis.layoutInvoke(name,args)')
 const hooks=registerHooks({resolve(name,ctx,next){
  if(name==='../bridge'&&ctx.parentURL?.endsWith('/utils/safeStorage.ts'))return {url:bridge,shortCircuit:true}
  return next(name,ctx)
 }})
 const writes=[]
 let fail=true
 globalThis.window={setTimeout,clearTimeout}
 globalThis.layoutInvoke=async(name,patch)=>{
  assert.equal(name,'saveUiSettings')
  if(fail)throw Error('unavailable')
  writes.push(patch)
 }
 try{
  const {saveHostUiSettings,flushHostUiSettings}=await import('../src/utils/safeStorage.ts')
  saveHostUiSettings({layout:{customOrder:['b','a'],sidebarOpen:true}})
  saveHostUiSettings({layout:{lastView:{section:'all'}}})
  await assert.rejects(flushHostUiSettings(),/unavailable/)
  fail=false
  saveHostUiSettings({layout:{lastView:{section:'audio',scrollTop:55}}})
  await flushHostUiSettings()
  assert.deepEqual(writes,[{layout:{customOrder:['b','a'],sidebarOpen:true,lastView:{section:'audio',scrollTop:55}}}])
 } finally {hooks.deregister();delete globalThis.window;delete globalThis.layoutInvoke}
})