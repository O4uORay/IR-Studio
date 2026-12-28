import test from 'node:test'
import assert from 'node:assert/strict'
import {createNotebookStore,normalizePersistedNotebookState,readPieces} from '../src/utils/notebookModel.ts'
import {packNotes,unpackNotes} from '../src/utils/notebookTransfer.ts'

const box={id:'test',x:12,y:950,width:320}
const pieces=[{...box,kind:'text',text:'标题与正文'}, {...box,id:'image',kind:'image',ratio:.75,source:{key:'a'.repeat(32)+'.png'}}]
test('Note sheet keeps old prose, coordinates, layer order and image keys across reload and note transfer',()=>{
  const store=createNotebookStore({persist:()=>{}})
  const id=store.createNote(undefined,{content:'原来的正文'})
  const before=store.getSnapshot().state
  assert.equal(normalizePersistedNotebookState(before).notes.find(n=>n.id===id).content,'原来的正文')
  store.updateNote(id,{pieces})
  const state=normalizePersistedNotebookState(JSON.parse(JSON.stringify(store.getSnapshot().state)))
  assert.deepEqual(state.notes.find(n=>n.id===id).pieces,pieces)
  const packed=packNotes(state,new Set([id]))
  const copy=unpackNotes(state,packed).first
  assert.deepEqual(copy.pieces,pieces)
  assert.equal(copy.content,'原来的正文')
  assert.notEqual(copy.id,id)
})
test('Invalid geometry, duplicate ids and nonlocal image keys cannot enter a sheet',()=>{
  assert.deepEqual(readPieces([null,{...pieces[0],width:Infinity},{...pieces[1],source:{key:'../x.png'}},...pieces,...pieces]),pieces)
})
