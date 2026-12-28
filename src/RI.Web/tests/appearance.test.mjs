import test from 'node:test'
import assert from 'node:assert/strict'
import {displayMode,resolveTone} from '../src/themes/appearance.ts'
test('fixed modes survive either system setting',()=>{
  for(const dark of [true,false]) for(const mode of ['light','dark'])
    assert.equal(resolveTone(mode,'auto',dark),mode)
})
test('system resolution follows the current media query',()=>{
  assert.equal(resolveTone('system','auto',true),'dark')
  assert.equal(resolveTone('system','auto',false),'light')
})
test('skin polarity overrides the display only',()=>{
  for(const mode of ['light','dark','system'])for(const skin of ['light','dark']){
    assert.equal(resolveTone(mode,skin,true),skin)
    assert.equal(resolveTone(mode,'auto',false),mode==='dark'?'dark':'light')
  }
})
test('a new profile starts light and existing display modes survive',()=>{
  for(const x of [null,undefined,0,{},'auto','broken']) assert.equal(displayMode(x),'light')
  for(const mode of ['light','system','dark'])assert.equal(displayMode(mode),mode)
})
