import type { FolderNode } from '../types.ts'

type FolderLink = Pick<FolderNode, 'id' | 'parentId' | 'linkedFolderId'>

// The snapshot is immutable. Both the notebook and gallery use the same cycle-safe walk,
// but only the notebook also matches workspace IDs and path prefixes.
export function indexFolders<T extends FolderLink>(nodes: readonly T[]) {
  const byId = new Map<number, T>()
  const children = new Map<number, number[]>()
  for (const node of nodes) {
    if (!byId.has(node.id)) byId.set(node.id, node)
    if (node.parentId == null) continue
    const siblings = children.get(node.parentId)
    if (siblings) siblings.push(node.id)
    else children.set(node.parentId, [node.id])
  }

  function branch(root: number): Set<number> {
    const ids = new Set([root])
    // Insertion order gives a queue without repeatedly shifting arrays.
    for (const id of ids) {
      const kids = children.get(id)
      if (kids) for (const child of kids) ids.add(child)
    }
    return ids
  }

  function linked(root: number): Set<number> {
    const result = new Set<number>()
    for (const id of branch(root)) {
      const link = byId.get(id)?.linkedFolderId
      if (link != null) result.add(link)
    }
    return result
  }

  return { byId, branch, linked }
}

// Cache positions only when this view actually receives a selection or keyboard action.
// Keep visual order, even when the user selected paths in reverse order.
export function createVisibleSelection<T extends { path: string }>(items: readonly T[]) {
  let positions: Map<string, number> | undefined
  function index() {
    if (!positions) {
      positions = new Map()
      for (let i = 0; i < items.length; i++) {
        const path = items[i].path
        if (!positions.has(path)) positions.set(path, i)
      }
    }
    return positions
  }

  function get(path: string): T | undefined {
    const position = index().get(path)
    return position === undefined ? undefined : items[position]
  }

  function select(paths: ReadonlySet<string>): T[] {
    if (!paths.size || !items.length) return []
    // Avoid sorting a dense selection and preserve all matches on duplicate paths.
    if (paths.size * 8 >= items.length || index().size !== items.length)
      return items.filter(item => paths.has(item.path))
    const hits: number[] = []
    const ranks = index()
    for (const path of paths) {
      const position = ranks.get(path)
      if (position !== undefined) hits.push(position)
    }
    return hits.sort((a, b) => a - b).map(i => items[i])
  }

  return { select, get }
}