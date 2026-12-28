import {test} from 'node:test'
import assert from 'node:assert/strict'
import {irSyncRefresh} from '../src/utils/irSyncRefresh.ts'

test('short IR Sync transfer updates the library without closing and repeated polls do not reload', async()=>{
  let count=0
  const report=[]
  const receiver=irSyncRefresh(async()=>{count++;return true},(n,ok)=>report.push([n,ok]))
  await receiver.observe(0)
  assert.equal(count,0)
  await receiver.observe(1)
  assert.equal(count,1)
  await receiver.observe(1)
  await receiver.finish(1)
  assert.deepEqual(report,[[1,true]])
})
test('continuous transfer coalesces updates and stop covers commits between polls',async()=>{
  let done
  const report=[]
  let n=0
  const receiver=irSyncRefresh(()=>++n===1?new Promise(resolve=>{done=resolve}):Promise.resolve(true),
    (count,ok)=>report.push([count,ok]))
  const first=receiver.observe(3)
  await Promise.resolve()
  receiver.observe(4)
  const close=receiver.finish(5)
  assert.equal(n,1)
  done(true)
  await Promise.all([first,close])
  assert.deepEqual(report,[[3,true],[5,true]])
})
test('a failed snapshot does not mark imported items refreshed and stop retries',async()=>{
  let n=0
  const report=[]
  const receiver=irSyncRefresh(async()=>++n>1,(count,ok)=>report.push([count,ok]))
  await receiver.observe(2)
  await receiver.observe(2)
  await receiver.finish(2)
  assert.deepEqual(report,[[2,false],[2,true]])
})
