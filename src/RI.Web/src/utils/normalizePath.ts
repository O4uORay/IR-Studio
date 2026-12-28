/** Use the same key for the Windows folder tree, saved filters and gallery queries. */
export function normalizePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const windows = /^[a-z]:|^\/\//i.test(normalized) ||
    (typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent))
  return windows ? normalized.toLowerCase() : normalized
}

/** Keep the persisted viewer directory key in Windows spelling. */
export function mediaDirectory(path:string) {
  const key=normalizePath(path).toLowerCase()
  return key.slice(0,Math.max(0,key.lastIndexOf('/'))).replaceAll('/','\\')
}
