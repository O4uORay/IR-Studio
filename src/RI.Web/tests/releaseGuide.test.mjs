import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { manualParts } from '../src/utils/irOfficialManualContent.ts'
import { official, loadShelf, restore } from '../src/utils/notebookBookshelfModel.ts'

test('Shipped book has stable targets, bilingual text and no personal image references',()=>{
  const a=official(), b=official()
  const headings=a.blocks.filter(x=>x.kind==='text'&&x.text.startsWith('#')).map(x=>x.id)
  const stable='start library viewer prism basic hsl cut effect export cutout notes draw audio snap phone ai look storage help'
  const added='integration safety edit canvas video-tools cut-keys cut-tools cut-keys-motion cut-audio cut-recovery drafts journal island updates'
  for(const key of (stable+' '+added).split(' ')) assert.ok(headings.includes('ir-guide-'+key+'-heading'),key)
  assert.deepEqual(a.blocks,b.blocks)
  assert.equal(new Set(a.blocks.map(x=>x.id)).size,a.blocks.length)
  for (const x of manualParts) {
    assert.ok(x.zh.trim() && x.en.trim() && !/[\u4e00-\u9fff]/u.test(x.en))
    assert.doesNotMatch(x.zh+' '+x.en,/\bRay\b|龙娘|Codex|MCP-\d+|[0-9]+\.local|本地预览版/i)
    assert.doesNotMatch(x.zh+x.en,/[A-Za-z]:[\\/]|@gmail|file:\/\/|data:image|https?:/i)
  }
  const original=loadShelf(null)
  original.books[0].blocks[0].text='my own text'
  assert.equal(restore(original).books[1].blocks[0].text,'my own text')
})
test('Published guides keep searchable Cut shortcuts, navigation and both languages in sync',()=>{
  for(const [lang,name] of [['zh','zh-CN'],['en','en']]){
    const guide = readFileSync(new URL('../../../docs/USER-GUIDE.'+name+'.md',import.meta.url),'utf8')
    const clean = s=>s.replaceAll('\x60','')
    const ids=new Set([...guide.matchAll(/<a id="([a-z-]+)"><\/a>/g)].map(m=>m[1]))
    for(const [,id] of guide.matchAll(/\]\(#([a-z-]+)\)/g))assert.ok(ids.has(id),id)
    for(const part of manualParts){
      if(part.id.endsWith('-heading'))assert.ok(ids.has(part.id.slice(9,-8)),part.id)
      if(part.id.endsWith('-body'))for(const paragraph of part[lang].split('\n'))assert.ok(clean(guide).includes(paragraph),part.id)
    }
    assert.doesNotMatch(guide,/\bRay\b|龙娘|Codex|MCP-\d+|@gmail|[a-z]:[\\/]/i)
    const keys=manualParts.find(x=>x.id==='ir-guide-cut-keys-body')[lang]
    for(const key of ['Ctrl+Shift+X','Ctrl+Shift+Z','Ctrl+Y','Shift+L','Ctrl+K','Ctrl+Alt+B','Alt+[','Ctrl+E'])assert.ok(keys.includes(key),key)
  }
})

test('Prism and Cut screenshots are pinned for both languages',()=>{
  const root = new URL('../../../', import.meta.url)
  const manifest=JSON.parse(readFileSync(new URL('eng/guide.json',root),'utf8'))
  assert.equal(Object.keys(manifest).length,12)
  for (const lang of ['zh','en'])for(const tool of ['cut','prism'])for (const index of [1,2,3]){
    const file=lang+'-'+tool+'-'+index+'.jpg'
    const jpg=readFileSync(new URL('src/RI.DesktopHost/Assets/Guide/'+file,root))
    assert.equal(jpg.readUInt16BE(),0xffd8)
    assert.equal(createHash('sha256').update(jpg).digest('hex').toUpperCase(),manifest[file])
  }
})
