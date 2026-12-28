import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  assignEditorKey,chord,conflict,defaults,displayEditorKey,doubleHint,editorActions,effective,
  emptyEditorBindings,eventInit,eventStroke,isAllowed,lookupAction,parseBindings,resolveStroke
} from '../src/utils/editorBindings.ts'

test('Editor shortcuts · canonical chords round-trip and compiled defaults never overlap within an editor',()=>{
  const s=emptyEditorBindings()
  assert.equal(conflict(s),undefined)
  for(const a of editorActions)for(const key of defaults(a,'BEHI')){
    if(!key)continue
    assert.equal(eventStroke(eventInit(key)),key)
    assert.equal(isAllowed(key),true)
    assert.equal(resolveStroke(s,a.scope,key).action.id,a.id)
  }
  assert.equal(chord('Ctrl + Shift + z'),'Ctrl+Shift+KeyZ')
  assert.equal(chord('Alt+]'),'Alt+BracketRight')
  assert.equal(displayEditorKey(chord('Ctrl+[')),'Ctrl+[')
  assert.equal(eventInit('Space').key,' ')
  assert.equal(eventInit('NumpadMultiply').key,'*')
})
test('Editor shortcuts · clears old strokes, supports secondary and Shift property expansion',()=>{
  const defaults=emptyEditorBindings()
  const first=assignEditorKey(defaults,'cut.rotation',0,'KeyX')
  const both=assignEditorKey(first,'cut.rotation',1,'Ctrl+KeyR')
  assert.ok(resolveStroke(both,'cut','KeyR').blocked)
  assert.equal(resolveStroke(both,'cut','KeyX').stroke,'KeyR')
  assert.equal(resolveStroke(both,'cut','Shift+KeyX').stroke,'Shift+KeyR')
  assert.equal(resolveStroke(both,'cut','Ctrl+KeyR').stroke,'KeyR')
  assert.equal(resolveStroke(both,'prism','KeyX').action,undefined)
  const off=assignEditorKey(both,'cut.rotation',0,null)
  assert.equal(resolveStroke(off,'cut','KeyX').action,undefined)
  assert.deepEqual(effective(off,lookupAction('cut','R')),[null,'Ctrl+KeyR'])
  assert.deepEqual(parseBindings(JSON.stringify(off)),off)
  assert.deepEqual(defaults.bindings,{})
})
test('Editor shortcuts · rejects conflicting assignments without poisoning the current profile',()=>{
  const defaults=emptyEditorBindings()
  assert.throws(()=>assignEditorKey(defaults,'cut.rotation',1,'KeyP'),/位置|旋转/)
  assert.throws(()=>assignEditorKey(defaults,'cut.rotation',1,'KeyR'),/旋转/)
  const custom=assignEditorKey(defaults,'prism.pen',1,'KeyX')
  assert.doesNotThrow(()=>assignEditorKey(custom,'cut.rotation',1,'KeyX'))
  assert.deepEqual(defaults.bindings,{})
})
test('Editor shortcuts · automatic double strokes follow remaps, direct shortcut is independent',()=>{
  const s=assignEditorKey(emptyEditorBindings(),'cut.gain',0,'KeyX')
  assert.equal(doubleHint(s,editorActions.find(a=>a.id==='cut.wave')),'X · X')
  const override=assignEditorKey(s,'cut.wave',0,'F7')
  const key=resolveStroke(override,'cut','F7')
  assert.equal(key.stroke,'KeyL')
  assert.equal(key.double,true)
  assert.equal(resolveStroke(s,'cut','Shift+KeyL').action.id,'cut.forward')
})
test('Editor shortcuts · malformed imports and OS-reserved chords rejected; IME untouched',()=>{
  for(const k of ['Win+KeyE','Control+X','Ctrl+Alt+Delete','Tab+KeyR','Alt+F4','Escape','Alt+Tab','KeyA+KeyB','Shift+Shift+KeyB']){
    assert.equal(isAllowed(k),false,k)
  }
  assert.equal(eventStroke({...eventInit('X'),isComposing:true}),null)
  for(const raw of ['{}','[]','{"version":1,"bindings":{"bad":["KeyA",null]}}','{"version":1,"bindings":{"cut.rotation":["KeyS",null]}}',
      '{"version":1,"bindings":{"art.fill":["Ctrl+Alt+Delete",null]}}','{"version":1,"bindings":{"cut.rotation":[null]}}']){
    assert.throws(()=>parseBindings(raw))
  }
})
test('Editor shortcuts · existing custom drawing keys remain authoritative',()=>{
  const ink='QWEI',s=emptyEditorBindings()
  assert.equal(conflict(s,ink),undefined)
  assert.equal(resolveStroke(s,'art','KeyQ',ink).action.id,'art.ink0')
  assert.equal(resolveStroke(s,'art','KeyB',ink).action,undefined)
  assert.equal(resolveStroke(s,'art','KeyP','PEHI').action.id,'art.ink0')
  assert.equal(resolveStroke(s,'cut','KeyP','PEHI').action.id,'cut.position')
})

