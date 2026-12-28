import test from 'node:test'
import assert from 'node:assert/strict'
import {matchImages} from '../src/utils/imageCharacters.ts'

const records={1:[{name:'Ray',work:'海风',aliases:[],tags:[],status:'confirmed'}]}

test('superseded character search stops before issuing additional library queries',async()=>{
  const controller=new AbortController(), calls=[]
  const result=matchImages('Ray 夏天 海边',records,async q=>{
    calls.push(q)
    controller.abort()
    return [1]
  },controller.signal)
  await assert.rejects(result,{name:'AbortError'})
  assert.deepEqual(calls,['Ray 夏天 海边'])
})

test('cancelling during a tag lookup skips the remaining terms',async()=>{
  const controller=new AbortController(), calls=[]
  await assert.rejects(matchImages('Ray 夏天 海边',records,async q=>{
    calls.push(q)
    if(q==='夏天')controller.abort()
    return [1]
  },controller.signal),{name:'AbortError'})
  assert.deepEqual(calls,['Ray 夏天 海边','夏天'])
})

test('active query combines metadata hits with all matching character tags, without duplicates',async()=>{
  const calls=[]
  const ids=await matchImages('Ray 夏天 夏天 海边',records,async q=>{
    calls.push(q)
    return q.includes(' ')?[2,2]:[1]
  },new AbortController().signal)
  assert.deepEqual([...ids],[2,1])
  assert.deepEqual(calls,['Ray 夏天 夏天 海边','夏天','海边'])
})
