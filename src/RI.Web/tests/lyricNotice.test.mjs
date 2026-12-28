import test from 'node:test'
import assert from 'node:assert/strict'
import { scheduleLyricNotice } from '../src/utils/lyricNotice.ts'

test('lyric feedback resets on rematch and is cancelled on teardown', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let expired = 0
  const start = () => scheduleLyricNotice(() => expired++)
  const reset = start()
  t.mock.timers.tick(1200)
  reset()
  start()
  t.mock.timers.tick(2999)
  assert.equal(expired, 0)
  t.mock.timers.tick(1)
  assert.equal(expired, 1)
  start()()
  t.mock.timers.tick(3000)
  assert.equal(expired, 1)
})
