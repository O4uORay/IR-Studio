type Schedule = (job: () => void) => () => void

// Optional restores cannot precede the host's first verified frame. A direct
// user action can consume its own task immediately without running the rest.
export function createStartupQueue(schedule: Schedule) {
  const pending = new Set<() => void>()
  let visible = false
  let stop: (() => void) | undefined
  function arm() {
    if (!visible || stop || !pending.size) return
    stop = schedule(() => {
      stop = undefined
      const next = pending.values().next().value
      try { next?.() } finally { arm() }
    })
  }

  function defer(work: () => void) {
    function cancel() {
      const had = pending.delete(run)
      if (pending.size === 0 && stop) {
        stop()
        stop = undefined
      }
      return had
    }
    function run() {
      if (cancel()) work()
    }
    pending.add(run)
    arm()
    return { run, cancel }
  }

  return { defer, reveal() { visible = true; arm() } }
}

export const startupIdle = createStartupQueue(job => {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(job, {timeout: 700})
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(job, 32)
  return () => window.clearTimeout(id)
})
