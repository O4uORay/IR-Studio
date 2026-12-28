import test from 'node:test'
import assert from 'node:assert/strict'
import { canSeekLyric, parseBilingualLyrics, stripTranslationFromLyrics, mergeTranslationIntoLyrics } from '../src/utils/lyricsParser.ts'

test('enhanced LRC uses explicit word clocks and preserves bilingual alignment', () => {
  const raw = '[offset:+100]\n[00:01.00]<00:01.00>风<00:01.50>吹<00:02.00>\n[00:01.01]Wind'
  const { lines } = parseBilingualLyrics(raw)
  assert.equal(lines[0].text,'风吹')
  assert.equal(lines[0].translation,'Wind')
  assert.deepEqual(lines[0].words,[{at:1.1,end:1},{at:1.6,end:2}])
  for (const edited of [stripTranslationFromLyrics(raw),mergeTranslationIntoLyrics(raw,'Breeze').lrc])
    assert.deepEqual(parseBilingualLyrics(edited).lines[0].words,lines[0].words)
})
test('ordinary LRC and untimed text never synthesize word timestamps', () => {
  for (const raw of ['[00:04.20]one\n[00:04.20]二','pure text','[00:01]<00:03>乱<00:02>序'])
    assert.equal(parseBilingualLyrics(raw).lines[0].words,undefined)
})

test('music · colon centiseconds and bilingual words retain milliseconds and a single offset',()=>{
  const raw='[offset:250]\n[00:09:33]<00:09:33>a<00:09:67>b\n[00:09.33]A\n[02:41:36]end'
  const {lines}=parseBilingualLyrics(raw)
  assert.deepEqual(lines.map(l=>l.timeSec),[9.58,161.61])
  assert.equal(lines[0].translation,'A')
  assert.deepEqual(lines[0].words,[{at:9.58,end:1},{at:9.92,end:2}])
  assert.deepEqual(parseBilingualLyrics('[01:02:03.456]clock\n[00:02:987]milli').lines.map(l=>l.timeSec),[2.987,3723.456])
})
test('music · invalid or stale lyric clicks never request the end of a track',()=>{
  for(const t of [-1,173.834,573,9696,Infinity,NaN])assert.equal(canSeekLyric(t,173.834),false)
  for(const duration of [-1,0,NaN,Infinity])assert.equal(canSeekLyric(1,duration),false)
  for(const at of [0,9.33,11,12.25,91.2,161.36])assert.equal(canSeekLyric(at,173.834),true)
})
