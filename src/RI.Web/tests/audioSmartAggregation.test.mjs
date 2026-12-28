import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateMusic, leadArtist } from '../src/utils/audioSmartAggregation.ts'
import { sanitizeAudioMetadataPatch, applyAudioMetadataUpdate } from '../src/utils/audioMetadataEdit.ts'

test('lead artist, override, missing dimensions, singles and curated releases', () => {
  for (const sep of ['/', '、', ',', '&', ' feat. ', ' ft. ']) assert.equal(leadArtist('ヰ世界情緒'+sep+'笹川真生'),'ヰ世界情緒')
  const assets = ['【A】Rain.mp3','A - Sun.mp3','A - Moon.mp3','C.mp3','D.mp3'].map((name,id)=>({id,name}))
  const g = aggregateMusic(assets,{0:{album:'A'},1:{album:'A'},2:{album:'B'},3:{artist:'A'}},{},
    [{musicGroup:'album',id:'x',name:'Manual',assetIds:[4]}])
  assert.deepEqual(g.albums.map(a=>a.tracks.length),[2,1])
  assert.equal(g.singles[0].name,'B')
  assert.equal(g.artists[0].tracks.length,4)
  assert.equal(g.pending.length,2)
  assert.deepEqual(g.artists[0].tracks.slice(0,2).map(t=>t.title),['Rain','Sun'])
})
test('cover reference persists, restores, and precedes embedded, adjacent, inherited, then paper',()=>{
  const patch = sanitizeAudioMetadataPatch({coverPath:'C:/image.png'})
  const m = applyAudioMetadataUpdate({},1,patch)
  assert.equal(m[1].coverPath,patch.coverPath)
  assert.equal(applyAudioMetadataUpdate(m,1,{coverPath:null})[1].coverPath,null)
  const assets = [1,2,3].map(id=>({id,name:'song',artist:id===3?'B':'A',thumbUrl:id===1?'embedded':null}))
  const g = aggregateMusic(assets,{1:{coverUrl:'custom',folderCover:'folder'}},{},[])
  const tagged = aggregateMusic(assets,{1:{hasArtwork:true}}, {}, [])
  assert.deepEqual(tagged.pending[1].sources,['embedded'])
  assert.deepEqual(g.pending.map(t=>t.sources),[['custom','embedded','folder'],['custom'],[]])
})
