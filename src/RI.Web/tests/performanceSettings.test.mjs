import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

test('concurrent settings reads share a reply and release it after completion', async t => {
  const sent = []
  let receive
  const hooks = registerHooks({
    resolve(name, context, next) {
      return next(name === '../bridge' ? '../bridge.ts' : name, context)
    }
  })
  const old = globalThis.window
  t.after(() => {
    hooks.deregister()
    if (old === undefined) delete globalThis.window
    else globalThis.window = old
  })
  globalThis.window = { chrome: { webview: {
    postMessage(message) { sent.push(message) },
    addEventListener(name, listener) { if (name === 'message') receive = listener }
  } } }
  const { loadHostUiSettings } = await import('../src/utils/safeStorage.ts')
  const a = loadHostUiSettings()
  const b = loadHostUiSettings()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].method, 'getUiSettings')
  receive({ data: 'unrelated' })
  receive({ data: JSON.stringify({ id: sent[0].id, result: { sidebar: { open: true } } }) })
  assert.equal((await a).sidebar.open, true)
  assert.equal(await a, await b)
  const c = loadHostUiSettings()
  assert.equal(sent.length, 2)
  receive({ data: { id: sent[1].id, result: { sidebar: { open: false } } } })
  assert.equal((await c).sidebar.open, false)
})

test('drawer travel defers only offscreen work and honors promotion and cancellation', async t => {
  const { scheduleThumbnail, deferThumbnailOverscan } = await import('../src/utils/viewportThumbnails.ts')
  const old = globalThis.window
  let resume
  globalThis.window = {
    setTimeout(fn) { resume = fn; return 1 },
    clearTimeout() { resume = undefined }
  }
  const jobs = []
  t.after(() => {
    jobs.forEach(job => job.cancel())
    if (old === undefined) delete globalThis.window
    else globalThis.window = old
  })
  const started = []
  deferThumbnailOverscan(240)
  for (const name of ['cancelled', 'offscreen', 'promoted']) {
    jobs.push(scheduleThumbnail(1, () => started.push(name)))
  }
  jobs[0].cancel()
  deferThumbnailOverscan(240)
  jobs.push(scheduleThumbnail(2, () => started.push('visible')))
  jobs[2].setPriority(2)
  assert.deepEqual(started, ['visible', 'promoted'])
  resume()
  assert.deepEqual(started, ['visible', 'promoted', 'offscreen'])
})
