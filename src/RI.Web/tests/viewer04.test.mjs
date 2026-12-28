import assert from 'node:assert/strict'
import test from 'node:test'
import {defaultLook, cleanLook, canvasPaint, toneOf} from '../src/viewer/look.ts'
import {watchFolder, readRule, storeRule, watchPhase} from '../src/viewer/watchRules.ts'
import {emptyQueue, intoQueue, nextInQueue, reconcile, reorder} from '../src/viewer/queue.ts'

test('viewer styles never propagate unexpected CSS or invalid values',()=>{
  const look=cleanLook({mode:'system',bar:'url(https://invalid/)',layout:'other',ink:'#ffeEfD',canvas:'#f80',accent:0,opacity:NaN,
    radius:523.3,blur:-5,background:'javascript:x',followFont:'false',autoHide:false})
  assert.deepEqual(look,{...defaultLook,mode:'system',ink:'#ffeEfD',blur:0,radius:28,autoHide:false})
  assert.deepEqual(cleanLook(null), defaultLook)
  assert.equal(cleanLook({opacity:0}).opacity,55)
})
test('viewer color scheme and canvas remain independent of IR',()=>{
  assert.equal(toneOf('ir',true,false),true)
  assert.equal(toneOf('system',true,false),false)
  assert.equal(toneOf('light',true,true),false)
  assert.equal(toneOf('dark',false,false),true)
  assert.equal(canvasPaint(cleanLook({canvas:'#159753',background:'custom'}),true),'#159753')
  assert.notEqual(canvasPaint(defaultLook,true),canvasPaint(defaultLook,false))
  assert.match(canvasPaint(cleanLook({background:'grid'}),false),/gradient/)
})
test('episode rules are shared within one folder only and survive invalid storage',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const map=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)}})
  try{
    assert.equal(watchFolder('C:/Drama/01.mkv'),watchFolder('c:\\drama\\ep 2.mp4'))
    storeRule('C:/Drama/01.mp4',{intro:20,outro:2000,skip:true,loop:false,audio:'zh'})
    const b=readRule('c:/drama/02.mp4')
    assert.equal(b.intro,20);assert.equal(b.outro,1800);assert.equal(b.audio,'zh')
    assert.equal(readRule('C:/Drama 2/01.mp4').intro,0)
    for(let i=0;i<62;i++)storeRule('C:/'+i+'/01.mp4',b)
    assert.equal(readRule('C:/Drama/01.mp4').intro,0)
    assert.equal(JSON.parse([...map.values()][0]).length,60)
    map.set([...map.keys()][0],'[')
    assert.equal(readRule('C:/61/02.mp4').skip,false)
  }finally{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage}
})
test('skip logic cannot seek forever in very short or unknown-duration videos',()=>{
  const rule={intro:4,outro:3,skip:true}
  assert.equal(watchPhase(0,NaN,rule),'content')
  assert.equal(watchPhase(0,7,rule),'content')
  assert.equal(watchPhase(0,10,rule),'intro')
  assert.equal(watchPhase(4,10,rule),'content')
  assert.equal(watchPhase(7,10,rule),'outro')
})
const [a,b,c,d]=['C:/a/One.wav','C:/a/Two.wav','C:/a/Three.wav','C:/b/Other.wav'].map(path=>({path}))
const library=[a,b,c]
test('queue: play-next moves an existing item without interrupting playback or creating duplicates',()=>{
  const q=reconcile(emptyQueue(),a,library,'play')
  const moved=intoQueue(q,c,a.path,true)
  assert.deepEqual(moved.items,[a,c,b])
  assert.equal(intoQueue(moved,a,a.path.toUpperCase(),true),moved)
  assert.deepEqual(intoQueue(moved,c,a.path,false).items,library)
  assert.deepEqual(q.items,[a,b,c])
})
test('queue: explicit ordering is stable on navigation, replace returns to folder mode',()=>{
  const q=reconcile(emptyQueue(),a,library,'play')
  const custom=reorder(q,2,1)
  assert.equal(reorder(custom,1,5),custom)
  assert.equal(reconcile(custom,c,library,'navigate'),custom)
  assert.deepEqual(reconcile(custom,d,[d],'replace').items,[d])
  assert.deepEqual(reconcile(q,d,[d],'play').items,[d])
  assert.deepEqual(reconcile(emptyQueue(),b,[],'play').items,[b])
})
test('queue: shuffle excludes current track and manual navigation wraps',()=>{
  const q=reconcile(emptyQueue(),a,library,'play')
  assert.equal(nextInQueue(q,a.path,'shuffle',1,()=>0),b)
  assert.equal(nextInQueue(q,b.path,'shuffle',1,()=>.999),a)
  assert.equal(nextInQueue(q,a.path,'shuffle',-1),c)
  assert.equal(nextInQueue(q,c.path,'list',1),a)
  assert.equal(nextInQueue(emptyQueue(),a.path,'list',1),undefined)
})
test('queue: Windows mixed slash paths and case aliases are the same track',()=>{
  const q=reconcile(emptyQueue(),a,library,'play')
  const same=intoQueue(q,{path:'c:\\A\\THREE.wav'},a.path,true)
  assert.equal(same.items.length,3)
  assert.equal(nextInQueue(q,'c:\\a\\ONE.wav','list',1),b)
})

import {mediaRows,centeredRow} from '../src/viewer/mediaRows.ts'
test('long folders: scroll far from playback without materializing intervening rows',()=>{
  for(const [step,margin] of [[42,0],[72,6]]){
    const size=12000,height=591
    for(const idx of [0,100,9000,11999]){
      const top=centeredRow(idx,size,height,step,margin)
      const {start,end,above,below}=mediaRows(size,top,height,step,8)
      assert.ok(start<=idx&&idx<end)
      assert.ok(end-start<=Math.ceil(height/step)+17)
      assert.equal(above+(end-start)*step+below,size*step)
    }
  }
})

test('viewer starts with an attached caption and keeps explicit overlay choices',()=>{
 assert.equal(cleanLook(undefined).layout,'fixed')
 assert.equal(cleanLook({layout:'floating'}).layout,'floating')
 assert.equal(canvasPaint(cleanLook({mode:'light'}),false),'var(--iv-mist)')
 assert.equal(canvasPaint(cleanLook({mode:'dark'}),true),'#111215')
 assert.equal(canvasPaint(cleanLook({skin:'plain'}),false),'#f3f4f8')
})
