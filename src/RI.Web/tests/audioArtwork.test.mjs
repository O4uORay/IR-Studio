import test from 'node:test'
import assert from 'node:assert/strict'
import * as audio from '../src/utils/audioLibraryAggregation.ts'
import { aggregateMusic } from '../src/utils/audioSmartAggregation.ts'

const track = {
  kind: 'audio', id: 1, name: '01.wav', artist: 'Artist',
  thumbUrl: 'https://ir-media.local/asset?path=track&thumb=420&v=1'
}
const sources = meta => aggregateMusic([track], {1:meta}, {}, []).pending[0].sources

test('a generated media URL is not proof that a track has a cover', () => {
  for (const meta of [undefined, {}, {hasArtwork:false}]) {
    assert.deepEqual(sources(meta), [])
    assert.equal(audio.audioCoverUrl(track.thumbUrl, meta), undefined)
  }
  assert.deepEqual(sources({hasArtwork:false, folderCover:'folder'}), ['folder'])
  assert.equal(audio.audioCoverUrl(track.thumbUrl, {hasArtwork:false, folderCover:'folder'}), 'folder')
  assert.equal(audio.audioCoverUrl(track.thumbUrl, undefined, 'chosen'), 'chosen')
  assert.equal(audio.audioCoverUrl('data:image/png;base64,AA'), 'data:image/png;base64,AA')
})

test('artwork priority and fallback agree between collection, queue and now playing', () => {
  const meta = {hasArtwork:true, coverUrl:'custom', folderCover:'folder'}
  assert.deepEqual(sources(meta), ['custom', track.thumbUrl, 'folder'])
  assert.equal(audio.audioCoverUrl(track.thumbUrl, meta), 'custom')
  assert.equal(audio.audioCoverUrl(track.thumbUrl, meta, 'chosen'), 'chosen')
  assert.equal(audio.audioCoverUrl(track.thumbUrl, {...meta, coverUrl:null}), track.thumbUrl)
  assert.equal(audio.audioCoverUrl(undefined, {...meta, coverUrl:null}), 'folder')
  const other = {...track, id:2, name:'02.mp3'}
  const g = aggregateMusic([track, other], {1:{hasArtwork:false}, 2:{coverUrl:'available'}}, {}, [])
  assert.deepEqual(g.pending[0].sources, ['available'])
})

test('the same audio ID can gain, replace and reset art without losing its playback address', () => {
  let map = {}
  const original = track.thumbUrl
  for (const [patch, expected] of [
    [{hasArtwork:false}, undefined],
    [{hasArtwork:false, folderCover:'added'}, 'added'],
    [{hasArtwork:true, folderCover:'added'}, original],
    [{hasArtwork:true, coverUrl:'new'}, 'new'],
    [{hasArtwork:false, coverUrl:null}, undefined]
  ]) {
    map = audio.mergeTrackMetadata(map, {1:patch}, {})
    assert.equal(audio.audioCoverUrl(track.thumbUrl, map[1]), expected)
    assert.equal(track.thumbUrl, original)
  }
})

test('a new scan sees changed artwork after a local edit, preserving user-entered fields', () => {
  const overrides = {1:{title:'edited', hasArtwork:false, folderCover:'old'}}
  const map = audio.mergeTrackMetadata({}, {1:{hasArtwork:true, folderCover:null}}, overrides)
  assert.equal(map[1].title, 'edited')
  assert.equal(map[1].folderCover, null)
  assert.equal(audio.audioCoverUrl(track.thumbUrl, map[1]), track.thumbUrl)
})

test('gallery, inspector and playback share work, retry misses and ignore stale replies', async () => {
  const pending = new Map()
  let finishOld, ready = {}
  const commit = batch => Object.assign(ready, batch)
  const calls = []
  const load = async ids => {
    calls.push(ids)
    return Object.fromEntries(ids.map(id => [id,{folderCover:'new'}]))
  }
  const old = audio.requestAudioMetadata([1,1], pending, 1, async () =>
    new Promise(resolve => {finishOld = resolve}), commit)
  await audio.requestAudioMetadata([1], pending, 1, load, commit)
  assert.equal(calls.length, 0)
  await audio.requestAudioMetadata(Array.from({length:321}, (_,i) => i+1), pending, 2, load, commit)
  assert.deepEqual(calls.map(c => c.length), [160,160,1])
  finishOld({1:{folderCover:'old'}})
  await old
  assert.equal(ready[1].folderCover, 'new')
  await audio.requestAudioMetadata([1234], pending, 2, async () => {throw Error('offline')}, commit)
  assert.equal(pending.has(1234), false)
  await audio.requestAudioMetadata([1234], pending, 2, load, commit)
  assert.equal(ready[1234].folderCover, 'new')
})
