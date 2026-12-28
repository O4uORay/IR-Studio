import { invoke } from '../bridge.ts'

type Lookup = { host: string; hits: Record<string, string> }
type Reply = (url?: string) => void
type BatchRunner = (work: () => void) => void
let pending = new Map<string, Reply[]>()
let batchRunner: BatchRunner = work => work()

export function setThumbnailLookupBatchRunner(runner: BatchRunner) {
  batchRunner = runner
}

export function hasNativeThumbnailHost(): boolean {
  return Boolean(globalThis.window?.chrome?.webview)
}

export function lookupViewportThumbnail(source: string, reply: Reply) {
  if (!pending.size) queueMicrotask(flush)
  const listeners = pending.get(source)
  if (listeners) listeners.push(reply)
  else pending.set(source, [reply])
}

function flush() {
  const batch = [...pending]
  pending = new Map()
  for (let offset = 0; offset < batch.length; offset += 192) {
    const items = batch.slice(offset, offset + 192)
    let finished = false
    const complete = (result?: Lookup | null) => {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      batchRunner(() => {
        for (const [source, listeners] of items) {
          const name = result?.hits[source]
          const url = result && /^ir-thumbnails-[a-f0-9]{32}\.invalid$/.test(result.host) && name && /^[a-f0-9]{40}\.jpg$/i.test(name)
            ? 'https://' + result.host + '/' + name : undefined
          for (const reply of listeners) reply(url)
        }
      })
    }
    const deadline = setTimeout(() => complete(), 120)
    void invoke<Lookup | null>('thumbnailCacheLookup', { sources: items.map(([source]) => source) })
      .then(complete, () => complete())
  }
}

export function nativeThumbnailRequest(source: string, priority: 1 | 2) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  const url = new URL(source)
  url.searchParams.set('rid', id)
  url.searchParams.set('priority', String(priority))
  return {
    url: url.href,
    signal(level: 0 | 1 | 2) {
      window.chrome?.webview?.postMessage({ thumbnailRequest: id, priority: level })
    }
  }
}
