import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fresh, newClip, serialize, parseProject } from '../src/components/canvas/cut/project.ts'
import { CutSession, activeSequence, editClip } from '../src/components/canvas/cut/session.ts'
import { evaluate, toggleKey } from '../src/components/canvas/cut/automation.ts'
import {
  insertEffects, updateEffect, removeEffect, toggleEffect,
  moveEffect, resetEffect, copyLanes
} from '../src/components/canvas/cut/InspectorOps.ts'
import { createEffectNode, BUILTIN_PRESETS, EFFECT_CATALOG } from '../src/utils/imageEffects.ts'

function fixture() {
  const p = fresh(), s = activeSequence(p), source = newClip(s,'adjustment',0)
  s.clips.push(source)
  const session = new CutSession(p)
  const clip = () => activeSequence(session.read()).clips[0]
  const apply = f => session.apply(editClip(source.id,f))
  apply(c => insertEffects(c,[createEffectNode('hsl'),createEffectNode('colorBasic')],s.fps))
  const id = clip().effects[0].id, lane = 'effects.' + id + '.params.red.hue'
  apply(c => toggleKey(c,lane,0))
  apply(c => updateEffect(c,id,{red:{hue:90}},4))
  return { session, clip, apply, id, lane, fps:s.fps }
}

test('CUT effects · nested Prism patch keys only the animated scalar and keeps adjacent values', () => {
  const { clip, apply, id, lane } = fixture()
  const before = clip()
  assert.equal(evaluate(clip(),2).effects[0].params.red.hue,45)
  apply(c => updateEffect(c,id,{red:{saturation:10}},2))
  assert.equal(clip().keys[lane].length,2)
  assert.equal(before.effects[0].params.red.saturation,0)
  assert.equal(evaluate(clip(),2).effects[0].params.red.saturation,10)
  apply(c => moveEffect(c,id,1))
  assert.equal(evaluate(clip(),3).effects[1].params.red.hue,67.5)
})

test('CUT effects · animated copies have unique IDs and independently resettable keys and history', () => {
  const { session, clip, apply, id, lane, fps } = fixture()
  apply(c => insertEffects(c,[c.effects[0]],fps,id,c.keys))
  const duplicated = clip().effects[1].id
  assert.notEqual(duplicated,id)
  assert.equal(Object.keys(copyLanes(clip().keys,duplicated)).length,1)
  assert.equal(evaluate(clip(),2).effects[1].params.red.hue,45)
  apply(c => toggleEffect(c,duplicated))
  assert.equal(clip().effects[1].enabled,false)
  assert.equal(clip().effects[0].enabled,true)
  apply(c => resetEffect(c,duplicated))
  assert.equal(Object.keys(copyLanes(clip().keys,duplicated)).length,0)
  assert.equal(clip().effects[1].params.red.hue,0)
  assert.equal(clip().keys[lane].length,2)
  apply(c => removeEffect(c,id))
  assert.equal(clip().effects.length,2)
  assert.equal(clip().keys[lane],undefined)
  session.undo()
  assert.equal(clip().effects.length,3)
  assert.equal(clip().keys[lane].length,2)
  session.redo()
  assert.equal(clip().effects.length,2)
})

test('CUT effects · moving a preset into a short clip compresses lanes together, preserving clip keys', () => {
  const { clip, apply, fps, session } = fixture()
  const second = clip().effects[1].id
  apply(c => toggleKey(c,'effects.' + second + '.strength',0))
  apply(c => toggleKey(c,'effects.' + second + '.strength',2))
  const source = clip()
  const target = toggleKey({ ...source, duration:2, keys:{} },'opacity',1)
  apply(() => insertEffects(target,source.effects,fps,undefined,source.keys,true))
  assert.equal(evaluate(clip(),1).effects[0].params.red.hue,45)
  assert.equal(Object.values(copyLanes(clip().keys,clip().effects[0].id))[0][1].t,2)
  assert.equal(Object.values(copyLanes(clip().keys,clip().effects[1].id))[0][1].t,1)
  assert.equal(clip().keys.opacity[0].t,1)
  assert.equal(serialize(parseProject(serialize(session.read()))),serialize(session.read()))
})

test('CUT effects · invalid patches, destinations and stale IDs leave session and revision intact', () => {
  const { clip, session, apply, id } = fixture()
  const before = clip(), rev = session.revision
  assert.throws(() => apply(c => updateEffect(c,id,{red:{hue:NaN}},1)))
  assert.throws(() => apply(c => updateEffect(c,id,{red:{hue:'bad'}},1)))
  assert.throws(() => apply(c => updateEffect(c,id,{unrecognized:1},1)))
  assert.throws(() => apply(c => removeEffect(c,'missing')))
  assert.throws(() => apply(c => moveEffect(c,id,2)))
  assert.throws(() => apply(c => insertEffects(c,Array(48).fill(createEffectNode('detail')),30)))
  assert.equal(clip(),before)
  assert.equal(session.revision,rev)
})

test('CUT effects · all Prism catalog nodes and built-in presets can be applied and round-trip without a DOM', () => {
  const { session, clip, apply, fps } = fixture()
  for (const meta of EFFECT_CATALOG) {
    apply(c => insertEffects(c,[createEffectNode(meta.type)],fps,undefined,{},true))
    assert.equal(clip().effects[0].type,meta.type)
  }
  for (const preset of BUILTIN_PRESETS) {
    apply(c => insertEffects(c,preset.effects,fps,undefined,{},true))
    assert.equal(clip().effects.length,preset.effects.length)
    assert.equal(serialize(parseProject(serialize(session.read()))),serialize(session.read()))
  }
})
