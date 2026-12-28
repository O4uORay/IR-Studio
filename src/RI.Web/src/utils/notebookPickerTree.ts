import type { Asset, FolderNode, SubfolderNode } from '../types'

export function normalizeTreePath(raw: string): string {
  return raw.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

export function isPathInsideFolder(assetPath: string, folderPath: string): boolean {
  const normAsset = normalizeTreePath(assetPath)
  const normFolder = normalizeTreePath(folderPath)
  if (!normAsset || !normFolder) return false
  return normAsset === normFolder || normAsset.startsWith(`${normFolder}\\`)
}

export interface PickerFolderSelection {
  folderId: number
  linkedFolderId?: number
  rootPath?: string
  subfolderPath?: string
}

/**
 * Computes exact image counts for every workspace FolderNode (including nested child folders)
 * and every recursive SubfolderNode (including all deeper descendant subfolders).
 */
export function computePickerFolderImageCounts(
  imageAssets: readonly Pick<Asset, 'folderId' | 'path' | 'phoneAlbumKey'>[],
  folders: readonly Pick<FolderNode, 'id' | 'parentId' | 'linkedFolderId' | 'rootPath'>[],
  subfolders: readonly Pick<SubfolderNode, 'workspaceNodeId' | 'path'>[]
): {
  byFolderNodeId: Map<number, number>
  bySubfolderPath: Map<string, number>
} {
  const byFolderNodeId = new Map<number, number>()
  const bySubfolderPath = new Map<string, number>()

  const normAssets = imageAssets.map(a => ({
    folderId: a.folderId,
    normPath: normalizeTreePath(a.path),
    phoneKey: a.phoneAlbumKey ? a.phoneAlbumKey.toLowerCase() : ''
  }))

  // 1) Precompute image count for every subfolder path (recursive prefix match + phone album key)
  const uniqueSubPaths = new Set<string>()
  for (const sub of subfolders) {
    const key = normalizeTreePath(sub.path)
    if (key) uniqueSubPaths.add(key)
  }
  for (const subKey of uniqueSubPaths) {
    let count = 0
    if (subKey.startsWith('phone:')) {
      const targetPhoneKey = subKey.slice('phone:'.length)
      for (let i = 0; i < normAssets.length; i += 1) {
        if (normAssets[i].phoneKey === targetPhoneKey) count += 1
      }
    } else {
      const prefix = `${subKey}\\`
      for (let i = 0; i < normAssets.length; i += 1) {
        const p = normAssets[i].normPath
        if (p === subKey || p.startsWith(prefix)) count += 1
      }
    }
    bySubfolderPath.set(subKey, count)
  }

  // 2) Compute recursive image count for every workspace FolderNode (matching linkedFolderId, folderId, rootPath, or child nodes)
  const childMap = new Map<number, number[]>()
  for (const f of folders) {
    if (f.parentId != null) {
      const list = childMap.get(f.parentId) ?? []
      list.push(f.id)
      childMap.set(f.parentId, list)
    }
  }
  const folderById = new Map(folders.map(f => [f.id, f]))

  const collectDescendantIds = (nodeId: number): number[] => {
    const result = [nodeId]
    const stack = [...(childMap.get(nodeId) ?? [])]
    while (stack.length > 0) {
      const cur = stack.pop()!
      result.push(cur)
      const kids = childMap.get(cur)
      if (kids) stack.push(...kids)
    }
    return result
  }

  for (const f of folders) {
    const descIds = collectDescendantIds(f.id)
    const folderIdSet = new Set<number>()
    const rootPrefixes: string[] = []
    for (const id of descIds) {
      const node = folderById.get(id)
      if (!node) continue
      folderIdSet.add(node.id)
      if (node.linkedFolderId != null) folderIdSet.add(node.linkedFolderId)
      if (node.rootPath) {
        const normRoot = normalizeTreePath(node.rootPath)
        if (normRoot) rootPrefixes.push(normRoot)
      }
    }
    let count = 0
    for (let i = 0; i < normAssets.length; i += 1) {
      const a = normAssets[i]
      if (folderIdSet.has(a.folderId)) {
        count += 1
        continue
      }
      if (rootPrefixes.some(root => a.normPath === root || a.normPath.startsWith(`${root}\\`))) {
        count += 1
      }
    }
    byFolderNodeId.set(f.id, count)
  }

  return { byFolderNodeId, bySubfolderPath }
}

/**
 * Filters image assets when a top-level folder or any nested subfolder is selected in NotebookAssetPickerModal.
 * - Subfolder selected: strictly returns images inside that subfolder (and its deeper descendants).
 * - Parent folder selected: returns all images under that folder (including child workspace nodes & all subfolders).
 */
export function filterImagesByPickerFolder<T extends Pick<Asset, 'folderId' | 'path' | 'phoneAlbumKey'>>(
  imageAssets: readonly T[],
  selection: PickerFolderSelection,
  folders: readonly Pick<FolderNode, 'id' | 'parentId' | 'linkedFolderId' | 'rootPath'>[] = []
): T[] {
  if (selection.subfolderPath) {
    const targetNorm = normalizeTreePath(selection.subfolderPath)
    if (!targetNorm) return []
    if (targetNorm.startsWith('phone:')) {
      const targetPhoneKey = targetNorm.slice('phone:'.length)
      return imageAssets.filter(a => (a.phoneAlbumKey ?? '').toLowerCase() === targetPhoneKey)
    }
    const prefix = `${targetNorm}\\`
    return imageAssets.filter(a => {
      const p = normalizeTreePath(a.path)
      return p === targetNorm || p.startsWith(prefix)
    })
  }

  const folderIdSet = new Set<number>([selection.folderId])
  if (selection.linkedFolderId != null) folderIdSet.add(selection.linkedFolderId)
  const rootPrefixes: string[] = []
  if (selection.rootPath) {
    const normRoot = normalizeTreePath(selection.rootPath)
    if (normRoot) rootPrefixes.push(normRoot)
  }

  if (folders.length > 0) {
    const stack = [selection.folderId]
    const visited = new Set<number>([selection.folderId])
    while (stack.length > 0) {
      const cur = stack.pop()!
      for (const node of folders) {
        if (node.parentId === cur && !visited.has(node.id)) {
          visited.add(node.id)
          stack.push(node.id)
          folderIdSet.add(node.id)
          if (node.linkedFolderId != null) folderIdSet.add(node.linkedFolderId)
          if (node.rootPath) {
            const norm = normalizeTreePath(node.rootPath)
            if (norm) rootPrefixes.push(norm)
          }
        }
      }
    }
  }

  return imageAssets.filter(a => {
    if (folderIdSet.has(a.folderId)) return true
    if (rootPrefixes.length > 0) {
      const p = normalizeTreePath(a.path)
      if (rootPrefixes.some(root => p === root || p.startsWith(`${root}\\`))) return true
    }
    return false
  })
}
