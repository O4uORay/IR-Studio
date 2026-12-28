import test from 'node:test'
import assert from 'node:assert/strict'
import { activeLuts, resolveLuts } from '../src/utils/resolveLuts.ts'
const node = { type: 'lut', enabled: true, strength: 100, params: { lutId: 'abc', lutName: 'fixture' } }
test('one load per cube, even on repeated nodes; cached lookup survives', async () => {
  let count = 0
  const load = async lutId => { count++; return {lutId, text:'LUT_1D_SIZE 2\n0 0 0\n1 1 1\n'} }
  const first = await resolveLuts([node,node], load)
  assert.equal(first.registry.size,1)
  await resolveLuts([node],load,first.registry)
  assert.equal(count,1)
})
test('missing, mismatched or broken active cubes are reported, bypassed nodes are ignored',async()=>{
  assert.equal(activeLuts([{...node,enabled:false},{...node,strength:0}]).length,0)
  for (const value of [null,{lutId:'wrong',text:'x'},{lutId:'abc',text:'broken'}]) {
    const {missing} = await resolveLuts([node],async()=>value)
    assert.deepEqual(missing,['fixture'])
  }
})
