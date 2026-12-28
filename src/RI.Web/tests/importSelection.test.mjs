import test from 'node:test'
import assert from 'node:assert/strict'
import {countSelected} from '../src/utils/importSelection.ts'
test('selecting two of 43 files across pages counts only active, checked files',()=>{
 const eligible=Array.from({length:43},(_,index)=>index)
 const excluded=new Set()
 assert.equal(countSelected(eligible,excluded),43)
 eligible.forEach(i=>excluded.add(i))
 assert.equal(countSelected(eligible,excluded),0)
 excluded.delete(0)
 excluded.delete(36)
 assert.equal(countSelected(eligible,excluded),2)
 assert.equal(countSelected(eligible.slice(0,36),excluded),1)
})
