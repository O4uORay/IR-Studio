export type SyncBatch = {
  id:string
  phase:'checking'|'receiving'|'complete'|'canceled'|'failed'|'interrupted'
  total:number
  imported:number
  skipped:number
  totalBytes:number
  receivedBytes:number
}

export function batchState(batch:SyncBatch) {
  const pending = batch.phase === 'checking' || batch.phase === 'receiving'
  const done = batch.imported + batch.skipped
  const missing = Math.max(0,batch.total - done)
  const success = batch.phase === 'complete' && done === batch.total
  const fraction = batch.totalBytes > 0 ? batch.receivedBytes / batch.totalBytes :
    batch.total > 0 ? done / batch.total : 0
  // Only a verified completion may show 100%, even if all bytes arrived.
  const percent = success ? 100 : Math.min(99,Math.max(0,Math.floor(fraction * 100)))
  return {pending,done,missing,success,percent}
}
