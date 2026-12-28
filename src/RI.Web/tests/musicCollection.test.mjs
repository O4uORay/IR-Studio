import assert from 'node:assert/strict'
import test from 'node:test'
import {
  changeMusicMembership,
  createMusicGroup,
  addAssetsToMusicGroup,
  deleteCategoryAlbum,
  MUSIC_ROOT_ID,
  removeAssetsFromCategoryAlbum,
  renameCategoryAlbum,
  sanitizeCategoryAlbums,
  serializeCategoryAlbums,
} from '../src/utils/categoryAlbums.ts'
import { parseBilingualLyrics } from '../src/utils/lyricsParser.ts'

const track = { id: 10, kind: 'audio' }
const podcast = { id: 11, kind: 'audio' }
const image = { id: 12, kind: 'image' }
const ids = (albums, id) => albums.find(album => album.id === id)?.assetIds

test('music membership is audio-only, additive, and idempotent', () => {
  const added = changeMusicMembership([], [track, podcast, image, track], 'add', 1)
  assert.deepEqual(ids(added.albums, MUSIC_ROOT_ID), [10, 11])
  assert.equal(added.changedCount, 2)
  assert.equal(changeMusicMembership(added.albums, [track], 'add', 2).changedCount, 0)
})

test('album and artist groups can rename, delete, and detach independent references', () => {
  const music = changeMusicMembership([], [track, podcast], 'add', 1).albums
  const album = createMusicGroup(music, 'album', 'Night driving', 2)
  const artist = createMusicGroup(album.albums, 'artist', 'Maya', 3)
  const added = addAssetsToMusicGroup(artist.albums, album.created.id, [track.id, image.id, 999], 4)
  const grouped = addAssetsToMusicGroup(added.albums, artist.created.id, [track.id, podcast.id], 5)
  assert.deepEqual(ids(grouped.albums, album.created.id), [10])
  assert.deepEqual(ids(grouped.albums, artist.created.id), [10, 11])
  const renamed = renameCategoryAlbum(grouped.albums, artist.created.id, 'Maya Duo', 6)
  assert.equal(renamed.find(item => item.id === artist.created.id).name, 'Maya Duo')
  const detached = removeAssetsFromCategoryAlbum(renamed, album.created.id, [10], 7).albums
  assert.deepEqual(ids(detached, MUSIC_ROOT_ID), [10, 11])
  assert.deepEqual(ids(detached, artist.created.id), [10, 11])
  const removed = changeMusicMembership(detached, [track], 'remove', 8).albums
  assert.deepEqual(ids(removed, MUSIC_ROOT_ID), [11])
  assert.deepEqual(ids(removed, artist.created.id), [11])
  assert.deepEqual(ids(deleteCategoryAlbum(removed, artist.created.id), MUSIC_ROOT_ID), [11])
})

test('music classifications survive settings serialization and reject dangling group members', () => {
  const music = changeMusicMembership([], [track], 'add', 1).albums
  const group = createMusicGroup(music, 'artist', 'Maya', 2)
  const { albums } = addAssetsToMusicGroup(group.albums, group.created.id, [track.id], 3)
  const stored = JSON.parse(JSON.stringify(serializeCategoryAlbums(albums)))
  assert.deepEqual(sanitizeCategoryAlbums(stored), albums)
  stored.albums.find(album => album.id === group.created.id).assetIds.push(999)
  assert.deepEqual(ids(sanitizeCategoryAlbums(stored), group.created.id), [10])
})

test('matching timestamps in the cached bilingual LRC render as primary and translation', () => {
  const lyrics = parseBilingualLyrics('[00:01.00]Silver lights\n[00:01.00]银色灯光\n[00:03.00]Close your eyes\n[00:03.00]闭上双眼')
  assert.equal(lyrics.timed, true)
  assert.deepEqual(lyrics.lines, [
    { timeSec: 1, text: 'Silver lights', translation: '银色灯光' },
    { timeSec: 3, text: 'Close your eyes', translation: '闭上双眼' }
  ])
})
