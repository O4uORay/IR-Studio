import assert from 'node:assert/strict'
import {test} from 'node:test'
import {packBook,packNotes,unpackBook,unpackNotes} from '../src/utils/notebookTransfer.ts'
import {createNotebookStore,normalizePersistedNotebookState} from '../src/utils/notebookModel.ts'
import {loadShelf} from '../src/utils/notebookBookshelfModel.ts'

const sound={mode:'custom',customPath:'C:/personal/alarm.wav'}
const alarm={enabled:true,triggerAt:1980000000000,repeat:'daily',lastTriggeredAt:400}
const todo={id:'task',text:'test',done:true,createdAt:5,alarm}
const photo={assetId:4,path:'C:/foo/image.png',name:'cover.png'}
const uri='https://ir-media.local/asset?path=local&nbref=1'
const safe={path:'D:/Imported/0.png',name:'cover.png',external:true,url:uri,thumbUrl:uri}
const n={categoryId:'c',id:'a',title:'方舟',content:'正文\n\n第二段',alarm,unreadAlert:true,autoSortTodos:true,
  lastTriggeredSummary:'private reminder',todos:[todo],images:[],createdAt:5,updatedAt:8,order:2}
const categories=[{id:'c',name:'随手记',createdAt:3,updatedAt:8},{id:'d',name:'其他',createdAt:4,updatedAt:9}]
const plain={version:1,categories,notes:[n,{...n,id:'b',categoryId:'d',title:'另一条',order:1}],alarmSound:sound}
const ids=(...ids)=>new Set(ids)
const copy=x=>JSON.parse(JSON.stringify(x))
const importedKey='1'.repeat(32)+'.png'
const external={key:importedKey}
const book={id:'one',kind:'book',title:'山海',subtitle:'甲卷',updated:150,tone:2,cover:external,mode:'single',blocks:[
  {id:'line',sheet:'line',kind:'text',text:'# chapter 1'},
  {id:'photo',sheet:'line',kind:'image',width:1,percent:54,rotation:21,caption:'me',source:external},
  {id:'text',sheet:'line2',kind:'text',text:'Next page'}
],marks:[{id:'line',offset:2,label:'chapter 1'}],artwork:[
  {pageId:'paper',pageIndex:0,anchor:{id:'text',offset:4},stickers:[
    {id:'sticker',pageIndex:0,source:external,x:.1,y:.2,width:.12,rotation:6,zIndex:0,frameStyle:'tape',caption:'cover'}
  ],strokes:[{id:'ink',pageIndex:0,tool:'pen',size:8,opacity:.65,color:'#fed123',points:[[0,0,.5],[.8,.5,.7]],corners:true,curve:'soft'}]}
]}
const shelf={version:1,manualRemoved:false,books:[book]}

test('irnote · only explicitly selected notes and their categories leave the device',()=>{
  const special=[{...n,id:'ir-dev-progress-note',content:'private logs'},{...n,id:'invisible',private:true}]
  const p=packNotes({...plain,notes:[...plain.notes,...special]},ids('a',...special.map(n=>n.id)))
  assert.deepEqual(p.categories,[categories[0]])
  assert.deepEqual(p.notes.map(x=>x.id),['a'])
  assert.equal(p.notes[0].content,n.content)
  assert.equal(p.notes[0].alarm.enabled,false)
  assert.equal(p.notes[0].todos[0].alarm.enabled,false)
  assert.ok(!JSON.stringify(p).includes('private')&&!JSON.stringify(p).includes('alarm.wav'))
  assert.throws(()=>packNotes(plain,ids('unknown')))
})
test('irnote · persisted privacy markers are preserved and excluded from every export scope',()=>{
  for(const flag of ['private','isPrivate','hidden']){
    const loaded=normalizePersistedNotebookState({...plain,notes:[{...n,[flag]:true},plain.notes[1]]})
    assert.deepEqual(packNotes(loaded,ids('a','b')).notes.map(n=>n.id),['b'])
    assert.throws(()=>packNotes(loaded,ids('a')))
    assert.throws(()=>unpackNotes(plain,loaded))
  }
})
test('irnote · new IDs, preserved title collisions, manual order, reminders and local image names',()=>{
  const p=copy(packNotes(plain,ids('a','b')))
  p.notes[0].images=[safe]
  p.notes[0].alarm.enabled=true
  p.notes[0].todos[0].alarm.enabled=true
  const {state,first,count}=unpackNotes(plain,p)
  assert.equal(first.content,plain.notes[1].content)
  assert.equal(count,2)
  assert.equal(state.notes[0],n)
  assert.equal(state.alarmSound,sound)
  const item=state.notes.at(-1)
  assert.equal(item.images[0].name,'cover.png')
  assert.equal(item.images[0].external,true)
  assert.notEqual(item.id,n.id)
  assert.notEqual(item.todos[0].id,todo.id)
  assert.notEqual(item.categoryId,n.categoryId)
  assert.equal(item.alarm.enabled,false)
  assert.equal(item.todos[0].alarm.enabled,false)
  assert.equal(item.unreadAlert,false)
  assert.ok(item.title.startsWith('方舟')&&item.title!==n.title)
  assert.ok(item.todos[0].done)
  assert.equal(item.updatedAt,n.updatedAt)
  const next=unpackNotes(state,p).state
  assert.equal(next.notes.length,6)
  assert.equal(new Set(next.notes.map(n=>n.id)).size,6)
  assert.equal(new Set(next.categories.map(c=>c.id)).size,6)
  assert.equal(new Set(next.notes.map(n=>n.title)).size,6)
  assert.equal(normalizePersistedNotebookState(copy(next)).notes.length,6)
})
test('irnote · reject invalid references, malicious links and broken categories without changing the working library',()=>{
  const before=copy(plain)
  for(const patch of [p=>p.notes[0].images.push(photo),p=>p.notes[0].images.push({...safe,url:'file:///nowhere'}),
    p=>p.notes[0].images.push({...safe,url:'https://untrusted.example/asset?nbref=1'}),
    p=>p.notes[0].categoryId='wrong',p=>p.notes.push(p.notes[0]),p=>p.categories.push(p.categories[0]),
    p=>p.notes[0].id='ir-dev-progress-note',p=>p.version=2,p=>p.notes=[]]){
    const p=copy(packNotes(plain,ids('a')))
    patch(p)
    assert.throws(()=>unpackNotes(plain,p))
    assert.deepEqual(plain,before)
  }
})
test('irnote · accepted transactions do not re-save or replace existing alarm settings',()=>{
  const writes=[],alarms=[]
  const store=createNotebookStore({persist:x=>writes.push(x),syncHostAlarms:x=>alarms.push(x)})
  const {state,first}=unpackNotes(store.getSnapshot().state,packNotes(plain,ids('a')))
  store.acceptImportedNotes(state,first)
  assert.equal(store.getSnapshot().selectedNoteId,first.id)
  assert.equal(store.getSnapshot().selectedCategoryId,first.categoryId)
  assert.equal(writes.length,0)
  assert.equal(alarms.length,0)
  store.updateNote(first.id,{content:'可以编辑'})
  assert.equal(store.getSnapshot().state.notes[0].content,'可以编辑')
})
test('irbook · relink paragraphs, sheets, marks, artwork and reading position on every import',()=>{
  const p=copy(packBook(book,true,{id:'text',offset:4}))
  const result=unpackBook(shelf,p)
  const b=result.book
  assert.equal(result.shelf.books[0],book)
  assert.equal(result.shelf.books.length,2)
  assert.notEqual(b.id,book.id)
  assert.notEqual(b.title,book.title)
  assert.equal(b.subtitle,book.subtitle)
  assert.equal(b.mode,book.mode)
  assert.equal(b.updated,book.updated)
  assert.deepEqual(b.cover,external)
  assert.equal(b.blocks[0].sheet,b.blocks[0].id)
  assert.equal(b.blocks[1].sheet,b.blocks[0].sheet)
  assert.notEqual(b.blocks[2].sheet,b.blocks[1].sheet)
  assert.equal(b.marks[0].id,b.blocks[0].id)
  assert.deepEqual(result.place,{id:b.blocks[2].id,offset:4})
  const page=b.artwork[0]
  assert.notEqual(page.pageId,'paper')
  assert.equal(page.anchor.id,b.blocks[2].id)
  assert.equal(page.stickers[0].source.key,importedKey)
  assert.notEqual(page.stickers[0].id,'sticker')
  assert.notEqual(page.strokes[0].id,'ink')
  assert.deepEqual(page.strokes[0].points,book.artwork[0].strokes[0].points)
  assert.equal(loadShelf(copy(result.shelf)).books.length,2)
  const again=unpackBook(result.shelf,p)
  assert.notEqual(again.book.id,b.id)
  assert.notEqual(again.book.title,b.title)
  assert.notEqual(again.book.blocks[0].id,b.blocks[0].id)
})
test('irbook · marks and reading progress optional, internal guide and invalid assets excluded',()=>{
  const p=copy(packBook(book,false))
  assert.ok(!('marks'in p.book)&&!('place'in p))
  assert.throws(()=>packBook({...book,id:'ir-official-manual-book'},true))
  for(const patch of [
    p=>p.book.cover={assetId:1},p=>p.book.blocks[1].source={key:'../bad.png'},
    p=>p.book.blocks[1].source={diagram:3},p=>p.book.kind='sketchbook',
    p=>p.book.artwork[0].stickers[0].source={key:'unexpected'},
    p=>p.book.artwork[0].strokes[0].points[0][2]=Infinity,p=>p.book.blocks.push(p.book.blocks[0])]){
    const q=copy(p);patch(q)
    assert.throws(()=>unpackBook(shelf,q))
  }
})
