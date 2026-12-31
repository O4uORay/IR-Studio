import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'
import { createDividerDrag } from '../src/components/canvas/cut/dividerDrag.ts'

function setup() {
  const target = new EventTarget()
  const drag = createDividerDrag(target)
  const moves = [], saved = []
  const begin = (pointerId = 3) => drag.start(pointerId,
    e => moves.push(300 + 410 - e.clientY),
    e => saved.push(300 + 410 - e.clientY),
    () => moves.push(300))
  const fire = (type, pointerId = 3, clientY = 400) =>
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientY }))
  function checkIdle() {
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'blur']) {
      assert.equal(getEventListeners(target, type).length, 0, type)
    }
  }
  return { drag, begin, fire, moves, saved, checkIdle }
}

for (const interruption of ['pointercancel', 'blur']) {
  test('Cut separator aborts on ' + interruption + ' and ignores later movement', () => {
    const { begin, fire, moves, saved, checkIdle } = setup()
    begin()
    fire('pointermove')
    fire(interruption)
    checkIdle()
    fire('pointermove', 5, 320)
    fire('pointerup', 5, 310)
    assert.deepEqual(moves, [310, 300])
    assert.deepEqual(saved, [])
    begin(5)
    fire('pointerup', 5, 350)
    assert.deepEqual(saved, [360])
    checkIdle()
  })
}

test('Only the active pointer previews and commits once at release coordinates', () => {
  const { begin, fire, moves, saved, checkIdle } = setup()
  begin()
  begin(5)
  for (const type of ['pointermove', 'pointercancel', 'pointerup']) fire(type, 5)
  fire('pointermove')
  fire('pointerup', 3, 390)
  fire('pointerup', 3, 370)
  assert.deepEqual(moves, [310])
  assert.deepEqual(saved, [320])
  checkIdle()
})

test('Unmount releases all handlers without callbacks and a remount can drag again', () => {
  const { drag, begin, fire, moves, saved, checkIdle } = setup()
  begin()
  drag.dispose()
  drag.dispose()
  checkIdle()
  fire('pointermove')
  fire('pointerup')
  assert.deepEqual(moves, [])
  assert.deepEqual(saved, [])
  begin()
  fire('pointerup')
  assert.deepEqual(saved, [310])
  checkIdle()
})
