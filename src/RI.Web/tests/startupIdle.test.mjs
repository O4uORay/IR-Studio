import {test} from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createStartupQueue } from '../src/utils/startupIdle.ts'

function clock() {
  const jobs = new Map()
  const schedule = cb => { jobs.set(cb,cb); return () => jobs.delete(cb) }
  const run = () => {const next=jobs.values().next().value; if(next){jobs.delete(next);next()}}
  return {queue:createStartupQueue(schedule), jobs, run}
}

test('optional startup work waits for host reveal and uses separate idle turns', () => {
  const {queue, jobs, run} = clock(), order=[]
  queue.defer(()=>order.push('assistant'))
  queue.defer(()=>order.push('widgets'))
  assert.equal(jobs.size,0)
  queue.reveal()
  queue.reveal()
  assert.equal(jobs.size,1)
  run()
  assert.deepEqual(order,['assistant'])
  run()
  assert.deepEqual(order,['assistant','widgets'])
  assert.equal(jobs.size,0)
})

test('unmount drops pending work and demand can consume a task once before idle', () => {
  const {queue, jobs, run} = clock(), order=[]
  const a=queue.defer(()=>order.push('abandoned'))
  a.cancel()
  const b=queue.defer(()=>order.push('requested'))
  b.run()
  queue.reveal()
  b.run()
  const c=queue.defer(()=>order.push('closed'))
  c.cancel()
  run()
  assert.deepEqual(order,['requested'])
  assert.equal(jobs.size,0)
})

test('the first screen queues optional hosts but keeps the selection listener ready', () => {
  const src=name=>readFileSync(new URL('../src/'+name,import.meta.url),'utf8')
  assert.match(src('assistant/gateway.ts'),/startupIdle\.defer/)
  assert.match(src('widgets/WidgetRuntime.tsx'),/startupIdle\.defer/)
  assert.match(src('components/canvas/StartupHandoff.tsx'),/await ready\([\s\S]*startupIdle\.reveal/)
})