import test from 'node:test'
import assert from 'node:assert/strict'
import {localCut,visibleAssets,page,prepareAnnotations,localJob} from '../src/utils/localWorkspace.ts'
import {CutSession,insertClip} from '../src/components/canvas/cut/session.ts'
const grant=()=>true
const assets=[1,2,3,4].map(id=>({name:'test',kind:'image',path:'private',hidden:id===3,id,note:'abc'}))
test('scoped pages omit paths, private, hidden and unauthorized IDs',()=>{
 const result=visibleAssets(assets,new Set([2]),x=>x.id!==4)
 assert.deepEqual(result.items.map(x=>x.id),[1]);assert(!('path' in result.items[0]))
 assert.throws(()=>page(assets,0,101))
 assert.equal(page(assets,0,2).next,2);assert.equal(page(assets,2,2).next,null)
})
test('annotation batch respects reference scope, preserves previous values, and supports undo',()=>{
 const t={documentId:'gallery',revision:0},state={notes:{},people:{}}
 const row={id:'ray',name:'Ray',status:'confirmed',tags:[],aliases:[],source:'manual',work:'IR'}
 const stage=(rows,auth=grant)=>prepareAnnotations(state,assets,new Set([2]),[{id:1,append:'def'},{id:4,rows}],t,t,auth)
 assert.throws(()=>stage([{...row,referenceIds:[2]}]))
 assert.throws(()=>stage([row],id=>id!=='asset/4'))
 const batch=stage([row])
 assert.equal(batch.next.notes[1],'abcdef');assert.equal(batch.undo,state)
 assert.deepEqual(state,{notes:{},people:{}})
})
test('Cut checks identity, revisions, whitelisted parameters and atomic history',()=>{
 const session=new CutSession()
 session.apply(insertClip('solid',0,0))
 const cut=localCut('cut/1',session,grant)
 const t=cut.inspect(),id=t.clips.items[0].id
 const set={kind:'set',id,path:'rotation',value:25,local:0}
 const saved=session.read()
 assert.throws(()=>cut.apply({...t,documentId:'cut/2'},[set]))
 assert.throws(()=>cut.apply(t,[{...set,path:'constructor'}]))
 assert.throws(()=>cut.apply(t,[set,{kind:'remove',id:'missing',ripple:true}]))
 assert.equal(session.read(),saved)
 assert.throws(()=>localCut('cut/1',session,()=>false).inspect())
 const revision=cut.apply(t,[set,{kind:'split',id,time:1}])
 assert.equal(cut.inspect().clips.items.length,2)
 assert.throws(()=>cut.apply(t,[set]))
 cut.undo(revision)
 assert.equal(saved,session.read());assert.throws(()=>cut.undo(cut.inspect()))
})
test('job progress, failure, cancellation and no double abort',async()=>{
 const task=localJob(async(signal,progress)=>{progress(30);await Promise.resolve();signal.throwIfAborted()})
 await Promise.resolve();assert.equal(task.status().percent,30)
 assert(task.cancel());assert(!task.cancel())
 await assert.rejects(task.result)
 assert.equal(task.status().state,'cancelled')
 const fail=localJob(async()=>{throw Error('broken')})
 await assert.rejects(fail.result);assert.equal(fail.status().state,'failed')
 const success=localJob(async()=>123)
 assert.equal(await success.result,123);assert.equal(success.status().percent,100)
})
