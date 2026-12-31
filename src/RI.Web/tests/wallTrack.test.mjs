import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wallTrack } from '../src/utils/photoWall/track.ts'
import { wallAspect, buildWallFrame } from '../src/utils/photoWall/assetPool.ts'
import { DEFAULT_CONFIG } from '../src/utils/photoWall/config.ts'

test('wall music follows tag and custom cover precedence, never displays a playback URL as fallback artwork', () => {
  const item={id:8,kind:'audio',name:'01. Artiste - Long title.mp3',extension:'.mp3',thumbUrl:'https://ir-media.local/asset?path=fixture'}
  assert.deepEqual(wallTrack(item,{},{}),{title:'Long title',artist:'Artiste',cover:undefined})
  const meta={8:{title:'海边',artist:'小猫',hasArtwork:true,coverUrl:'art',folderCover:'folder'}}
  assert.deepEqual(wallTrack(item,meta,{8:'my cover'}),{title:'海边',artist:'小猫',cover:'my cover'})
  assert.equal(wallTrack(item,meta,{}).cover,'art')
  assert.equal(wallTrack(item,{8:{hasArtwork:true}},{}).cover,item.thumbUrl)
  assert.equal(item.thumbUrl,'https://ir-media.local/asset?path=fixture')
})
test('media shell leaves room for controls but native video ratio survives in focus', () => {
  const a={id:1,kind:'video',name:'海边.mp4',extension:'.mp4',width:1920,height:1080}
  const track=wallTrack(a,{}, {})
  assert.equal(track.title,'海边')
  assert.equal(track.artist,'MP4')
  assert.equal(wallAspect(a,{}),16/9)
  const p=buildWallFrame([a],{},{w:1440,h:900},{camX:0,camY:0,cameraZoom:1},DEFAULT_CONFIG)[0]
  assert.ok(p.width/p.height <= 1.1)
  assert.equal(p.z,0)
})
