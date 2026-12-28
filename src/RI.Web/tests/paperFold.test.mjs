import {test} from 'node:test'
import assert from 'node:assert/strict'
import {nextSpread,spreadStart} from '../src/components/canvas/paperFold.ts'

for (const wide of [true,false]) {
  test(wide?'Facing pages turn in pairs after the title and reverse without skipping a leaf':'Narrow reader advances a single page in each direction',()=>{
    for (let total=1;total<=101;total++) {
      const visited=[]
      for(let start=0;start<total;start=nextSpread(start,1,wide)){
        const end=Math.min(total,nextSpread(start,1,wide))
        for(let i=start;i<end;i++){
          assert.equal(spreadStart(i,wide),start)
          visited.push(i)
        }
        if(start)assert.equal(nextSpread(start,-1,wide),wide?Math.max(0,start-2):start-1)
        assert.equal(nextSpread(nextSpread(start,1,wide),-1,wide),start)
      }
      assert.deepEqual(visited,Array.from({length:total},(_,i)=>i))
    }
  })
}
