import test from 'node:test'
import assert from 'node:assert/strict'
import {loadShelf,restore,manualId,move,saveBook,newBook,removeBook,insert,updateImage,paragraph} from '../src/utils/notebookBookshelfModel.ts'
const reload=s=>loadShelf(JSON.parse(JSON.stringify(s)))
test('shelf create rename, cover, order, reload, remove',()=>{
  const book=newBook('小说')
  let s=saveBook(loadShelf(null),book)
  s=saveBook(s,{...book,title:'日记',cover:{assetId:501}})
  s=reload({...s,books:move(s.books,1,0)})
  assert.equal(s.books[0].title,'日记')
  assert.equal(s.books[0].cover.assetId,501)
  assert.deepEqual(removeBook(s,book.id).books.map(b=>b.id),[manualId])
})
test('manual tombstone and reset preserve annotations',()=>{
  const s=loadShelf(undefined)
  assert.equal(s.books[0].id,manualId)
  assert.deepEqual(s.books[0].blocks.filter(b=>b.kind==='image').map(b=>b.source.diagram),[10,11,12,13,14,15])
  const deleted=reload(removeBook(s,manualId))
  assert.ok(deleted.manualRemoved && !deleted.books.length)
  assert.equal(restore(deleted).books[0].id,manualId)
  s.books[0].blocks.push(paragraph('批注'))
  assert.equal(restore(s).books[1].blocks.at(-1).text,'批注')
  assert.throws(()=>loadShelf({version:2}))
})
test('insert inline, change size, caption, move and remove reference only',()=>{
  const b=paragraph('开头结尾')
  let blocks=insert([b],b.id,2,[{assetId:501}])
  assert.deepEqual(blocks.map(x=>x.text),['开头',undefined,'结尾'])
  const id=blocks[1].id
  blocks=updateImage(blocks,id,{width:2,caption:'插图'})
  assert.equal(blocks[1].width,2)
  assert.equal(move(blocks,1,0)[0].caption,'插图')
  assert.deepEqual(updateImage(blocks,id,null).map(x=>x.text),['开头','结尾'])
})
