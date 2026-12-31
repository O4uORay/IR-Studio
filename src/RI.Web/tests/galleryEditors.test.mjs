import { test } from 'node:test'
import assert from 'node:assert/strict'
import { galleryEditorMenu, editorCandidate } from '../src/utils/galleryEditors.ts'

const img = { kind:'image', id:1, path:'img.png', extension:'.PNG', hidden:false }
const video = { ...img, kind:'video', id:2, path:'video.mp4', extension:'.mp4' }

test('editor sidebar preserves Prism fallback and never sends private or hidden selections to Cut', () => {
  const privacy = new Set([1])
  assert.equal(editorCandidate('openPrism',[video],[video,img],privacy),img)
  assert.equal(editorCandidate('openCut',[],[video],privacy),undefined)
  assert.equal(editorCandidate('openCut',[img,video],[],privacy),video)
  assert.equal(editorCandidate('openPrism',[{...img,hidden:true},{...img,extension:'.webp'}],[],privacy),undefined)
  assert.equal(editorCandidate('openCut',[{...video,hidden:true},img],[],privacy),undefined)
})

test('menu rechecks asset identity, visibility and private membership before invoking the editor', () => {
  const assets = new Map([[img.path,img]]), privacy = new Set(), calls = []
  const menu = () => galleryEditorMenu(img,assets,privacy,()=>calls.push('close'),{
    openPrism:a=>calls.push(['p',a.id]), openCut:a=>calls.push(['c',a.id]), cutout:a=>calls.push(['o',a.id])
  })
  const cut = menu().onEditVideo
  privacy.add(1)
  cut()
  assert.equal(menu().onEditVideo,undefined)
  menu().onEditImage()
  menu().onCutout()
  const before = menu()
  assets.set(img.path,{...img,id:3})
  before.onEditImage()
  assert.equal(menu().onEditImage,undefined)
  assets.set(img.path,{...img,hidden:true})
  assert.equal(menu().onCutout,undefined)
  assets.clear()
  assert.equal(menu().onEditImage,undefined)
  assert.deepEqual(calls,['close','close',['p',1],'close',['o',1],'close'])
})