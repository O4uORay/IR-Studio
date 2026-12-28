import {test} from 'node:test'
import assert from 'node:assert/strict'
import {batchState} from '../src/utils/irSyncBatch.ts'

test('IR Sync progress reflects transferred bytes, requires a confirmed commit for 100%',()=>{
  const b={total:4,imported:1,skipped:1,phase:'receiving',receivedBytes:3,totalBytes:5}
  assert.equal(batchState(b).percent,60)
  assert.equal(batchState({...b,receivedBytes:5}).percent,99)
  assert.equal(batchState({...b,phase:'complete'}).success,false)
  assert.equal(batchState({...b,phase:'complete',imported:3}).percent,100)
})
test('IR Sync all skipped is up to date, canceled and interrupted cannot be reported as success',()=>{
  const b={total:4,imported:0,skipped:4,phase:'complete',receivedBytes:0,totalBytes:0}
  assert.equal(batchState(b).percent,100)
  for(const phase of ['canceled','failed','interrupted'])assert.equal(batchState({...b,phase}).success,false)
})
