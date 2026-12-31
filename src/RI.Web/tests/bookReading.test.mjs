import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageAtOffset } from '../src/utils/bookSheets.ts'

test('reading positions use their measured page, including boundaries and blank margins',()=>{
  assert.equal(pageAtOffset([],0),0)
  const pages=[0,10.5,45,190,990].map(top=>({top}))
  for(const [offset,index] of [[-1,0],[0,0],[10.4,0],[10.5,1],[44.8,1],[45,2],[989,3],[990,4],[3000,4]]){
    assert.equal(pageAtOffset(pages,offset),index)
  }
})

test('deep jumps in a long novel do not visit the preceding thousands of pages',()=>{
  let reads=0
  const pages=Array.from({length:50000},(_,i)=>({get top(){reads++;return i*501}}))
  assert.equal(pageAtOffset(pages,49991*501+12),49991)
  assert.ok(reads<=16)
})
