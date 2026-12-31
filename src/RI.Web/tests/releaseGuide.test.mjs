import { test } from 'node:test'
import traditionalGuide from '../src/utils/i18n/guide/zh-Hant.ts'
import japaneseGuide from '../src/utils/i18n/guide/ja.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { manualParts, previousCloseChapters } from '../src/utils/irOfficialManualContent.ts'
import { official, loadShelf, restore, guideSubtitle } from '../src/utils/notebookBookshelfModel.ts'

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

test('Only untouched copies of the 1.0.0 guide receive the new close instructions in reading mode', async () => {
  const {transformWithOxc} = await import('vite')
  const file = new URL('../src/components/canvas/ManualLanguage.tsx',import.meta.url)
  const {code} = await transformWithOxc(readFileSync(file,'utf8'),file.pathname,{jsx:{runtime:'automatic'}})
  const esm = code.replace(/from "([^"]+)"/g,(_,name) => {
    const path = name.startsWith('.') ? new URL(name+'.ts',file).href : import.meta.resolve(name)
    return 'from "'+path+'"'
  })
  const {readCloseUpdate,projectManual} = await import('data:text/javascript,'+encodeURIComponent(esm))
  const current = official()
  const saved = structuredClone(current)
  for (const block of saved.blocks) {
    if (previousCloseChapters.has(block.id)) block.text = previousCloseChapters.get(block.id).zh
  }
  const contents = saved.blocks.map(b=>b.kind==='text'?[b.id,b.text,null]:[b.id,b.caption,b.source.diagram])
  assert.equal(createHash('sha256').update(JSON.stringify(contents)).digest('hex'),
    'd791048d1f130021f2ac1414640391a39110d1d6a58ffc58ff45e9200ae1dbeb')
  const original = JSON.stringify(saved)
  const read = readCloseUpdate(saved)
  assert.deepEqual(read,current.blocks)
  for(const language of ['zh','en','zh-Hant','ja']){
    const localized=projectManual(read,language)
    assert.equal(localized.length,88)
    assert.deepEqual(localized.map(x=>x.id),current.blocks.map(x=>x.id))
    const text=b=>b.kind==='text'?b.text:b.caption
    for(const [i,block] of localized.entries()){
      assert.ok(text(block).trim(),language+block.id)
      assert.equal(text(block).split('\\n').length,text(current.blocks[i]).split('\\n').length,block.id)
      assert.equal(text(block).match(/^#+/)?.[0],text(current.blocks[i]).match(/^#+/)?.[0])
    }
    const start=text(localized[1])
    if(language==='ja')assert.match(start,/フォルダー/)
    if(language==='zh-Hant')assert.match(start,/資料夾/)
    const changed=structuredClone(read)
    changed[0].text='用户自写的标题'
    changed[1].text='文件夹和路径 · Mock:/private.png'
    const snapshot=JSON.stringify(changed)
    assert.deepEqual(projectManual(changed,language).slice(0,2),changed.slice(0,2))
    assert.equal(JSON.stringify(changed),snapshot)
  }
  assert.equal(readCloseUpdate(current),current.blocks)
  const v121=structuredClone(current)
  const look=v121.blocks.find(b=>b.id==='ir-guide-look-body')
  look.text=previousCloseChapters.get(look.id).zh
  const snapshot121=JSON.stringify(v121)
  assert.deepEqual(readCloseUpdate(v121),current.blocks)
  assert.equal(JSON.stringify(v121),snapshot121)
  for(const lang of ['zh','en','zh-Hant','ja']) {
    const text=projectManual(readCloseUpdate(v121),lang).find(b=>b.id===look.id).text
    assert.ok(text.includes('IR Cut') && text.includes('IR Prism'),lang)
  }
  const v120=structuredClone(v121)
  look.text+=' Personal note'
  assert.equal(readCloseUpdate(v121),v121.blocks)
  const comfy=v120.blocks.find(b=>b.id==='ir-guide-comfy-body')
  comfy.text=previousCloseChapters.get(comfy.id).zh
  const snapshot120=JSON.stringify(v120)
  assert.deepEqual(readCloseUpdate(v120),current.blocks)
  assert.equal(JSON.stringify(v120),snapshot120)
  for (const locale of ['zh','en','zh-Hant','ja']) {
    const text=projectManual(readCloseUpdate(v120),locale).find(b=>b.id===comfy.id).text
    const guide=readFileSync(new URL('../../../docs/USER-GUIDE.'+(locale==='zh'?'zh-CN':locale)+'.md',import.meta.url),'utf8')
    for(const paragraph of text.split('\n').slice(0,3))assert.ok(guide.includes(paragraph))
    assert.ok(text.includes({'zh':'反查','zh-Hant':'反查',en:'Find',ja:'関連素材を検索'}[locale]))
    for (const word of ['PNG','LoRA','Seed','Steps','CFG']) assert.ok(text.toLowerCase().includes(word.toLowerCase()),locale+word)
  }
  comfy.text+=' My handwritten tip'
  assert.equal(readCloseUpdate(v120),v120.blocks)
  const chapter=(blocks,id)=>blocks.find(b=>b.id==='ir-guide-'+id+'-body').text
  assert.match(chapter(read,'audio'),/偏好设置 → 常规 → 关闭主窗口时/)
  assert.match(chapter(projectManual(read),'audio'),/Preferences → General → When closing IR/)
  assert.match(chapter(projectManual(read),'island'),/select it again to confirm/)
  assert.equal(JSON.stringify(saved),original)
  for (const edit of [
    b => {b.blocks[0].text='My edit'},
    b => {b.blocks[3].sheet='custom'},
    b => {b.blocks.find(x=>x.kind==='image').rotation=10},
    b => {b.artwork=[{}]},
    b => {b.toc=[{}]},
    b => {b.blocks.reverse()}
  ]) {
    const modified=structuredClone(saved)
    edit(modified)
    assert.equal(readCloseUpdate(modified),modified.blocks)
    assert.match(chapter(projectManual(modified.blocks),'audio'),/Music & tray/)
  }
  const custom=saved.blocks.find(b=>b.id==='ir-guide-audio-body')
  custom.text='My own instructions'
  assert.equal(chapter(projectManual(saved.blocks),'audio'),custom.text)
})

test('Both additional guides cover all 88 official block ids without falling back to another language', () => {
  const ids=manualParts.map(part=>part.id).sort()
  assert.equal(ids.length,88)
  for (const labels of [traditionalGuide,japaneseGuide]) {
    assert.deepEqual(Object.keys(labels).sort(),ids)
    for(const {id,zh} of manualParts){
      assert.ok(labels[id].trim(),id)
      assert.equal(labels[id].split('\\n').length,zh.split('\\n').length,id)
      assert.equal(labels[id].split('{}').length,zh.split('{}').length,id)
    }
  }
})

test('manual covers follow the app version without rewriting saved or personal subtitles',()=>{
  const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
  const book=official()
  const old={...book,subtitle:'使用指南  ·  V1.0'}
  for(const label of ['使用指南','User guide','使い方ガイド']){
    for(const item of [book,old]) assert.equal(guideSubtitle(item,label),label+' · V'+version)
  }
  assert.equal(old.subtitle,'使用指南  ·  V1.0')
  assert.equal(guideSubtitle({...old,subtitle:'My cover'},'User guide'),'My cover')
  assert.equal(guideSubtitle({...old,id:'my-book'},'User guide'),old.subtitle)
})
