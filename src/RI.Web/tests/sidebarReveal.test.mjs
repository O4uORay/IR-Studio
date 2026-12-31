import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sidebarReveal} from '../src/utils/sidebarReveal.ts'

test('automatic reveal does not leave the first action cut in half',()=>{
  assert.equal(sidebarReveal(0,570,563,592,38),38)
  assert.equal(sidebarReveal(0,570,533,562,38),0)
  assert.equal(sidebarReveal(38,770,563,592,38),0)
  assert.equal(sidebarReveal(22,770,563,592,38),0)
})
test('a deep user position and an already visible target are respected',()=>{
  assert.equal(sidebarReveal(240,570,563,592,38),240)
  assert.equal(sidebarReveal(1000,570,563,592,38),563)
  assert.equal(sidebarReveal(0,570,902,931,38),361)
  assert.equal(sidebarReveal(120,0,563,592,38),120)
})