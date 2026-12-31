import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createVisibleSelection, indexFolders } from '../src/utils/galleryIndex.ts'
import { computePickerFolderImageCounts, filterImagesByPickerFolder } from '../src/utils/notebookPickerTree.ts'

test('sparse, dense, stale and reversed selections match the visible view in display order', () => {
  const items = Array.from({ length: 200 }, (_, id) => ({ path: String(id), id }))
  const idx = createVisibleSelection(items)
  for (const count of [0, 1, 2, 24, 25, 120, 200]) {
    const paths = new Set(items.slice(0, count).reverse().map(a => a.path))
    if (count) paths.add('filtered-out')
    assert.deepEqual(idx.select(paths), items.filter(a => paths.has(a.path)))
  }
  assert.equal(idx.get('filtered-out'), undefined)
  assert.equal(idx.get('0'), items[0])
  const next = createVisibleSelection([...items, { path: '0', id: 201 }])
  assert.deepEqual(next.select(new Set(['0'])).map(a => a.id), [0, 201])
  assert.equal(next.get('0'), items[0])
})

test('workspace links stay distinct from node IDs, cycles terminate and orphan children survive', () => {
  const nodes = [{id: 2, parentId: 1, linkedFolderId: 8}, {id: 1, parentId: 2},
    {id: 3, parentId: 2, linkedFolderId: 0}, {id: 4, parentId: 8, linkedFolderId: 9}]
  const index = indexFolders(nodes)
  assert.deepEqual([...index.linked(1)], [8, 0])
  assert.deepEqual([...index.linked(8)], [9])
  assert.equal(index.linked(404).size, 0)
  const rows = [2, 8, 0, 9].map(folderId => ({folderId, path: String(folderId)}))
  const counts = computePickerFolderImageCounts(rows, nodes, [])
  assert.equal(counts.byFolderNodeId.get(1), 3)
  assert.deepEqual(filterImagesByPickerFolder(rows, {folderId: 1}, nodes), rows.slice(0, 3))
})