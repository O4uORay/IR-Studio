import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveInspectorHdPreview} from '../src/utils/inspectorInstant.ts'
test('inspector keeps one high definition identity from card projection to detailed response',()=>{
 const thumbUrl='https://ir-media.local/asset?path=a&v=1234&thumb=640&tv=1&cached=1'
 const first=resolveInspectorHdPreview({thumbUrl,previewUrl:thumbUrl})
 const complete=resolveInspectorHdPreview({thumbUrl,previewUrl:'https://ir-media.local/asset?path=a'})
 assert.equal(first,complete)
 assert.equal(new URL(first).searchParams.get('v'),'1234')
 assert.notEqual(first,resolveInspectorHdPreview({thumbUrl:thumbUrl.replace('1234','1235'),previewUrl:'https://ir-media.local/asset?path=a'}))
})
test('inspector never borrows another asset revision or overrides an explicit version',()=>{
 const thumbUrl='https://ir-media.local/asset?path=a&v=42&thumb=640'
 const target=previewUrl=>new URL(resolveInspectorHdPreview({thumbUrl,previewUrl})).searchParams.get('v')
 assert.equal(target('https://ir-media.local/asset?path=b'),null)
 assert.equal(target('https://ir-media.local/asset?path=a&v=99'),'99')
})
