import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { translations } from '../src/utils/irTranslations.ts'
import { tr, acceptHostLanguage } from '../src/utils/uiLanguage.ts'
import { editorActions } from '../src/utils/editorBindings.ts'
import { fresh, serialize } from '../src/components/canvas/cut/project.ts'

const root = fileURLToPath(new URL('../src/', import.meta.url))
const require = createRequire(import.meta.url)
const vite = createRequire(require.resolve('vite'))
const { parseSync } = await import(pathToFileURL(vite.resolve('rolldown/utils')))
const han = /\p{Script=Han}/u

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
