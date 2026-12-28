import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createEffectNode, EFFECT_CATALOG} from '../src/utils/imageEffects.ts'
import {readEffect, storeEffect, effectKey, insertEffect} from '../src/utils/effectClipboard.ts'
import {computeAccentCssVars, relativeLuminance} from '../src/utils/accentTheme.ts'
import {mergeTrackMetadata} from '../src/utils/audioLibraryAggregation.ts'
import {operations,trackOperation} from '../src/utils/operationFeedback.ts'

test('all effect families survive a switch without sharing nested parameters',()=>{
  const db=new Map()
  const storage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}
  for(const meta of EFFECT_CATALOG){
    const node=createEffectNode(meta.type)
    node.enabled=false
    node.strength=29
    if(node.type==='hsl')node.params.red.hue=-93
    assert.ok(storeEffect(node,storage),meta.type)
    const fromB=readEffect(storage)
    assert.deepEqual(fromB,node)
    const first=insertEffect([],fromB)
    const more=insertEffect(first.next,fromB,first.copy.id)
    assert.notEqual(more.copy.id,first.copy.id)
    assert.notEqual(first.copy.id,node.id)
    assert.notEqual(more.copy.params,first.copy.params)
    if(node.type==='hsl'){
      first.copy.params.red.hue=90
      assert.equal(more.copy.params.red.hue,-93)
      assert.equal(node.params.red.hue,-93)
    }
  }
})
test('bad clipboard, storage failure and native 48-node ceiling',()=>{
  const node=createEffectNode('hsl')
  assert.equal(readEffect({getItem:()=>'{'}),null)
  assert.equal(readEffect({getItem:()=>JSON.stringify({...node,params:{}})}),null)
  assert.equal(storeEffect(node,{setItem:()=>{throw Error('quota')}}),false)
  assert.equal(insertEffect(Array(48).fill(node),node),null)
  assert.equal(effectKey('D',true,false,false),'duplicate')
  assert.equal(effectKey('x',true,false,false),'cut')
  assert.equal(effectKey('x',true,true,false),undefined)
  assert.equal(effectKey('Delete',false,false,false),'delete')
})
test('music actions have readable foreground on very bright, dark and gradient accents',()=>{
  for(const theme of ['light','dark'])for(const p of ['#ffffff','#000000','#6b74e6','#D3B161','#f2b8c8','#afaa10','#883752']){
    for(const mode of ['solid','gradient']){
      const c=computeAccentCssVars({primary:p,secondary:'#9b86ec',mode},theme)
      const a=relativeLuminance(c['--ir-action-ink']),b=relativeLuminance(c['--ir-action-fill'])
      assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5)
    }
  }
})
test('playback duration survives rounded or missing tag and a late cover update',()=>{
  const before={8:{playbackDuration:213.996,durationSec:213.996}}
  for(const durationSec of [214,null,0]){
    const next=mergeTrackMetadata(before,{8:{durationSec,artist:'a'}},{8:{coverUrl:'b'}})
    assert.equal(next[8].durationSec,213.996)
    assert.equal(next[8].artist,'a');assert.equal(next[8].coverUrl,'b')
  }
  assert.equal(mergeTrackMetadata(before,{8:{durationSec:60}},{} )[8].durationSec,60)
})
test('only slow user actions present progress, wait for all, clear on errors',async()=>{
  await trackOperation('imageEditorSave','fast',Promise.resolve())
  assert.equal(operations.read(),null)
  const a=Promise.withResolvers(),b=Promise.withResolvers()
  const one=trackOperation('trashAsset','one',a.promise)
  const two=trackOperation('restoreAsset','two',b.promise)
  await new Promise(r=>setTimeout(r,385))
  assert.match(operations.read().label,/恢复/)
  b.resolve();await two
  assert.match(operations.read().label,/回收站/)
  a.reject(Error('permission'));await assert.rejects(one)
  assert.equal(operations.read(),null)
})
