import test from 'node:test'
import assert from 'node:assert/strict'
import {importNovel} from '../src/utils/novelImport.ts'
import {updateImage,loadShelf} from '../src/utils/notebookBookshelfModel.ts'

test('import common chapter headings and preserve Markdown as offline text',()=>{
  const b=importNovel('春.md',new TextEncoder().encode('第一章 东风\n正文\n# 雨水\n不加载 ![](https://example.invalid)'))
  assert.equal(b.title,'春')
  assert.deepEqual(b.blocks.map(x=>x.text),['# 第一章 东风\n正文','# 雨水\n不加载 ![](https://example.invalid)'])
  assert.equal(importNovel('GBK.txt',Uint8Array.of(0xd6,0xd0,0xce,0xc4)).blocks[0].text,'中文')
  assert.throws(()=>importNovel('empty.txt',new ArrayBuffer(0)))
  assert.throws(()=>importNovel('data.txt',Uint8Array.of(0,1)))
})

test('custom image width, rotation, mode and multiple bookmarks persist',()=>{
  const book=importNovel('秋.txt',new TextEncoder().encode('长街\n晚风'))
  book.marks=[0,3].map(offset=>({id:book.blocks[0].id,offset,label:'秋'}))
  book.mode='scroll'
  book.blocks.push({kind:'image',id:'i',source:{assetId:123},width:1,caption:'图'})
  book.blocks=updateImage(book.blocks,'i',{rotation:270,percent:59})
  const saved=loadShelf(JSON.parse(JSON.stringify({version:1,books:[book],manualRemoved:true})))
  assert.equal(saved.books[0].blocks.at(-1).percent,59)
  assert.equal(saved.books[0].blocks.at(-1).rotation,270)
  assert.deepEqual(saved.books[0],book)
})
