export type RecentView = { path: string; lastViewedAt: number }
export const RECENT_SORT_DEFAULT = { mode: 'recent', direction: 'desc' } as const

export function mergeRecentViews(saved: readonly RecentView[], updates: readonly RecentView[]): RecentView[] {
  const latest = new Map<string, RecentView>()
  for (const view of [...updates, ...saved]) {
    const existing = latest.get(view.path)
    if (!existing || view.lastViewedAt > existing.lastViewedAt) latest.set(view.path, view)
  }
  return [...latest.values()].sort((a, b) => b.lastViewedAt - a.lastViewedAt)
}

export function compareRecentViews(
  ranks: ReadonlyMap<string, number>, a: string, b: string, direction: 'desc' | 'asc'
): number {
  const first = ranks.get(a)
  const second = ranks.get(b)
  if (first === undefined) return second === undefined ? 0 : 1
  if (second === undefined) return -1
  return (first - second) * (direction === 'desc' ? 1 : -1)
}
