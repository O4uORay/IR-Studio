import {test} from 'node:test'
import assert from 'node:assert/strict'
import {insertSheet,removeSheet,pageNumber} from '../src/utils/bookSheets.ts'
import {newBook,loadShelf,insert} from '../src/utils/notebookBookshelfModel.ts'

test('explicit blank sheets persist without padding the preceding text',()=>{
  const b=newBook('album')
  const a=insertSheet(b),next=insertSheet(a.book)
  assert.equal(new Set(next.book.blocks.map(x=>x.id)).size,3)
  assert.ok(next.book.blocks.every(x=>x.text===''))
  const reloaded=loadShelf(JSON.parse(JSON.stringify({version:1,books:[next.book]}))).books[0]
  assert.equal(reloaded.blocks[2].sheet,next.place.id)
  assert.deepEqual(removeSheet(reloaded,next.place.id).blocks,a.book.blocks)
  assert.equal(removeSheet(b,''),b)
})
test('inserting into a long paragraph moves bookmarks and artwork with the tail',()=>{
  const b=newBook('notes'),id=b.blocks[0].id
  b.blocks[0].text='山川湖海'
  b.artwork=[{anchor:{id,offset:2},stickers:[{id:'image'}],strokes:[{id:'ink'}]}]
  b.marks=[{id,offset:3,label:'海'}]
  const result=insertSheet(b,{id,offset:2})
  const n=result.book,tail=n.blocks[2]
  assert.equal(n.blocks[0].text,'山川')
  assert.equal(tail.text,'湖海')
  assert.deepEqual(n.artwork[0].anchor,{id:tail.id,offset:0})
  assert.equal(n.marks[0].offset,1)
  assert.equal(n.marks[0].id,tail.id)
  const restored=removeSheet(n,result.place.id)
  assert.equal(restored.blocks.map(x=>x.text).join(''),b.blocks[0].text)
  assert.equal(restored.artwork[0].stickers[0].id,'image')
  assert.equal(restored.artwork[0].strokes[0].id,'ink')
})
test('manual sheet removal is scoped to its own pictures, ink and bookmarks',()=>{
  const {book:b,place}=insertSheet(newBook('art'))
  b.blocks=insert(b.blocks,place.id,0,[{assetId:123}])
  assert.ok(b.blocks.slice(1).every(x=>x.sheet===place.id))
  b.artwork=[{anchor:place},{anchor:{id:b.blocks[0].id,offset:0}}]
  b.marks=[place]
  const n=removeSheet(b,place.id)
  assert.equal(n.blocks.length,1)
  assert.equal(n.artwork.length,1)
  assert.equal(n.marks.length,0)
  assert.equal(b.blocks[2].source.assetId,123)
})
test('page number is one-based, integral and bounded',()=>{
  assert.equal(pageNumber(' 12 ',12),12)
  assert.equal(pageNumber('1',12),1)
  for(const input of ['0','-2','1e1','13','2.2',''])assert.equal(pageNumber(input,12),null)
})
