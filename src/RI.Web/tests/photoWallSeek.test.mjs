import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWallProgress, hideWallMedia } from '../src/utils/photoWall/useWallPlayer.ts'

function pointer(x = 60, id = 1) {
  const captures = new Set()
  const target = {
    getBoundingClientRect: () => ({left:10, width:100}),
    setPointerCapture: n => captures.add(n),
    hasPointerCapture: n => captures.has(n),
    releasePointerCapture: n => captures.delete(n)
  }
  return {clientX:x, pointerId:id, button:0, isPrimary:true, currentTarget:target, stopPropagation(){}}
}

test('First seek into a different spotlight starts its requested position without touching the old decoder', () => {
  const scrubbing = createWallProgress()
  const starts = [], previous = []
  const track = scrubbing.bind('B', 'A', ratio=>previous.push(ratio), ratio=>starts.push(ratio))
  const e = pointer(85)
  track.onPointerDown(e)
  assert.deepEqual(starts,[.75])
  assert.deepEqual(previous,[])
  assert.ok(e.currentTarget.hasPointerCapture(1))
  const next = []
  const current = scrubbing.bind('B', 'B', ratio=>next.push(ratio), ()=>assert.fail())
  current.onPointerMove({...e,clientX:55})
  current.onPointerUp(e)
  assert.deepEqual(next,[.45])
  assert.equal(scrubbing.active(),false)
  assert.equal(e.currentTarget.hasPointerCapture(1),false)
})

test('Foreign pointers and controls cannot hijack a drag, and cancellation restores time updates', () => {
  for (const end of ['onLostPointerCapture','onPointerCancel','onPointerUp']) {
    const progress = createWallProgress()
    const moves = []
    const bar = progress.bind('A','A', value=>moves.push(value),()=>assert.fail())
    const e = pointer()
    bar.onPointerDown({...e,button:2})
    assert.equal(progress.active(),false)
    bar.onPointerDown(e)
    bar.onPointerMove({...e,pointerId:2,clientX:54})
    bar.onPointerMove(pointer(25))
    bar[end]({...e,pointerId:2})
    assert.ok(progress.active())
    bar.onPointerMove({...e,clientX:253})
    bar[end](e)
    bar.onPointerMove({...e,clientX:16})
    assert.deepEqual(moves,[.5,1])
    assert.equal(progress.active(),false)
  }
})

test('Changing focus or tracks releases capture even if the original element was removed', () => {
  const progress=createWallProgress()
  const e=pointer()
  const bar=progress.bind('C','C',()=>{},()=>assert.fail())
  bar.onPointerDown(e)
  progress.reconcile('C')
  assert.ok(progress.active())
  progress.reconcile('D')
  assert.equal(progress.active(),false)
  assert.equal(e.currentTarget.hasPointerCapture(1),false)
  bar.onPointerDown(e)
  progress.cancel()
  progress.cancel()
  assert.equal(progress.active(),false)
})

test('Hiding the desktop pauses video and leaves audio alone', () => {
  const calls=[]
  const media={tagName:'AUDIO',pause:()=>calls.push('paused')}
  hideWallMedia(media,()=>calls.push('update'))
  assert.deepEqual(calls,[])
  media.tagName='VIDEO'
  hideWallMedia(media,()=>calls.push('update'))
  assert.deepEqual(calls,['paused','update'])
})
