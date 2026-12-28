export function scheduleLyricNotice(expire: () => void, elapsed = 0) {
  const timer = setTimeout(expire, Math.max(0, 3000 - elapsed))
  return () => clearTimeout(timer)
}
