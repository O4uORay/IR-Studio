import test from 'node:test'
import assert from 'node:assert/strict'
import {createStudioOptions} from '../src/utils/studioOptions.ts'

test('new profile is closed before and after a single shared load',async()=>{
 const calls=[]
 const options=createStudioOptions(async method=>{calls.push(method);return {assistant:false,widgets:false}})
 assert.deepEqual(options.read(),{ready:false,assistant:false,widgets:false})
 await Promise.all([options.load(),options.load(),options.load()])
 assert.deepEqual(calls,['getStudioOptions'])
 assert.deepEqual(options.read(),{ready:true,assistant:false,widgets:false})
})
test('independent options persist through host readback; two writes cannot race',async()=>{
 let db={assistant:true,widgets:true}
 const api=async(method,change)=>{
   if(method==='setStudioOption')db={...db,[change.feature]:change.enabled}
   return db
 }
 const options=createStudioOptions(api)
 await options.load()
 const pending=options.set('assistant',false)
 assert.equal(options.read().assistant,true)
 assert.equal(options.read().busy,'assistant')
 await options.set('widgets',false)
 await pending
 assert.equal(options.read().assistant,false)
 assert.equal(options.read().widgets,true)
 const fresh=createStudioOptions(api)
 await fresh.load()
 assert.deepEqual(options.read(),fresh.read())
 await fresh.set('widgets',false)
 await fresh.set('assistant',true)
 assert.deepEqual(fresh.read(),{assistant:true,widgets:false,ready:true})
})
test('failed save or native widget draft preserves the active state',async()=>{
 const options=createStudioOptions(async(method,args)=>{
   if(method==='getStudioOptions')return {assistant:true,widgets:true}
   throw Error(args.feature==='widgets'?'WIDGET_DRAFT':'disk')
 })
 await options.load()
 await options.set('widgets',false)
 assert.equal(options.read().problem,'draft')
 assert.equal(options.read().widgets,true)
 await options.set('assistant',false)
 assert.equal(options.read().problem,'save')
 assert.equal(options.read().assistant,true)
})
test('invalid response cannot authorize optional hosts and load can be retried',async()=>{
 let valid=false
 const options=createStudioOptions(async()=>valid?{assistant:false,widgets:true}:{assistant:'true',widgets:true})
 await options.load()
 assert.equal(options.read().problem,'load')
 assert.equal(options.read().widgets,false)
 valid=true
 await options.load()
 const off=options.subscribe(()=>assert.fail('detached listener called'))
 off()
 assert.equal(options.read().ready,true)
 assert.equal(options.read().widgets,true)
})
