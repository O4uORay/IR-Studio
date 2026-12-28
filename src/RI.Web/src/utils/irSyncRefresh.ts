// The phone sends files independently. A short upload can finish entirely
// between two polls. Only successful database commits advance this count.
export function irSyncRefresh(reload: () => Promise<unknown>, onResult: (count: number, ok: boolean) => void) {
  let applied = 0
  let nextAttempt = 0
  let running: Promise<void> | undefined

  function update(count: number) {
    running = Promise.resolve().then(reload).then(result => result !== false, () => false)
      .then(ok => {
        if (ok) applied = count
        else nextAttempt = performance.now() + 4000
        onResult(count, ok)
      })
      .finally(() => { running = undefined })
    return running
  }

  return {
    observe(count: number) {
      const now = performance.now()
      if (count <= applied || running || now < nextAttempt) return
      // Refresh immediately once, then coalesce bursts while the independent
      // 350 ms receiver poll keeps progress and the QR session responsive.
      nextAttempt = now + 1500
      return update(count)
    },
    async finish(count: number) {
      await running
      if (count > applied) await update(count)
    }
  }
}
