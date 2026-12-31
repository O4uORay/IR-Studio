import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { translations } from '../src/utils/irTranslations.ts'
import { englishCatalogs, getEnglishCatalog } from '../src/utils/i18n/en/index.ts'
import { traditionalCatalogs } from '../src/utils/i18n/zh-Hant/index.ts'
import { japaneseCatalogs } from '../src/utils/i18n/ja/index.ts'
import { resolveUiLanguage, uiLanguages } from '../src/utils/i18n/languages.ts'
import { tr, acceptHostLanguage, inEnglish, notebookCategoryLabel } from '../src/utils/uiLanguage.ts'
import { editorActions } from '../src/utils/editorBindings.ts'
import { fresh, serialize } from '../src/components/canvas/cut/project.ts'

const root = fileURLToPath(new URL('../src/', import.meta.url))
const require = createRequire(import.meta.url)
const vite = createRequire(require.resolve('vite'))
const { parseSync } = await import(pathToFileURL(vite.resolve('rolldown/utils')))
const han = /\p{Script=Han}/u

test('Every English phrase has one owner and the legacy lookup shares the cache', () => {
  const owners = new Map()
  for (const [domain, load] of Object.entries(englishCatalogs)) {
    for (const [key, text] of Object.entries(load())) {
      assert.ok(!owners.has(key), key + ' already belongs to ' + owners.get(key) + ', also found in ' + domain)
      owners.set(key, domain)
      assert.equal(translations[key], text, key)
    }
  }
  assert.equal(owners.size, Object.keys(translations).length)
  assert.equal(getEnglishCatalog(), translations)
  assert.equal(uiLanguages.en.catalog(), translations)
  assert.equal(uiLanguages.zh.catalog(), undefined)
})

test('Only registered language ids and their HTML tags resolve, unknown preferences fall back to Chinese', () => {
  for (const [code, entry] of Object.entries(uiLanguages)) {
    assert.equal(resolveUiLanguage(code), code)
    assert.equal(resolveUiLanguage(entry.htmlTag), code)
  }
  for (const invalid of [null, undefined, {}, 'invalid', 'constructor', '__proto__']) {
    assert.equal(resolveUiLanguage(invalid), 'zh')
  }
})

test('Invalid live messages preserve language and user text stays opaque', () => {
  globalThis.document = {documentElement:{lang:'zh-CN'}}
  try {
    acceptHostLanguage('en')
    acceptHostLanguage('invalid')
    assert.equal(inEnglish(), true)
    assert.equal(document.documentElement.lang, 'en')
    assert.equal(tr('constructor'), 'constructor')
    assert.equal(tr('undefined-key {} {}', '抠图', 'test'), 'undefined-key 抠图 test')
    assert.equal(notebookCategoryLabel({id:'custom', name:'随手记'}), '随手记')
    assert.equal(notebookCategoryLabel({id:'cat-quick-notes', name:'抠图'}), '抠图')
    acceptHostLanguage('zh')
    assert.equal(document.documentElement.lang, 'zh-CN')
    assert.equal(tr('抠图'), '抠图')
  } finally { acceptHostLanguage('zh'); delete globalThis.document }
})

test('UI catalog has nonempty English equivalents with matching placeholders', () => {
  for (const [key, text] of Object.entries(translations)) {
    assert.ok(text.trim(), key)
    assert.equal(text.split('{}').length, key.split('{}').length, key)
    if (key !== '简体中文') assert.equal(han.test(text), false, key)
  }
})

test('Check production JSX and literal translation calls, including aliased imports', () => {
  const problems = []
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || /^dev[\\/]/.test(file)) continue
    const src = readFileSync(join(root,file),'utf8')
    if (!han.test(src)) continue
    const { program, errors } = parseSync(file, src)
    assert.equal(errors.length, 0, file)
    const names = new Set(program.body.filter(n=>n.type==='ImportDeclaration' && /\/uiLanguage(?:\.ts)?$/.test(n.source.value))
      .flatMap(n=>n.specifiers.filter(x=>x.imported?.name==='tr').map(x=>x.local.name)))
    function walk(n, parent) {
      if (Array.isArray(n)) { for(const v of n) walk(v,parent); return }
      if (!n?.type) return
      const flag = text => problems.push(file+':'+src.slice(0,n.start).split('\n').length+' '+text.slice(0,72))
      if (n.type==='JSXText' && han.test(n.value) &&
          !(n.value.trim()==='简体中文' && parent.openingElement?.name.name==='option')) flag(n.value.trim())
      if (n.type==='JSXAttribute' && n.value?.type==='Literal' &&
          ['title','placeholder','aria-label','alt','label'].includes(n.name.name) && han.test(n.value.value)) flag(n.value.value)
      if (n.type==='JSXAttribute' && ['aria-label','placeholder','title','alt'].includes(n.name.name)) {
        function checkLiteral(e) {
          if (e?.type==='Literal' && typeof e.value==='string' && han.test(e.value)) flag(e.value)
          if (e?.type==='BinaryExpression' && e.operator==='+') {checkLiteral(e.left);checkLiteral(e.right)}
        }
        checkLiteral(n.value?.expression)
      }
      if (n.type==='CallExpression' && names.has(n.callee.name)) {
        const key=n.arguments[0]?.value
        if (typeof key==='string' && han.test(key) && !Object.hasOwn(translations,key)) flag(key)
      }
      for(const v of Object.values(n)) if(v && typeof v==='object') walk(v,n)
    }
    walk(program)
  }
  assert.deepEqual(problems,[])
})

test('Editor labels switch without rewriting existing user projects or shortcut identities', () => {
  globalThis.document={documentElement:{lang:'zh-CN'}}
  const project=fresh()
  project.name='保存工程'
  project.sequences[0].tracks[0].name='轨道 1'
  const saved=serialize(project), actions=JSON.stringify(editorActions)
  try {
    acceptHostLanguage('en')
    for (const action of editorActions) {
      assert.ok(!han.test(tr(action.title)),action.title)
      assert.ok(!han.test(tr(action.group)),action.group)
    }
    assert.equal(tr('抠图'),'Cutout')
    assert.equal(tr('灵感随记'),'Inspiration notes')
    assert.equal(fresh().name,'Untitled project')
    assert.equal(serialize(project),saved)
    assert.equal(JSON.stringify(editorActions),actions)
    assert.equal(tr('「{}」有尚未保存的修改。','保存工程'),'“保存工程” has unsaved changes.')
    acceptHostLanguage('zh')
    assert.equal(tr('抠图'),'抠图')
    assert.equal(fresh().name,'未命名工程')
  } finally { acceptHostLanguage('zh'); delete globalThis.document }
})

test('Every registered locale covers every domain with unique keys and unchanged placeholder counts', () => {
  assert.deepEqual(Object.keys(uiLanguages), ['zh','en','zh-Hant','ja'])
  for (const [locale, groups] of Object.entries({'zh-Hant':traditionalCatalogs,ja:japaneseCatalogs})) {
    const seen=new Set()
    assert.deepEqual(Object.keys(groups).sort(),Object.keys(englishCatalogs).sort())
    for(const [domain,load] of Object.entries(groups)){
      const expected=englishCatalogs[domain]()
      const labels=load()
      assert.deepEqual(Object.keys(labels).sort(),Object.keys(expected).sort(),locale+' '+domain)
      for(const [key,value] of Object.entries(labels)){
        const where = locale+' / '+domain+' / '+key
        assert.ok(!seen.has(key),where)
        seen.add(key)
        assert.equal(typeof value,'string',where)
        assert.ok(value.trim(),where)
        assert.equal(value.split('{}').length,key.split('{}').length,where)
        assert.equal(uiLanguages[locale].catalog()[key],value,where)
      }
    }
    assert.equal(seen.size, Object.keys(translations).length)
  }
})

test('Changing the interface leaves filenames, album titles, tags, path literals and existing Cut state untouched', () => {
  const original=globalThis.document
  globalThis.document={documentElement:{lang:'zh-CN'}}
  const project=fresh()
  project.name='保存工程'
  project.sequences[0].tracks[0].name='名称'
  const before=serialize(project)
  const custom={id:'user-album',name:'随手记'}
  const path='Mock:/相册/保存工程/测试{}.png'
  try {
    for (const [code,entry] of Object.entries(uiLanguages)) {
      acceptHostLanguage(code)
      assert.equal(document.documentElement.lang,entry.htmlTag)
      assert.equal(serialize(project),before)
      assert.equal(notebookCategoryLabel(custom),custom.name)
      assert.equal(tr(path),path)
      assert.ok(tr('「{}」有尚未保存的修改。',path).includes(path))
      for(const name of ['保存工程','我的分类','常规','删除','图片.png']){
        assert.ok(tr('「{}」有尚未保存的修改。',name).includes(name))
      }
    }
    assert.equal(resolveUiLanguage('zh-TW'),'zh-Hant')
    assert.equal(resolveUiLanguage('ja-JP'),'ja')
  } finally { acceptHostLanguage('zh');globalThis.document=original }
})

test('Offline domains are complete on disk and new windows adopt their actual document language', async () => {
  const names = Object.keys(englishCatalogs).sort()
  for (const dir of ['en','zh-Hant','ja']) {
    const files = readdirSync(join(root,'utils','i18n',dir)).filter(name => name.endsWith('.ts') && name !== 'index.ts')
    assert.deepEqual(files.map(name=>name.slice(0,-3)).sort(),names,dir)
  }
  const expected={'zh-CN':'zh', 'en':'en','ja':'ja','zh-Hant':'zh-Hant'}
  const original=globalThis.document
  try {
    for(const [tag,code] of Object.entries(expected)){
      globalThis.document={documentElement:{lang:tag}}
      const text = await import('../src/utils/uiLanguage.ts?startup=' + tag)
      assert.equal(text.currentUiLanguage(),code)
      assert.equal(text.tr('关闭主窗口时'),uiLanguages[code].catalog()?.['关闭主窗口时'] ?? '关闭主窗口时')
      assert.equal(text.uiDateLocale(),({'zh':'zh-CN',en:'en-US','zh-Hant':'zh-TW',ja:'ja-JP'})[code])
    }
  } finally {globalThis.document=original}
})
