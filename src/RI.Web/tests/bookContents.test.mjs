import {test} from 'node:test'
import assert from 'node:assert/strict'
import {contentsFor,visibleContents,remapContents} from '../src/utils/bookContents.ts'
import {insertSheet,removeSheet} from '../src/utils/bookSheets.ts'
import {packBook,unpackBook} from '../src/utils/notebookTransfer.ts'
import {newBook,move,loadShelf,saveBook} from '../src/utils/notebookBookshelfModel.ts'

const photo={key:'1'.repeat(32)+'.png'}
const input=()=>({
  ...newBook('画与诗'),subtitle:'图书',blocks:[
    {kind:'text',id:'first',text:'# 第一章\n正文\n## 风景\n### 山川\n#### 非标题\n#\n续页'},
    {kind:'image',id:'art',source:photo,width:1,caption:'图一'},
    {kind:'text',id:'last',text:'# 第二章\n结尾'}
  ],
  toc:[{id:'art',offset:0,level:2,label:'画廊'},{id:'first',offset:6,level:3,label:'提示'}],
  showContents:true,marks:[{id:'last',offset:0,label:'书签'}]
})
const shelf={version:1,books:[],manualRemoved:true}
const copy=value=>JSON.parse(JSON.stringify(value))

test('contents · three dynamic heading levels, explicit image entries and nested disclosure',()=>{
  const b=input(),toc=contentsFor(b.blocks,b.toc)
  assert.deepEqual(toc.entries.map(x=>[x.label,x.level]),[['第一章',1],['提示',3],['风景',2],['山川',3],['画廊',2],['第二章',1]])
  assert.equal(toc.chapterAt({id:'first',offset:12}).label,'风景')
  assert.equal(toc.chapterAt({id:'art',offset:0}).label,'画廊')
  assert.deepEqual(visibleContents(toc.entries,new Set([toc.entries[2].key])).map(x=>x.label),['第一章','提示','风景','画廊','第二章'])
  assert.deepEqual(visibleContents(toc.entries,new Set([toc.entries[0].key])).map(x=>x.label),['第一章','第二章'])
})
test('contents · sheet splitting, deleting and text edits preserve or remove the intended anchors',()=>{
  const b=input(),added=insertSheet(b,{id:'first',offset:4})
  const right=added.book.blocks[2]
  const mark=added.book.toc[1]
  assert.equal(mark.id,right.id);assert.equal(mark.offset,2)
  const named={...added.book,toc:[...added.book.toc,{...added.place,label:'插页',level:1}]}
  const next=removeSheet(named,added.place.id)
  assert.deepEqual(next.toc,added.book.toc)
  const changed=next.blocks.map(row=>row.id===right.id?{...row,text:'++'+row.text}:row)
  assert.equal(remapContents(next.toc,next.blocks,changed)[1].offset,4)
  assert.deepEqual(remapContents(b.toc,b.blocks,b.blocks.filter(x=>x.id!=='art')).map(x=>x.label),['提示'])
  const moved=move(b.blocks,1,0)
  assert.equal(contentsFor(moved,b.toc).entries[0].label,'画廊')
})
test('contents · live page numbers follow reflow and new heading labels',()=>{
  const b=input()
  const toc=contentsFor(b.blocks,b.toc)
  const sheet=(id,offset=0)=>({anchor:()=>({id,offset})})
  const large=[sheet(''),sheet('art')],small=[sheet(''),sheet('first',6),sheet('first',12),sheet('art'),sheet('last')]
  assert.deepEqual([...toc.pageNumbers(large).values()],[1,1,1,1,2,2])
  assert.deepEqual([...toc.pageNumbers(small).values()],[1,2,2,3,4,5])
  b.blocks[2].text='# 改名'
  assert.equal(contentsFor(b.blocks,b.toc).entries.at(-1).label,'改名')
})
test('contents · v1 old and new books, reopening and repeated re-export do not duplicate contents',()=>{
  let b=input()
  const original=copy(b)
  const old=copy(b);delete old.toc;delete old.showContents
  const legacy=unpackBook(shelf,{version:1,book:old}).book
  assert.equal(legacy.toc,undefined)
  assert.equal(contentsFor(legacy.blocks).entries.length,4)
  for(let step=0;step<4;step++){
    const data=copy(packBook(b,false,{id:b.blocks[1].id,offset:0}))
    const result=unpackBook(shelf,data)
    const opened=loadShelf(copy(saveBook(shelf,result.book))).books[0]
    assert.notEqual(opened.id,b.id)
    assert.equal(opened.showContents,true)
    assert.equal(opened.toc.length,2)
    assert.equal(opened.marks,undefined)
    assert.equal(opened.toc[0].id,opened.blocks[1].id)
    assert.equal(opened.toc[1].id,opened.blocks[0].id)
    assert.deepEqual(result.place,{id:opened.toc[0].id,offset:0})
    assert.equal(contentsFor(opened.blocks,opened.toc).entries.length,6)
    if(!step)assert.deepEqual(b,original)
    b=opened
  }
})
test('contents · malformed entries cannot redirect to an unrelated page on import',()=>{
  for(const patch of [{offset:-1},{offset:.5},{offset:1},{id:'missing'},{level:0},{level:4},{label:' '},{label:'x'.repeat(161)}]){
    const b=input()
    Object.assign(b.toc[0],patch)
    assert.throws(()=>unpackBook(shelf,packBook(b,true)))
  }
  assert.equal(shelf.books.length,0)
})
test('contents · 2,000 headings use layout anchors without materializing every page per entry',()=>{
  const blocks=Array.from({length:2000},(_,i)=>({id:String(i),kind:'text',text:'# Chapter '+i}))
  const outline=contentsFor(blocks)
  let count=0
  const pages=blocks.map(block=>({anchor(){count++;return {id:block.id,offset:0}}}))
  const numbers=outline.pageNumbers(pages)
  assert.equal(numbers.get(outline.entries.at(-1).key),2000)
  assert.ok(count<=pages.length)
})
