import {test} from 'node:test'
import assert from 'node:assert/strict'
import {artHistoryKey} from '../src/utils/artHistoryKeys.ts'

function key(tagName, type, modifiers={}) {
  return artHistoryKey({key:'z', ctrlKey:true, target:{tagName,type}, ...modifiers})
}

test('history works after tools, sliders, palettes, and a layer menu', () => {
  for (const [tag,type] of [['BUTTON','button'],['BODY'],['SELECT','select-one'],
    ['INPUT','range'],['INPUT','color'],['INPUT','checkbox'],['CANVAS']]) {
    assert.equal(key(tag,type),'undo')
    assert.equal(key(tag,type,{key:'Z',shiftKey:true}),'redo')
    assert.equal(key(tag,type,{key:'y'}),'redo')
  }
})
test('text, numeric edits, composition and unrelated shortcuts keep their own behavior', () => {
  for (const [tag,type] of [['TEXTAREA'],['INPUT','text'],['INPUT','number'],['INPUT','search']])
    assert.equal(key(tag,type),null)
  for (const e of [{target:{isContentEditable:true}}, {key:'v'}, {altKey:true},
    {ctrlKey:false}, {isComposing:true}, {defaultPrevented:true}])
    assert.equal(key('BUTTON','button',e), null)
})
