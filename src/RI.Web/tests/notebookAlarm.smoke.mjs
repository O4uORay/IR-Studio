import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const [playwrightModule, edgePath, scratchArg] = process.argv.slice(2)
const scratch = resolve(scratchArg)
const scratchRoot = resolve('../../.tmp-test')
if (!scratch.toLowerCase().startsWith((scratchRoot + '\\').toLowerCase())) {
  throw new Error('Use a fresh project .tmp-test subdirectory')
}
await mkdir(scratch, { recursive: true })

const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DwHwwABQAB/3K3bAAAAABJRU5ErkJggg==',
  'base64'
)

const { chromium } = await import(pathToFileURL(playwrightModule).href)
let server, browser, page

try {
  server = await createServer({
    configFile: false,
    cacheDir: join(scratch, 'vite-cache'),
    logLevel: 'error',
    oxc: { jsx: { runtime: 'automatic' } },
    server: { host: '127.0.0.1', port: 0, open: false }
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const profile = join(scratch, 'edge-profile')
  browser = await chromium.launchPersistentContext(profile, {
    timeout: 20000,
    executablePath: edgePath,
    headless: true,
    chromiumSandbox: true,
    viewport: { width: 1440, height: 880 },
    env: { ...process.env, TEMP: scratch, TMP: scratch }
  })
  page = await browser.newPage()
  // Exercise the exact embedded production bundle when supplied by the release checks.
  const bundle = process.env.IR_SMOKE_WEB_HTML
  if (bundle) await page.route(url + '**', route => route.request().isNavigationRequest()
    ? route.fulfill({ path: bundle, contentType: 'text/html; charset=utf-8' })
    : route.continue())
  page.setDefaultTimeout(10000)

  await page.addInitScript(() => {
    const start=AudioBufferSourceNode.prototype.start
    window.__paperBuffers=[]
    AudioBufferSourceNode.prototype.start=function(...args){
      if(this.buffer)window.__paperBuffers.push({duration:this.buffer.duration,peak:this.buffer.getChannelData(0).reduce((a,b)=>Math.max(a,Math.abs(b)),0)})
      return start.apply(this,args)
    }
    // Match WebView2 NavigateToString even when the test server runs on localhost.
    Object.defineProperty(window.crypto, 'randomUUID', {value: undefined})
    // Ensure window.confirm is NEVER invoked by notebook deletion
    window.__WINDOW_CONFIRM_CALLED__ = 0
    window.confirm = () => {
      window.__WINDOW_CONFIRM_CALLED__ += 1
      return true
    }

    const assets = [
      {
        id: 501,
        path: 'X:\\Photos\\Japan\\Kyoto\\kyoto-dusk.png',
        name: 'kyoto-dusk.png',
        kind: 'image',
        extension: '.png',
        width: 800,
        height: 600,
        sizeBytes: 120000,
        folderId: 1,
        tags: ['kyoto'],
        timeCalibrated: true,
        hasAi: false,
        favorite: true,
        hidden: false,
        modifiedAt: 1700000002000,
        thumbUrl: 'https://ir-media.local/asset?path=kyoto&thumb=420'
      },
      {
        id: 502,
        path: 'X:\\Photos\\Japan\\kamogawa-bridge.png',
        name: 'kamogawa-bridge.png',
        kind: 'image',
        extension: '.png',
        width: 800,
        height: 600,
        sizeBytes: 135000,
        folderId: 1,
        tags: ['bridge'],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000001000,
        thumbUrl: 'https://ir-media.local/asset?path=bridge&thumb=420'
      },
      {
        id: 503,
        path: 'X:\\Photos\\Studio\\studio-light.png',
        name: 'studio-light.png',
        kind: 'image',
        extension: '.png',
        width: 800,
        height: 600,
        sizeBytes: 145000,
        folderId: 1,
        tags: ['studio'],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000000500,
        thumbUrl: 'https://ir-media.local/asset?path=studio&thumb=420'
      }
    ]
    const handlers = []
    window.__PUSH_HOST_EVENT__ = payload => {
      for (const fn of handlers) fn({ data: payload })
    }
    window.__SYNCED_ALARMS__ = []
    window.chrome = {
      webview: {
        addEventListener(_, fn) { handlers.push(fn) },
        postMessage({ id, method, args: payload }) {
          let result = null
          if (method === 'getSnapshot' || method === 'refreshSnapshot') {
            result = {
              assets,
              folders: [{ id: 1, rootPath: 'X:\\Photos', name: 'Photos', count: 3, linkedFolderId: 1 }],
              subfolders: [
                { id: '1:X:\\Photos\\Japan', workspaceNodeId: 1, path: 'X:\\Photos\\Japan', name: 'Japan', parentPath: null, totalCount: 2 },
                { id: '1:X:\\Photos\\Japan\\Kyoto', workspaceNodeId: 1, path: 'X:\\Photos\\Japan\\Kyoto', name: 'Kyoto', parentPath: 'X:\\Photos\\Japan', totalCount: 1 },
                { id: '1:X:\\Photos\\Studio', workspaceNodeId: 1, path: 'X:\\Photos\\Studio', name: 'Studio', parentPath: null, totalCount: 1 }
              ],
              promptGroups: [],
              prompts: [],
              models: [],
              workflows: [],
              comfyAssetPaths: [],
              recentAssetPaths: ['X:\\Photos\\Japan\\Kyoto\\kyoto-dusk.png'],
              recentViews: [{ path: 'X:\\Photos\\Japan\\Kyoto\\kyoto-dusk.png', lastViewedAt: 1700000005000 }],
              counts: { all: 3, image: 3, video: 0, audio: 0, favorite: 1, trash: 0, untagged: 0 },
              theme: 'dark',
              uiPreferences: { thumbnailSize: 190 }
            }
          } else if (method === 'saveBookImage') {
            if (!payload.base64 || !payload.name.endsWith('.png')) throw Error('bad upload')
            result='0123456789abcdef0123456789abcdef.png'
          } else if (method === 'getUiSettings') {
            result = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
          } else if (method === 'saveUiSettings') {
            const cur = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
            const merged = { ...cur, ...payload }
            localStorage.setItem('test-host-ui', JSON.stringify(merged))
            result = true
          } else if (method === 'syncGlobalHotkeys') {
            result = Object.fromEntries(Object.entries(payload?.bindings ?? {}).map(([action, chord]) =>
              [action, chord === 'Ctrl+Alt+KeyP' ? { status: 'occupied', errorCode: 1409 }
                : { status: chord ? 'registered' : 'unbound' }]))
          } else if (method === 'syncNotebookAlarms') {
            window.__SYNCED_ALARMS__.push(payload?.alarms ?? [])
            result = { count: (payload?.alarms ?? []).length }
          } else if (method === 'resolveAlarmSound') {
            result = { valid: false }
          } else if (method === 'pickNotebookRefImages') {
            result = [
              {
                path: 'D:\\Desktop\\sketch-local.png',
                name: 'sketch-local.png',
                url: 'https://ir-media.local/asset?path=desktop-sketch&nbref=1',
                thumbUrl: 'https://ir-media.local/asset?path=desktop-sketch&thumb=420&nbref=1'
              }
            ]
          } else if (method === 'resolveNotebookRefImage') {
            result = {
              valid: true,
              path: payload?.path,
              name: 'sketch-local.png',
              url: 'https://ir-media.local/asset?path=desktop-sketch&nbref=1',
              thumbUrl: 'https://ir-media.local/asset?path=desktop-sketch&thumb=420&nbref=1'
            }
          }
          queueMicrotask(() => {
            for (const fn of handlers) fn({ data: { id, ok: true, result } })
          })
        }
      }
    }
  })

  await page.route('https://ir-media.local/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: samplePng
    })
  })

  await page.goto(url, { waitUntil: 'networkidle' })

  // Settings edit the same registry used by the workspace and Windows.
  await page.keyboard.press('Control+Comma')
  await page.getByRole('button', { name: '快捷键', exact: true }).click()
  const shortcut = action => page.locator('[data-hotkey-action="' + action + '"]')
  const recorder = action => shortcut(action).locator('.cs-hotkey-recorder')
  await recorder('settings').click()
  await page.keyboard.press('Control+k')
  await page.locator('.cs-hotkey-feedback').getByText(/该组合已分配给/).waitFor()
  await page.keyboard.press('q')
  await recorder('settings').getByText('Q', { exact: true }).waitFor()
  await recorder('global.playPause').click()
  await page.keyboard.press('Control+Alt+p')
  await shortcut('global.playPause').getByText('组合键已被系统或其他应用占用').waitFor()
  await shortcut('global.playPause').getByRole('button', { name: /解绑/ }).click()
  await recorder('global.playPause').getByText('未绑定').waitFor()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('test-host-ui') ?? '{}').hotkeysV1?.bindings?.settings === 'KeyQ')
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '偏好设置', exact: true }).first().waitFor()
  await page.keyboard.press('q')
  await page.getByRole('button', { name: '快捷键', exact: true }).click()
  await recorder('settings').getByText('Q', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '快捷键', exact: true }).waitFor({ state: 'hidden' })
  console.log('HOTKEY_RECORD_CONFLICT_AND_RELOAD=PASS')

  // 1) Create category "灵感手账" -> lands on outer loose-leaf card wall
  await page.locator('[data-notebook-sidebar-group="true"]').waitFor({ state: 'visible' })
  await page.locator('button[aria-label="新建笔记分类"]').click()
  const catModal = page.locator('.cs-nb-modal-card')
  await catModal.waitFor({ state: 'visible' })
  await catModal.locator('input').fill('灵感手账')
  await catModal.getByRole('button', { name: '创建分类' }).click()
  await catModal.waitFor({ state: 'hidden' })

  const newCatRow = page.locator('button[data-notebook-category-id]', { hasText: '灵感手账' }).first()
  await newCatRow.waitFor({ state: 'visible' })
  const newCatId = await newCatRow.getAttribute('data-notebook-category-id')
  assert.ok(newCatId, 'Created category has valid id')
  await page.locator('[data-notebook-card-wall="true"]').waitFor({ state: 'visible' })

  // 2) Right-click blank card wall -> "+ 新建笔记" -> create 3 notes and verify append-to-end manual ordering (01 -> 02 -> 03)
  await page.locator('[data-notebook-wall-canvas="true"]').click({ button: 'right', position: { x: 40, y: 40 } })
  const wallMenu = page.locator('[data-notebook-context-menu="wall"]')
  await wallMenu.waitFor({ state: 'visible' })
  await wallMenu.locator('[data-nb-ctx-action="create-note"]').click()
  await page.locator('[data-notebook-detail-sheet="true"]').waitFor({ state: 'visible' })
  await page.locator('input[aria-label="笔记标题"]').fill('京都采风计划')
  await page.locator('button[aria-label="返回列表"]').click()

  await page.locator('button[aria-label="新建笔记"]').click()
  await page.locator('input[aria-label="笔记标题"]').fill('第二篇构思')
  await page.locator('button[aria-label="返回列表"]').click()

  await page.locator('button[aria-label="新建笔记"]').click()
  await page.locator('input[aria-label="笔记标题"]').fill('第三篇待删')
  await page.locator('button[aria-label="返回列表"]').click()

  await page.locator('[data-notebook-card-wall="true"]').waitFor({ state: 'visible' })
  assert.equal(await page.locator('select[aria-label="笔记排序方式"]').inputValue(), 'manual', 'Default sort is manual')

  const getWallTitles = () => page.locator('.cs-nb-leaf-card .cs-nb-leaf-title').allTextContents()
  assert.deepEqual(await getWallTitles(), ['京都采风计划', '第二篇构思', '第三篇待删'], 'New notes append to end, keeping #1 at top')

  // 3) Verify 3D card tilt on hover
  const firstCard = page.locator('.cs-nb-leaf-card').first()
  const firstBox = await firstCard.boundingBox()
  assert.ok(firstBox)
  await page.mouse.move(firstBox.x + firstBox.width * 0.85, firstBox.y + firstBox.height * 0.25)
  await page.waitForTimeout(80)
  const hasTilt = await page.evaluate(() => {
    const surface = document.querySelector('.cs-nb-leaf-card .cs-nb-leaf-surface')
    return Boolean(surface && surface.style.getPropertyValue('--card-tilt').includes('perspective('))
  })
  assert.equal(hasTilt, true, 'Loose-leaf cards apply gallery-matched 3D tilt on hover')

  async function assertEmptyDragSlot() {
    const slot = page.locator('.cs-nb-leaf-card[data-dragging="true"] .cs-nb-leaf-surface')
    await slot.waitFor({ state: 'visible' })
    const state = await slot.evaluate(surface => ({
      borderStyle: getComputedStyle(surface).borderTopStyle,
      textVisibility: ['.cs-nb-leaf-title', '.cs-nb-leaf-summary', '.cs-nb-leaf-foot']
        .map(selector => getComputedStyle(surface.querySelector(selector)).visibility)
    }))
    assert.equal(state.borderStyle, 'dashed', 'Original drag slot keeps the dashed placeholder')
    assert.deepEqual(state.textVisibility, ['hidden', 'hidden', 'hidden'],
      'Original drag slot hides title, summary and time while moving')
    await page.locator('.cs-nb-drag-ghost .cs-nb-leaf-title').waitFor({ state: 'visible' })
  }

  // 4) Real mouse drag card #1 ("京都采风计划") after card #2 ("第二篇构思") -> persists across full reload!
  const card1Box = await page.locator('.cs-nb-leaf-card').nth(0).boundingBox()
  const card2Box = await page.locator('.cs-nb-leaf-card').nth(1).boundingBox()
  assert.ok(card1Box && card2Box)
  await page.mouse.move(card1Box.x + card1Box.width / 2, card1Box.y + card1Box.height / 2)
  await page.mouse.down()
  await page.mouse.move(card1Box.x + card1Box.width / 2 + 24, card1Box.y + card1Box.height / 2, { steps: 4 })
  await assertEmptyDragSlot()
  await page.mouse.move(card2Box.x + card2Box.width / 2, card2Box.y + card2Box.height / 2, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  assert.deepEqual(await getWallTitles(), ['第二篇构思', '京都采风计划', '第三篇待删'], 'Dragging card 1 after card 2 reorders wall immediately')

  // Reload page and confirm drag order survives restart
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator(`button[data-notebook-category-id="${newCatId}"]`).click()
  await page.locator('[data-notebook-card-wall="true"]').waitFor({ state: 'visible' })
  assert.deepEqual(await getWallTitles(), ['第二篇构思', '京都采风计划', '第三篇待删'], 'Dragged manual order persists across reload')

  // Also verify drag works under "全部笔记" tab (move card 1 back after card 2)
  await page.getByRole('tab', { name: /全部笔记/ }).click()
  const allCard1 = await page.locator('.cs-nb-leaf-card').nth(0).boundingBox()
  const allCard2 = await page.locator('.cs-nb-leaf-card').nth(1).boundingBox()
  assert.ok(allCard1 && allCard2)
  await page.mouse.move(allCard1.x + allCard1.width / 2, allCard1.y + allCard1.height / 2)
  await page.mouse.down()
  await page.mouse.move(allCard1.x + allCard1.width / 2 + 24, allCard1.y + allCard1.height / 2, { steps: 4 })
  await assertEmptyDragSlot()
  await page.mouse.move(allCard2.x + allCard2.width / 2, allCard2.y + allCard2.height / 2, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  assert.deepEqual(await getWallTitles(), ['京都采风计划', '第二篇构思', '第三篇待删'], 'Dragging card works in 全部笔记 view too')
  await page.locator(`button[data-notebook-category-id="${newCatId}"]`).click()

  // 5) Right-click "第三篇待删" -> "删除笔记" -> frosted Portal confirm modal -> cancel first, then delete -> persists across reload!
  const cardToDelete = page.locator('.cs-nb-leaf-card', { hasText: '第三篇待删' }).first()
  await cardToDelete.click({ button: 'right' })
  const noteMenu = page.locator('[data-notebook-context-menu="note"]')
  await noteMenu.waitFor({ state: 'visible' })
  await noteMenu.locator('[data-nb-ctx-action="delete-note"]').click()

  const delModal = page.locator('[data-notebook-delete-modal="true"]')
  await delModal.waitFor({ state: 'visible' })
  await delModal.locator('[data-notebook-delete-cancel="true"]').click()
  await delModal.waitFor({ state: 'hidden' })
  assert.equal((await getWallTitles()).length, 3, 'Cancelling delete modal keeps note')

  await cardToDelete.click({ button: 'right' })
  await page.locator('[data-notebook-context-menu="note"] [data-nb-ctx-action="delete-note"]').click()
  await delModal.waitFor({ state: 'visible' })
  await delModal.locator('[data-notebook-delete-confirm="true"]').click()
  await delModal.waitFor({ state: 'hidden' })
  assert.deepEqual(await getWallTitles(), ['京都采风计划', '第二篇构思'], 'Confirmed delete removes note immediately')

  const confirmCalls = await page.evaluate(() => window.__WINDOW_CONFIRM_CALLED__)
  assert.equal(confirmCalls, 0, 'Never relies on window.confirm()')

  // Reload to verify deletion persisted and never resurrects
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator(`button[data-notebook-category-id="${newCatId}"]`).click()
  await page.locator('[data-notebook-card-wall="true"]').waitFor({ state: 'visible' })
  assert.deepEqual(await getWallTitles(), ['京都采风计划', '第二篇构思'], 'Deleted note stays gone after reload')

  // 6) Open "京都采风计划" detail sheet -> verify left rail collapsed by default, refined right aside (280-350px) & draggable resizer!
  const targetCard = page.locator('.cs-nb-leaf-card', { hasText: '京都采风计划' }).first()
  const alertedNoteId = await targetCard.getAttribute('data-notebook-note-id')
  assert.ok(alertedNoteId)
  await targetCard.click()
  await page.locator('[data-notebook-detail-sheet="true"]').waitFor({ state: 'visible' })

  assert.equal(await page.locator('.cs-nb-index-rail').count(), 0, 'Left index rail is collapsed by default')
  const aside = page.locator('[data-notebook-aside="true"]')
  const initialAsideBox = await aside.boundingBox()
  assert.ok(
    initialAsideBox && initialAsideBox.width >= 280 && initialAsideBox.width <= 350,
    `Right aside default width must be refined (280-350px), got ${initialAsideBox?.width}`
  )

  const resizer = page.locator('[data-notebook-aside-resizer="true"]')
  const resizerBox = await resizer.boundingBox()
  assert.ok(resizerBox)
  await page.mouse.move(resizerBox.x + resizerBox.width / 2, resizerBox.y + 120)
  await page.mouse.down()
  await page.mouse.move(resizerBox.x - 40, resizerBox.y + 120, { steps: 6 })
  await page.mouse.up()
  const resizedAsideBox = await aside.boundingBox()
  assert.ok(resizedAsideBox && resizedAsideBox.width >= initialAsideBox.width + 20, 'Dragging aside resizer widens right pane')

  // 7) One-click format + undo + extract todos + auto-format
  const rawMd = [
    '# IR Studio 未来功能规划',
    '> **定位**：鸭川采风与素材整理',
    '---',
    '1. **视频播放器 UI 全面重塑**',
    '2. **3D 黑胶音乐台 UI 重塑**',
    '- [ ] 准备备用电池与 `SD` 卡',
    '- 顺路拍摄夜景剪影'
  ].join('\n')
  const contentArea = page.locator('textarea[aria-label="笔记正文"]')
  await contentArea.focus()
  await page.keyboard.press('q')
  assert.equal(await contentArea.inputValue(), 'q', 'A configured single-key shortcut must type inside notebook text')
  assert.equal(await page.getByRole('button', { name: '快捷键', exact: true }).count(), 0, 'Typing must not open shortcut settings')
  await contentArea.fill(rawMd)
  await page.locator('button[aria-label="一键排版正文"]').click()
  assert.equal((await contentArea.inputValue()).includes('**'), false)
  await page.locator('button[aria-label="撤销一键排版"]').click()
  assert.equal(await contentArea.inputValue(), rawMd)
  await page.locator('button[aria-label="一键排版正文"]').click()

  await page.locator('button[aria-label="提取待办"]').click()
  const extractPop = page.locator('[data-notebook-extract-popover="true"]')
  await extractPop.waitFor({ state: 'visible' })
  await extractPop.getByRole('button', { name: /加入待办清单 \(3\)/ }).click()
  await extractPop.waitFor({ state: 'hidden' })

  await page.locator('button[aria-label="完成 视频播放器 UI 全面重塑"]').click()
  await page.locator('button[aria-label="设置待办闹钟 准备备用电池与 SD 卡"]').click()
  const alarmPopover = page.locator('.cs-nb-alarm-popover [data-notebook-alarm-editor="true"]')
  await alarmPopover.waitFor({ state: 'visible' })
  // Verify top-layer portal popover is directly under document.body and confirm/cancel buttons are never clipped
  const alarmPickerAudit = await page.evaluate(() => {
    const pop = document.querySelector('.cs-nb-alarm-popover')
    const confirmBtn = pop?.querySelector('[data-alarm-picker-confirm="true"]')
    const cancelBtn = pop?.querySelector('[data-alarm-picker-cancel="true"]')
    return {
      isBodyChild: pop?.parentElement === document.body,
      confirmNotClipped: Boolean(confirmBtn && confirmBtn.scrollWidth <= confirmBtn.clientWidth + 1 && confirmBtn.getBoundingClientRect().width >= 50),
      cancelNotClipped: Boolean(cancelBtn && cancelBtn.scrollWidth <= cancelBtn.clientWidth + 1 && cancelBtn.getBoundingClientRect().width >= 50)
    }
  })
  assert.equal(alarmPickerAudit.isBodyChild, true, 'Alarm time picker renders via PortalPopover on document.body (immune to narrow aside clipping)')
  assert.equal(alarmPickerAudit.confirmNotClipped, true, 'Confirm button is fully rendered without truncation')
  assert.equal(alarmPickerAudit.cancelNotClipped, true, 'Cancel button is fully rendered without truncation')
  await alarmPopover.locator('[data-alarm-preset="plus15m"]').click()
  await alarmPopover.locator('[data-alarm-picker-confirm="true"]').click()
  await alarmPopover.waitFor({ state: 'hidden' })
  await page.locator('button[aria-label="自动排版待办"]').click()
  const orderedTexts = await page.locator('.cs-nb-todo-row .cs-nb-todo-text').allTextContents()
  assert.deepEqual(orderedTexts, ['准备备用电池与 SD 卡', '3D 黑胶音乐台 UI 重塑', '视频播放器 UI 全面重塑'])

  // 8) Asset Picker Modal: recursive subfolders (Photos -> Japan -> Kyoto) + pick external image from computer + lightbox preview
  async function insertFromLibrary() {
    await page.locator('.nb-paper-tools').first().getByRole('button',{name:'插入图片'}).click()
    await page.getByText('从素材库插入图片',{exact:true}).first().click()
  }
  async function verifyLinkedImage(key) {
    await page.waitForFunction(key=>{
      const state=JSON.parse(localStorage.getItem('ir-studio-notebook-v1'))
      return state.notes.some(note=>note.pieces?.some(piece=>{
        const k=piece.source?.key
        if(!k?.startsWith('ref:'))return false
        const image=note.images[Number(k.slice(4))]
        return (image.assetId===key||image.name===key)&&document.querySelector('[data-piece="'+piece.id+'"] img')
      }))
    },key)
  }
  await insertFromLibrary()
  const pickerModal = page.locator('[data-notebook-asset-picker="true"]')
  await pickerModal.waitFor({ state: 'visible' })

  // Photos is expanded by default -> Japan is visible -> expand Japan -> click Kyoto (nested level-2 subfolder)
  const japanRow = pickerModal.locator('[data-picker-subfolder]').filter({ hasText: 'Japan' }).first()
  await japanRow.waitFor({ state: 'visible' })
  await japanRow.locator('[data-picker-toggle-sub]').click()
  const kyotoRow = pickerModal.locator('[data-picker-subfolder]').filter({ hasText: 'Kyoto' }).first()
  await kyotoRow.waitFor({ state: 'visible' })
  await kyotoRow.click()
  assert.equal(await pickerModal.locator('[data-picker-asset-id]').count(), 1, 'Level-2 subfolder filters exact 1 image')
  await pickerModal.locator('[data-picker-asset-id="501"]').click()
  await pickerModal.getByRole('button', { name: '插入图片 (1)' }).click()
  await pickerModal.waitFor({ state: 'hidden' })
  await verifyLinkedImage(501)

  // The shared picker puts linked local images on the sheet.
  await insertFromLibrary()
  await pickerModal.locator('[data-picker-local-computer="true"]').click()
  await verifyLinkedImage('sketch-local.png')
  await page.locator('.nb-piece.image').last().click({button:'right'})
  await page.locator('.nb-tools-popup').getByText('查看原图').click()
  const lightbox = page.locator('[data-notebook-image-lightbox="true"]')
  await lightbox.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })

  // 9) Gallery right-click attach + Strict alarm red dot state machine (confirm keeps dots, open note clears dots)
  await page.locator('button.cs-side-item').filter({ has: page.getByText('全部素材', { exact: true }) }).first().click()
  await page.locator('[data-notebook-workspace="true"]').waitFor({ state: 'hidden' })
  const card502 = page.locator('.cs-gallery-card[data-asset-card-id="502"]')
  await card502.waitFor({ state: 'visible' })
  await card502.click({ button: 'right' })
  const nbSubTrigger = page.locator('.cs-context-menu button', { hasText: '添加到笔记本参考图' })
  await nbSubTrigger.hover()
  await page.locator(`[data-notebook-ref-target="${alertedNoteId}"]`).click()

  await page.evaluate(({ noteId, categoryId }) => {
    window.__PUSH_HOST_EVENT__({
      event: 'notebookAlarmTriggered',
      alarmKey: `${noteId}::note::${Date.now()}`,
      noteId,
      categoryId,
      triggerAt: Date.now()
    })
  }, { noteId: alertedNoteId, categoryId: newCatId })

  const alarmPortal = page.locator('.cs-nb-alarm-portal')
  await alarmPortal.waitFor({ state: 'visible' })
  await alarmPortal.locator('button[aria-label="确认提醒"]').click()
  await alarmPortal.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('[data-notebook-unread-group="true"]').count(), 1)
  assert.equal(await page.locator(`[data-notebook-unread-cat="${newCatId}"]`).count(), 1)

  await page.locator(`button[data-notebook-category-id="${newCatId}"]`).click()
  await page.locator(`[data-notebook-unread-note="${alertedNoteId}"]`).waitFor({ state: 'visible' })
  await page.locator(`.cs-nb-leaf-card[data-notebook-note-id="${alertedNoteId}"]`).click()
  await page.locator('[data-notebook-detail-sheet="true"]').waitFor({ state: 'visible' })
  assert.equal(await page.locator(`[data-notebook-unread-note="${alertedNoteId}"]`).count(), 0)
  assert.equal(await page.locator('[data-notebook-unread-group="true"]').count(), 0)
  await verifyLinkedImage(501)
  await verifyLinkedImage(502)
  await verifyLinkedImage('sketch-local.png')

  // 10) Note Date Jump (mini calendar + directory) & Ctrl+F Keyword Find in both Edit and Preview modes
  const longFiller = Array.from({ length: 24 }, (_, i) =>
    `第 ${i + 1} 段中文自动换行测试内容：这是一个用于验证离屏精确排版测算与平滑定位的较长中文自然段落，确保在窄宽和宽屏下折行后滚屏居中零偏移。`
  ).join('\n')
  const multiDateContent = [
    '# IR Studio 迭代随手记',
    '## 2026-12-08 · 阶段 1 终结收口',
    '- 首批原图直出与缓存预热验证完成。',
    longFiller,
    '## 2026/12/09 · 体验收口与优化',
    '- 第二处关键词：原图直出流式读取基线已核对。',
    longFiller,
    '## 2026-12-12 · 独立查看器与双全屏',
    '2026年12月12日 下午补充 72MB 原图直出与画廊防扁条收口。'
  ].join('\n')

  const editorTa = page.locator('textarea.cs-nb-content-input')
  await editorTa.fill(multiDateContent)
  await page.locator('[data-notebook-date-count="true"]').waitFor({ state: 'visible' })
  assert.equal(await page.locator('[data-notebook-date-count="true"]').innerText(), '3', 'Recognizes 3 distinct normalized dates')

  // Date jump in Edit mode
  await editorTa.evaluate(el => { el.scrollTop = 0 })
  await page.locator('[data-notebook-date-btn="true"]').click()
  const datePop = page.locator('[data-notebook-date-popover="true"]')
  await datePop.waitFor({ state: 'visible' })
  assert.equal(await datePop.locator('[data-notebook-cal-date="2026-12-12"][data-has-records="true"]').count(), 1, 'Mini calendar highlights 2026-12-12')
  assert.ok(await datePop.locator('[data-notebook-date-jump="2026-12-12"]').count() >= 2, 'Date directory lists multiple records for 2026-12-12')
  await datePop.locator('[data-notebook-date-jump="2026-12-12"]').first().click()
  await datePop.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => {
    const ta = document.querySelector('textarea.cs-nb-content-input')
    return Boolean(ta && ta.scrollTop > 120)
  })
  const editJumpCheck = await editorTa.evaluate(el => ({
    scrollTop: el.scrollTop,
    selected: el.value.slice(el.selectionStart, el.selectionEnd)
  }))
  assert.ok(editJumpCheck.scrollTop > 120, `Edit-mode date jump scrolls down to target (scrollTop=${editJumpCheck.scrollTop})`)
  assert.equal(editJumpCheck.selected, '2026-12-12', 'Edit-mode date jump selects the exact matched date')

  // Date jump in Preview mode
  await page.getByRole('tab', { name: '阅读' }).click()
  const previewPane = page.locator('[data-notebook-preview="true"]')
  await previewPane.waitFor({ state: 'visible' })
  await previewPane.evaluate(el => { el.scrollTop = 0 })
  await page.locator('[data-notebook-date-btn="true"]').click()
  await datePop.waitFor({ state: 'visible' })
  await datePop.locator('[data-notebook-date-jump="2026-12-12"]').first().click()
  await datePop.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => {
    const pane = document.querySelector('[data-notebook-preview="true"]')
    return Boolean(pane && pane.scrollTop > 120)
  })
  assert.ok(await previewPane.locator('.cs-nb-line-pulse').count() >= 1, 'Preview-mode date jump triggers warm amber line pulse')

  // Ctrl+F keyword search in Preview mode (Enter / Shift+Enter)
  await page.keyboard.press('Control+f')
  const findBar = page.locator('[data-notebook-find-bar="true"]')
  await findBar.waitFor({ state: 'visible' })
  const findInput = findBar.locator('[data-notebook-find-input="true"]')
  await findInput.fill('原图直出')
  await page.waitForFunction(() => document.querySelector('[data-notebook-find-count="true"]')?.textContent?.trim() === '1 / 3')
  assert.equal(await previewPane.locator('.cs-nb-find-mark').count(), 3, 'Preview renders 3 keyword highlight marks')
  assert.equal(await previewPane.locator('[data-notebook-find-match="0"][data-active="true"]').count(), 1)
  await findInput.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-notebook-find-count="true"]')?.textContent?.trim() === '2 / 3')
  assert.equal(await previewPane.locator('[data-notebook-find-match="1"][data-active="true"]').count(), 1)
  await findInput.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-notebook-find-count="true"]')?.textContent?.trim() === '3 / 3')
  assert.equal(await previewPane.locator('[data-notebook-find-match="2"][data-active="true"]').count(), 1)
  await findInput.press('Shift+Enter')
  await page.waitForFunction(() => document.querySelector('[data-notebook-find-count="true"]')?.textContent?.trim() === '2 / 3')

  // Switch back to Edit mode while search is active -> mirror highlight backdrop + Enter jump + Escape close
  await page.getByRole('tab', { name: '编辑' }).click()
  await page.locator('[data-notebook-edit-backdrop="true"]').waitFor({ state: 'visible' })
  assert.equal(await page.locator('[data-notebook-edit-highlight="active"]').count(), 1, 'Edit mode renders active mirror highlight')
  assert.equal(await page.locator('[data-notebook-edit-highlight="match"]').count(), 2, 'Edit mode renders secondary mirror highlights')
  await findInput.focus()
  await findInput.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-notebook-find-count="true"]')?.textContent?.trim() === '3 / 3')
  const editFindLast = await editorTa.evaluate(el => ({
    scrollTop: el.scrollTop,
    selected: el.value.slice(el.selectionStart, el.selectionEnd)
  }))
  assert.ok(editFindLast.scrollTop > 120, `Edit-mode Ctrl+F scrolls accurately to bottom match (scrollTop=${editFindLast.scrollTop})`)
  assert.equal(editFindLast.selected, '原图直出', 'Edit-mode Ctrl+F selects the active match')
  await findInput.press('Escape')
  await findBar.waitFor({ state: 'hidden' })
  console.log('NOTEBOOK_DATE_JUMP_AND_CTRL_F_PASS')

  assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined')
  const shelfButton=page.locator('[data-bookshelf]')
  const manual=page.locator('[data-book-id="ir-official-manual-book"]')
  const bookPane=page.locator('.bk-page')
  const shelfBtn=(name)=>page.getByRole('button',{name,exact:true})
  await shelfButton.click()
  await manual.click()
  assert.equal(await bookPane.locator('[data-book-diagram]').count(),6)
  assert.equal(await bookPane.locator('nav button').count(),6)
  const pageNo=()=>bookPane.locator('.bk-pager output').evaluate(el=>Number(el.firstChild.textContent))
  const nextPage=shelfBtn('下一页'),previousPage=shelfBtn('上一页')
  assert.ok(await previousPage.isDisabled())
  const leaf=bookPane.locator('.bk-leaf')
  const settled=async()=>bookPane.locator('.bk-fold').waitFor({state:'detached'})
  assert.ok(await leaf.evaluate(e=>e.classList.contains('bk-dual')))
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  // Constrain the real manual without changing the saved reading mode.
  for(const width of [720,829,830,831,500,720]){
    await leaf.evaluate((el,w)=>{el.style.width=w+'px'},width)
    await page.waitForFunction(w=>{
      const el=document.querySelector('.bk-leaf')
      return el.clientWidth===w && el.classList.contains('bk-dual')===(w!==500)
        && !!el.querySelector(':scope > .bk-sheet')===(w!==500)
    },width)
    assert.equal(await bookPane.getByText(/空间不足，暂用单页/).count(),width===500?1:0)
    assert.equal(await leaf.locator('.bk-scroll').evaluate(e=>e.clientWidth),width===500?500:Math.round(width/2))
  }
  await leaf.evaluate(el=>el.style.removeProperty('width'))
  await page.waitForTimeout(100)
  const rect=await leaf.boundingBox()
  async function dragPage(fraction) {
    await page.mouse.move(rect.x+rect.width-12,rect.y+rect.height-13)
    await page.mouse.down()
    await page.mouse.move(rect.x+(1-fraction)*rect.width,rect.y+rect.height*.77,{steps:12})
    assert.equal(await bookPane.locator('.bk-curve>.bk-sheet').count(),5)
  }
  async function checkSwitches(){
    const snapshot=()=>leaf.evaluate(root=>({
      pager:root.parentElement.querySelector('output').textContent,
      art:[...root.querySelectorAll(':scope > .journal-layer [data-sticker]')].map(el=>{
        const r=el.getBoundingClientRect()
        return [el.dataset.sticker,r.x,r.y,r.width,r.height]
      })
    }))
    const expected=await snapshot()
    for(let i=0;i<20;i++){
      await shelfBtn(i%2?'阅读':'编辑').click()
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert.deepEqual(await snapshot(),expected)
    }
  }
  const countVoices=()=>page.evaluate(()=>window.__paperBuffers.length)
  const initialVoices=await countVoices()
  await dragPage(.095)
  await page.mouse.up()
  await settled()
  assert.equal(await pageNo(),1)
  await dragPage(.55)
  await page.screenshot({path:join(scratch,'curl.png')})
  await page.mouse.up()
  await settled()
  assert.equal(await pageNo(),2)
  assert.ok((await countVoices())>=initialVoices+4)
  assert.ok(await page.evaluate(()=>window.__paperBuffers.at(-1).peak>.02))
  await checkSwitches()
  await page.screenshot({path:join(scratch,'spread.png')})
  await page.locator('.cs-titlebar-theme-btn').click()
  await page.waitForTimeout(350)
  await dragPage(.69)
  await page.screenshot({path:join(scratch,'light-turn.png')})
  await page.mouse.up()
  await settled()
  assert.equal(await pageNo(),4)
  await page.mouse.click(rect.x+9,rect.y+rect.height*.51)
  await settled()
  assert.equal(await pageNo(),2)
  await page.locator('.cs-titlebar-theme-btn').click()
  const soundToggle=shelfBtn('翻书音效')
  await bookPane.getByLabel('翻书音量').fill('33')
  await soundToggle.click()
  const silent=await countVoices()
  await previousPage.click()
  await settled()
  assert.equal(await countVoices(),silent)
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookSoundV1?.volume===33)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await manual.click()
  assert.equal(await soundToggle.getAttribute('aria-pressed'),'false')
  assert.equal(await bookPane.getByLabel('翻书音量').inputValue(),'33')
  await soundToggle.click()
  await bookPane.getByLabel('翻书音量').fill('20')
  console.log('PHYSICAL_SPREAD_DRAG_CANCEL_AUDIO_PASS')
  await nextPage.click()
  assert.equal(await pageNo(),2)
  assert.ok(await bookPane.locator('.bk-scroll').evaluate(e=>e.getAnimations().length>0))
  await page.keyboard.press('ArrowLeft')
  assert.equal(await pageNo(),1)
  await page.keyboard.press('PageDown')
  assert.equal(await pageNo(),2)
  await page.waitForFunction(()=>!!JSON.parse(localStorage.getItem('test-host-ui')).bookPositionsV1?.['ir-official-manual-book']?.id)
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await manual.click()
  assert.equal(await pageNo(),2)
  await previousPage.click()
  assert.equal(await pageNo(),1)
  await bookPane.locator('nav button').last().click()
  assert.ok(await bookPane.locator('.bk-scroll').evaluate(e=>e.scrollTop>0))
  assert.ok(await bookPane.evaluate(e=>getComputedStyle(e).backgroundColor.startsWith('rgb(')))
  await page.keyboard.press('Control+f')
  await bookPane.locator('.bk-find input').fill('快捷键')
  await bookPane.locator('mark.current').waitFor()
  await page.keyboard.press('Escape')
  await bookPane.locator('nav button').first().click()
  await page.waitForTimeout(380)
  await page.screenshot({path:join(scratch,'manual.png')})
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await shelfBtn('新建书本').click()
  await page.getByLabel('书名',{exact:true}).fill('雾岛札记')
  await shelfBtn('图库封面').click()
  await pickerModal.locator('[data-picker-asset-id="501"]').click()
  await pickerModal.getByRole('button',{name:'插入图片 (1)'}).click()
  await shelfBtn('保存书本').click()
  const volume=shelfBtn('雾岛札记')
  await volume.waitFor()
  await page.mouse.move(5,5)
  await page.waitForTimeout(260)
  await volume.screenshot({path:join(scratch,'cover.png')})
  assert.match(await volume.locator('img').getAttribute('src'),/hd=\d+/)
  assert.equal(await volume.locator('.bk-art').count(),0)
  await volume.hover()
  assert.ok(await volume.evaluate(e=>!!e.style.transform))
  await page.screenshot({path:join(scratch,'shelf.png')})
  await page.locator('.cs-titlebar-theme-btn').click()
  await page.setViewportSize({width:980,height:640})
  await page.waitForTimeout(300)
  await page.screenshot({path:join(scratch,'small.png')})
  await page.setViewportSize({width:1440,height:880})
  await page.waitForTimeout(300)
  const from=await volume.boundingBox(),to=await manual.boundingBox()
  await page.mouse.move(from.x+50,from.y+60)
  await page.mouse.down()
  await page.mouse.move(to.x+60,to.y+80,{steps:12})
  await page.locator('.bk-ghost').waitFor()
  assert.equal(await page.locator('.bk-vacant .bk-cover').evaluate(e=>getComputedStyle(e).visibility),'hidden')
  await page.mouse.up()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookshelfV1.books[0].title==='雾岛札记')
  await volume.click()
  const bodyText=bookPane.locator('textarea').first()
  await shelfBtn('自由贴图').click()
  await bodyText.fill('晨光落在海面')
  assert.ok(await leaf.evaluate(el=>el.classList.contains('bk-dual')))
  await page.waitForTimeout(420)
  await page.screenshot({path:join(scratch,'writing.png')})
  await bodyText.evaluate(e=>{e.setSelectionRange(2,2);e.dispatchEvent(new Event('select',{bubbles:true}))})
  await shelfBtn('图库选图').click()
  await pickerModal.locator('[data-picker-asset-id="501"]').click()
  await pickerModal.getByRole('button',{name:'插入图片 (1)'}).click()
  await bookPane.locator('figure').waitFor()
  assert.equal(await bodyText.inputValue(),'晨光')
  await bookPane.locator('textarea').last().focus()
  await bookPane.locator('textarea').last().evaluate((e,bytes)=>{
    const data=new DataTransfer()
    data.items.add(new File([Uint8Array.from(bytes)],'paste.png',{type:'image/png'}))
    e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  },[...samplePng])
  await bookPane.locator('figure').nth(1).waitFor()
  await bookPane.locator('input[type=file]').setInputFiles({name:'local.png',mimeType:'image/png',buffer:samplePng})
  await bookPane.locator('figure').nth(2).waitFor()
  await bookPane.locator('figure').nth(2).getByText('移除').click()
  await bookPane.locator('textarea').last().evaluate((el,bytes)=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(bytes)],'drop.png',{type:'image/png'}))
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}))
  },[...samplePng])
  await bookPane.locator('figure').nth(2).waitFor()
  await bookPane.locator('figure').nth(2).getByLabel('上移图片').click()
  await bookPane.locator('figure').nth(2).getByText('移除').click()
  await bookPane.locator('figure').first().getByText('通栏大图').click()
  await bookPane.getByLabel('图注').first().fill('初晨')
  const firstFigure=bookPane.locator('.bk-scroll figure').first()
  await firstFigure.getByLabel('向右旋转').click()
  const grip=await firstFigure.getByLabel('拖动调整图片大小').boundingBox()
  await page.mouse.move(grip.x+6,grip.y+6)
  await page.mouse.down()
  await page.mouse.move(grip.x-47,grip.y+6,{steps:6})
  await page.mouse.up()
  assert.ok(await firstFigure.getByLabel('图片宽度').evaluate(e=>+e.value<100))
  await page.screenshot({path:join(scratch,'photo.png')})
  await shelfBtn('阅读').click()
  await bookPane.getByText('初晨',{exact:true}).waitFor()
  await bookPane.locator('figure img').first().click()
  await page.locator('.bk-preview').click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookshelfV1.books[0].blocks.some(b=>b.caption==='初晨'&&b.width===2))
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await volume.click()
  assert.equal(await bookPane.locator('figure').count(),2)
  await bookPane.locator('figure[data-size="2"]').getByText('初晨').waitFor()
  assert.ok(await firstFigure.evaluate(e=>parseFloat(e.style.width)<100 && e.querySelector('.bk-rotate').style.transform==='rotate(90deg)'))
  await shelfBtn('编辑').click()
  await firstFigure.locator('.card-source').click()
  const lifted=leaf.locator('.journal-sticker.selected')
  await lifted.waitFor({timeout:3000})
  assert.equal(await firstFigure.locator('.bk-image-actions').count(),0)
  const baseCard=await lifted.boundingBox()
  await page.mouse.move(baseCard.x+baseCard.width/2,baseCard.y+baseCard.height/2)
  await page.mouse.down()
  await page.mouse.move(baseCard.x+baseCard.width/2+26,baseCard.y+baseCard.height/2+21,{steps:6})
  await page.mouse.up()
  assert.equal(await bookPane.locator('.bk-scroll figure').count(),1)
  await page.keyboard.press('Control+z')
  assert.equal(await bookPane.locator('.bk-scroll figure').count(),2)
  await shelfBtn('阅读').click()
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await manual.click()
  assert.equal(await pageNo(),1)
  await shelfBtn('编辑').click()
  const longText='雨后山路'.repeat(1300)+'松林尽头'
  await bookPane.locator('textarea').first().fill(longText)
  await shelfBtn('阅读').click()
  await page.setViewportSize({width:980,height:640})
  await page.waitForTimeout(350)
  assert.ok(!await leaf.evaluate(e=>e.classList.contains('bk-dual')))
  assert.ok(await pageNo()>4,'end of a long paragraph stays on its last page')
  const narrow=await leaf.boundingBox()
  await page.mouse.move(narrow.x+9,narrow.y+narrow.height-8)
  await page.mouse.down()
  await page.mouse.move(narrow.x+narrow.width*.46,narrow.y+narrow.height*.7,{steps:7})
  assert.equal(await leaf.locator('.bk-fold').count(),1)
  await page.screenshot({path:join(scratch,'single.png')})
  await page.mouse.up()
  await settled()
  await bookPane.getByRole('button',{name:'切换目录'}).click()
  assert.ok(await bookPane.locator('nav').isHidden())
  await bookPane.getByRole('button',{name:'切换目录'}).click()
  await page.keyboard.press('Control+f')
  await bookPane.locator('.bk-find input').fill('松林尽头')
  await bookPane.locator('mark.current').waitFor()
  await page.waitForTimeout(150)
  const markVisible=()=>bookPane.locator('mark.current').evaluate(m=>{
    const r=m.getBoundingClientRect(),v=m.closest('.bk-scroll').getBoundingClientRect()
    return r.top>=v.top && r.bottom<=v.bottom+1
  })
  assert.ok(await markVisible())
  assert.ok(await pageNo()>4)
  await page.keyboard.press('Escape')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.waitForFunction(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  await page.keyboard.press('PageUp')
  assert.equal(await bookPane.locator('.bk-scroll').evaluate(e=>e.getAnimations().length),0)
  const resumePage=await pageNo()
  await page.waitForTimeout(400)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await manual.click()
  assert.equal(await pageNo(),resumePage)
  await page.keyboard.press('ArrowRight')
  assert.equal(await pageNo(),resumePage+1)
  await page.setViewportSize({width:1440,height:880})
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await page.locator('[data-notebook-card-slot="ir-official-manual-book"]').getByLabel('删除书本').click()
  await page.locator('.bk-dialog button[type=submit]').click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookshelfV1.manualRemoved)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await volume.waitFor()
  assert.equal(await manual.count(),0)
  await shelfBtn('偏好设置').first().click()
  await shelfBtn('画笔与手写').click()
  const smoothSetting=page.locator('.ir-ink-prefs').getByLabel('笔迹平滑')
  assert.equal(await smoothSetting.inputValue(),'35')
  await smoothSetting.fill('62')
  const pad=page.locator('.ir-try svg[aria-label="试笔区"]')
  await pad.scrollIntoViewIfNeeded()
  await pad.hover()
  const testRect=await pad.boundingBox()
  await page.mouse.move(testRect.x+20,testRect.y+75)
  await page.mouse.down()
  for(let i=0;i<60;i++)await page.mouse.move(testRect.x+20+i*(testRect.width-40)/60,testRect.y+80+Math.sin(i/6)*32)
  await page.mouse.up()
  await pad.locator('path').first().waitFor()
  await page.screenshot({path:join(scratch,'settings.png')})
  await shelfBtn('清空试笔').click()
  assert.equal(await pad.locator('path').count(),0)
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookInkV1?.pen.smooth===62)
  await shelfBtn('状态与关于').click()
  await shelfBtn('恢复官方产品说明书').click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookshelfV1.books[0].id==='ir-official-manual-book')
  await page.keyboard.press('Escape')
  await manual.waitFor()
  await volume.waitFor()
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.setViewportSize({width:1440,height:880})
  await page.locator('.bk-shelf input[type=file]').setInputFiles({name:'枕边书.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 初雪\n'+'雪落在松枝上。\n'.repeat(60)+'第二章 天明\n东边亮了。')})
  await shelfBtn('保存书本').click()
  const novel=shelfBtn('枕边书')
  await novel.click()
  const options=shelfBtn('阅读设置')
  await options.click()
  await shelfBtn('单页').click()
  assert.ok(!await leaf.evaluate(e=>e.classList.contains('bk-dual')))
  await shelfBtn('轻量').click()
  await bookPane.getByLabel('动画速率').fill('2')
  await shelfBtn('连续滚动').click()
  await shelfBtn('完成').click()
  assert.equal(await bookPane.locator('.bk-pager').count(),0)
  await bookPane.locator('nav button').last().click()
  await page.waitForTimeout(200)
  await shelfBtn('添加书签').click()
  await bookPane.locator('.bk-mark').waitFor()
  await page.screenshot({path:join(scratch,'scroll.png')})
  await page.waitForTimeout(450)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await novel.click()
  assert.equal(await bookPane.locator('.bk-writing').count(),1)
  await bookPane.locator('.bk-mark button').first().click()
  assert.ok(await bookPane.locator('.bk-scroll').evaluate(e=>e.scrollTop>0))
  await shelfBtn('删除书签').click()
  assert.equal(await bookPane.locator('.bk-mark').count(),0)
  await options.click()
  assert.equal(await bookPane.getByLabel('动画速率').inputValue(),'2')
  await shelfBtn('恢复默认设置').click()
  await page.waitForTimeout(500)
  await page.screenshot({path:join(scratch,'options.png')})
  await shelfBtn('完成').click()
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await page.waitForTimeout(110)
  assert.ok(await leaf.evaluate(e=>{
    const r=e.getBoundingClientRect(),b=e.querySelector('.bk-board').getBoundingClientRect()
    return b.top>=r.top-1 && b.bottom<=r.bottom+1 && b.right<=r.right+1
  }))
  await novel.waitFor()
  async function transitionFrames(opening) {
    if(opening)await bookPane.waitFor({state:'detached'})
    const source=opening?page.locator('.bk-shelf .bk-volume[aria-label="枕边书"]'):bookPane.getByRole('button',{name:'书架',exact:true})
    const before=await shelfButton.boundingBox()
    const frozen=await source.evaluate(async(btn,opening)=>{
      btn.click()
      await new Promise(requestAnimationFrame)
      const panel=document.querySelector('.bk-page')
      if(panel.dataset.transition!==(opening?'opening':'closing'))throw Error('wrong phase '+panel.dataset.transition)
      const animations=panel.getAnimations({subtree:true})
      const outer=panel.getAnimations().find(a=>a.effect.getKeyframes().some(f=>f.clipPath))
      if(!outer)throw Error('Missing whole-desk transition')
      const duration=outer.effect.getTiming().duration
      window.seekBook=t=>{
        for(const a of animations) {
          a.pause()
          a.currentTime=(opening?1-t:t)*duration
        }
      }
      window.finishBook=()=>animations.forEach(a=>a.finish())
      window.seekBook(.999)
      const target=document.querySelector('.bk-return-slot').getBoundingClientRect()
      const cover=panel.querySelector('.bk-board').getBoundingClientRect()
      const error=Math.max(...['left','right','top','bottom'].map(k=>Math.abs(target[k]-cover[k])))
      return {error,duration}

    },opening)
    console.log('DOCK_ERROR',frozen.error)
    assert.ok(frozen.error<2,JSON.stringify(frozen))
    assert.equal(frozen.duration,500)
    for(const t of (opening?[.73,.3]:[.22,.49,.61,.84])){
      await page.evaluate(t=>window.seekBook(t),t)
      const after=await shelfButton.boundingBox()
      assert.deepEqual(after,before)
      await page.screenshot({path:join(scratch,(opening?'open-':'close-')+t+'.png')})
    }
    await page.evaluate(()=>window.finishBook())
    await bookPane.locator('.bk-board').waitFor({state:'detached'})
  }
  await transitionFrames(true)
  await transitionFrames(false)
  await novel.waitFor()
  // Synthetic scrolled shelf, including a non-centred slot and narrow layout.
  await page.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('test-host-ui'))
    const title=state.bookshelfV1.books.find(b=>b.title==='枕边书')
    for(let n=0;n<18;n++)state.bookshelfV1.books.push({...title,id:'shelf-'+n,title:'藏书 '+n,mode:n===17?'scroll':'single'})
    localStorage.setItem('test-host-ui',JSON.stringify(state))
  })
  await page.setViewportSize({width:980,height:640})
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  for(const id of ['shelf-16','shelf-17']){
    const target=page.locator('[data-book-id="'+id+'"]')
    await target.scrollIntoViewIfNeeded()
    const scrollY=await page.locator('.bk-shelf').evaluate(el=>el.scrollTop)
    assert.ok(scrollY>0)
    await target.click()
    await bookPane.locator('.bk-board').waitFor({state:'detached'})
    await bookPane.getByRole('button',{name:'书架',exact:true}).click()
    await bookPane.waitFor({state:'detached'})
    assert.ok(Math.abs(await page.locator('.bk-shelf').evaluate(el=>el.scrollTop)-scrollY)<2)
    assert.ok(await target.isVisible())
  }
  await page.setViewportSize({width:1440,height:880})
  await shelfBtn('新建书本').click()
  await page.getByLabel('书名',{exact:true}).fill('风物手帖')
  await shelfBtn('保存书本').click()
  const artBook=page.locator('[data-book-id][aria-label="风物手帖"]')
  await artBook.click()
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  await bookPane.locator('textarea').first().fill('十二月 · 纸上散步')
  await shelfBtn('图库选图').click()
  await pickerModal.locator('[data-picker-asset-id="501"]').click()
  await pickerModal.getByRole('button',{name:'插入图片 (1)'}).click()
  const sticker=leaf.locator('.journal-sticker:visible').first()
  const penSurface=leaf.locator('.ink-surface:visible').first()
  const storedArt=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('test-host-ui')).bookshelfV1.books.find(b=>b.title==='风物手帖').artwork[0])
  const pull=async(locator,dx,dy)=>{
    const r=await locator.boundingBox()
    assert.ok(r)
    await page.mouse.move(r.x+r.width/2,r.y+r.height/2)
    await page.mouse.down()
    await page.mouse.move(r.x+r.width/2+dx,r.y+r.height/2+dy,{steps:9})
    await page.mouse.up()
  }
  await sticker.waitFor()
  assert.equal(await sticker.locator('.edge,.corner').count(),8)
  await page.screenshot({path:join(scratch,'card.png')})
  const cardBefore=await sticker.boundingBox()
  await pull(sticker.locator('.edge.e'),32,0)
  const wider=await sticker.boundingBox()
  assert.ok(wider.width>cardBefore.width+27&&Math.abs(wider.x-cardBefore.x)<2)
  await page.keyboard.press('Control+z')
  assert.ok(Math.abs((await sticker.boundingBox()).width-cardBefore.width)<2)
  await sticker.click()
  await pull(sticker.locator('.orbit-ne'),18,33)
  assert.ok(+await sticker.getAttribute('data-angle')!==0)
  await page.keyboard.press('Control+z')
  await sticker.click()
  await page.keyboard.press('Delete')
  assert.equal(await sticker.count(),0)
  await page.keyboard.press('Control+z')
  await sticker.dblclick()
  await bookPane.locator('.bk-preview').click()
  await pull(sticker,32,64)
  await pull(sticker.locator('.se'),34,32)
  await page.keyboard.down('Shift')
  await pull(sticker.locator('.turn'),-55,12)
  await page.keyboard.up('Shift')
  assert.ok(Number(await sticker.getAttribute('data-angle'))%15===0)
  await sticker.locator('.turn').dblclick()
  assert.equal(Number(await sticker.getAttribute('data-angle')),0)
  await pull(sticker.locator('.turn'),-55,12)
  await shelfBtn('胶带').click()
  await shelfBtn('拍立得').click()
  await bookPane.getByLabel('贴图图注').fill('冬日')
  await page.waitForTimeout(450)
  const cfg=(await storedArt()).stickers[0]
  assert.ok(cfg.x>.45&&cfg.y>.45&&cfg.width>.45&&cfg.rotation!==0&&cfg.frameStyle==='polaroid')
  await page.screenshot({path:join(scratch,'sticker.png')})
  await bookPane.locator('h1').click()
  assert.equal(await leaf.locator('.sticker-grip').count(),0)
  await shelfBtn('画笔').click()
  const island=leaf.locator('.ir-island')
  const initialIsland=await island.boundingBox()
  await pull(island.locator('.ir-grip'),-90,100)
  const movedIsland=await island.boundingBox()
  assert.ok(movedIsland.y>initialIsland.y+70)
  assert.equal(await penSurface.locator('[data-stroke]').count(),0)
  await shelfBtn('颜色').click()
  assert.equal(await leaf.locator('.ir-swatches button').count(),48)
  await page.locator('.cs-titlebar-theme-btn').click()
  await shelfBtn('颜色').click()
  await page.waitForTimeout(380)
  assert.ok(await leaf.locator('.ir-swatches button').evaluateAll(buttons=>buttons.length===48&&buttons.every(b=>b.offsetWidth===b.offsetHeight)))
  await page.screenshot({path:join(scratch,'light.png')})
  await page.locator('.cs-titlebar-theme-btn').click()
  await shelfBtn('颜色').click()
  await page.waitForTimeout(230)
  await page.screenshot({path:join(scratch,'palette.png')})
  await shelfBtn('自定义').click()
  await leaf.getByLabel('HEX').fill('#327ACA')
  await leaf.locator('[title="收藏颜色"]').click()
  await page.waitForTimeout(230)
  await page.screenshot({path:join(scratch,'custom.png')})
  await leaf.locator('[title="从书页图片吸色"]').click()
  const photoBox=await sticker.boundingBox()
  await page.mouse.click(photoBox.x+photoBox.width*.33,photoBox.y+photoBox.height*.33)
  await leaf.locator('.ir-pop').waitFor({state:'detached',timeout:2500})
  assert.equal(await penSurface.locator('[data-stroke]').count(),0)
  await shelfBtn('笔尖与平滑').click()
  await leaf.getByLabel('笔迹平滑').fill('48')
  await page.waitForTimeout(230)
  await page.screenshot({path:join(scratch,'sliders.png')})
  await shelfBtn('粗').click()
  const penInput=async(y,buttons=1)=>penSurface.evaluate((svg,{y,buttons})=>{
    const r=svg.getBoundingClientRect()
    for(const [type,x,pressure] of [['pointerdown',.18,.15],['pointermove',.47,.9],['pointermove',.81,.1],['pointerup',.81,0]]){
      svg.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:91,pointerType:'pen',isPrimary:true,clientX:r.left+x*r.width,clientY:r.top+y*r.height,pressure,buttons:type==='pointerup'?0:buttons}))
    }
  },{y,buttons})
  await leaf.locator('[title="折叠画笔"]').click()
  await page.waitForTimeout(250)
  const folded=await island.boundingBox()
  assert.ok(folded.width<initialIsland.width/2&&folded.y>movedIsland.y)
  await page.waitForTimeout(230)
  await page.screenshot({path:join(scratch,'mini.png')})
  await penInput(.27)
  await leaf.locator('[title="展开画笔"]').click()
  await page.waitForTimeout(230)
  assert.ok(Math.abs((await island.boundingBox()).x-movedIsland.x)<25)
  await page.getByText('压感笔已接入',{exact:true}).waitFor()
  await penSurface.locator('[data-tool=pen] path').waitFor()
  const contour=await penSurface.locator('[data-tool=pen] path').getAttribute('d')
  assert.match(contour,/Q.*Z/)
  await shelfBtn('荧光笔').click()
  await shelfBtn('颜色').click()
  await shelfBtn('暖琥珀').click()
  await penInput(.35)
  await page.keyboard.press('Control+z')
  assert.equal(await penSurface.locator('[data-stroke]').count(),1)
  await page.keyboard.press('Control+y')
  assert.equal(await penSurface.locator('[data-stroke]').count(),2)
  await penInput(.35,32)
  assert.equal(await penSurface.locator('[data-tool=marker]').count(),0)
  assert.equal(await penSurface.locator('[data-tool=pen]').count(),1)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(420)
  assert.deepEqual((await storedArt()).strokes[0].points.map(p=>p[2]),[.15,.9,.1])
  const pressurePath=await penSurface.locator('[data-tool=pen] path').getAttribute('d')
  assert.equal(pressurePath,contour)
  await page.screenshot({path:join(scratch,'ink.png')})
  await page.keyboard.press('Escape')
  assert.equal(await penSurface.evaluate(e=>getComputedStyle(e).pointerEvents),'none')
  await sticker.click()
  await leaf.locator('.sticker-grip.turn').waitFor()
  await bookPane.locator('textarea').first().focus()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.ok((await bookPane.locator('textarea').first().inputValue()).endsWith('!'))
  await page.waitForTimeout(450)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await artBook.click()
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  assert.equal(await penSurface.locator('[data-stroke]').count(),2)
  assert.deepEqual((await storedArt()).stickers[0],cfg)
  assert.equal(+await sticker.getAttribute('data-angle'),cfg.rotation)
  await shelfBtn('画笔').click()
  await shelfBtn('笔尖与平滑').click()
  assert.equal(await leaf.getByLabel('笔迹平滑').inputValue(),'48')
  assert.equal(await leaf.getByLabel('笔尖大小').inputValue(),'10')
  await shelfBtn('颜色').click()
  await leaf.getByTitle('#327ACA',{exact:true}).first().waitFor()
  await bookPane.locator('[title="清空当前页笔迹"]').click()
  await shelfBtn('确认清空').click()
  assert.equal(await penSurface.locator('[data-stroke]').count(),0)
  await page.keyboard.press('Control+z')
  assert.equal(await penSurface.locator('[data-stroke]').count(),2)
  await page.keyboard.press('Escape')
  await shelfBtn('编辑').click()
  const prose=bookPane.locator('textarea').first()
  await prose.fill('十二月 · 纸上散步。'.repeat(320))
  await page.keyboard.press('Control+Home')
  await shelfBtn('阅读').click()
  await page.waitForTimeout(500)
  const paper=await leaf.boundingBox()
  await shelfBtn('画笔').click()
  await page.mouse.move(paper.x+paper.width-9,paper.y+paper.height-9)
  await page.mouse.wheel(0,640)
  await page.keyboard.press('PageDown')
  assert.equal(await leaf.locator('.bk-fold').count(),0)
  await page.keyboard.press('Escape')
  await page.mouse.down()
  await page.mouse.move(paper.x+paper.width*.82,paper.y+paper.height*.76,{steps:7})
  assert.ok(await leaf.locator('.bk-fold .journal-layer [data-sticker]').count())
  assert.ok(await leaf.locator('.bk-fold .journal-layer [data-stroke]').count()>=2)
  await page.screenshot({path:join(scratch,'journal-turn.png')})
  await page.mouse.move(paper.x+paper.width-9,paper.y+paper.height-9,{steps:6})
  await page.mouse.up()
  await leaf.locator('.bk-fold').waitFor({state:'detached'})
  await bookPane.getByRole('button',{name:'书架',exact:true}).click()
  await bookPane.locator('.bk-board').waitFor()
  assert.equal(await leaf.locator(':scope > .journal-layer[data-art-page="0"] [data-stroke]').count(),2)
  await bookPane.waitFor({state:'detached'})
  // Reproduce the original fault with art on BOTH the revealed page and the turning verso.
  await page.setViewportSize({width:1461,height:817})
  await page.evaluate(()=>{
    const b={id:'fixture',title:'纸面联动',tone:1,subtitle:'测试',updated:1,blocks:[{id:'body',kind:'text',text:'夏日山林  '.repeat(1700)}],artwork:[0,1,2,3,4].map(n=>({pageId:'p'+n,pageIndex:n,anchor:{id:'',offset:0},stickers:[{id:'s'+n,pageIndex:n,source:{assetId:501},x:n%2?.63:.36,y:.55,width:.56,rotation:0,zIndex:0,frameStyle:'none'}],strokes:[{id:'i'+n,pageIndex:n,tool:'pen',color:'1',size:15,opacity:1,points:[[.15,.44,.2],[.52,.53,.9],[.83,.43,.4]]}]}))}
    localStorage.setItem('test-host-ui',JSON.stringify({bookshelfV1:{version:1,books:[b],manualRemoved:true}}))
  })
  await page.reload({waitUntil:'networkidle'})

  await shelfButton.click()
  await page.locator('[data-book-id="fixture"]').click()
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  await nextPage.click()
  await settled()
  await checkSwitches()
  const sweep=async reverse=>{
    const box=await leaf.boundingBox(),dir=reverse?-1:1
    const x=box.x+(reverse?8:box.width-8),y=box.y+box.height*.87
    await page.mouse.move(x,y)
    await page.mouse.down()
    for(const p of [.25,.5,.75]){
      await page.mouse.move(x-dir*box.width*p,y-55,{steps:4})
      await page.waitForTimeout(60)
      const layers=await leaf.evaluate(root=>{
        const fold=root.querySelector('.bk-fold')
        const faces=[...fold.querySelectorAll('.bk-sheet[data-sheet]')]
        const back=fold.querySelector('.bk-curve .bk-sheet')
        const front=faces.at(-2)
        const art=back.querySelector('[data-sticker]')
        return {
          isolated:faces.every(f=>getComputedStyle(f).isolation==='isolate'),
          baseHidden:[...root.querySelectorAll(':scope > .journal-layer')].every(el=>getComputedStyle(el).visibility==='hidden'),
          clip:!!front.style.clipPath&&!!back.style.clipPath,
          moves:!!art&&!!back.querySelector('[data-stroke]')&&getComputedStyle(back).transform!=='none',
          x:art?.getBoundingClientRect().x
        }
      })
      assert.ok(layers.isolated&&layers.clip&&layers.baseHidden&&layers.moves,JSON.stringify(layers))
      if(p===.25)startX=layers.x
      if(p===.75)assert.ok(Math.abs(layers.x-startX)>box.width*.3)
      await page.screenshot({path:join(scratch,(reverse?'reverse':'turn')+p*100+'.png')})
    }
    await page.mouse.up()
    await settled()
  }
  let startX
  await sweep(false)
  assert.equal(await pageNo(),4)
  await sweep(true)
  assert.equal(await pageNo(),2)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await settled()
  assert.equal(await pageNo(),2)
  assert.equal(await leaf.locator(':scope > .journal-layer:visible [data-sticker]').count(),2)
  console.log('STABLE_PAGINATION_AND_BOTH_FACE_ART_PASS')
  // Explicit pages, including zero-text sheets, must survive real host-setting reloads.
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await shelfBtn('新建书本').click()
  await page.getByLabel('书名',{exact:true}).fill('白纸手帐')
  await shelfBtn('保存书本').click()
  const white=page.locator('[data-book-id][aria-label="白纸手帐"]')
  await white.click()
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  const pagesText=()=>bookPane.locator('.bk-pager output').textContent()
  const fieldAt=n=>bookPane.locator('.bk-scroll textarea').nth(n)
  const goTo=async n=>{
    await page.keyboard.press('Control+g')
    await page.getByLabel('目标页码').fill(String(n))
    await page.keyboard.press('Enter')
    await page.getByLabel('目标页码').waitFor({state:'detached'})
    await settled()
  }
  await fieldAt(0).fill('海风 · 第一页')
  await nextPage.click()
  await settled()
  assert.equal(await pagesText(),'2/2')
  await fieldAt(1).fill('独立纸页')
  await shelfBtn('新增书页').click()
  await settled()
  assert.equal(await pagesText(),'2–3/3')
  await fieldAt(2).fill('海风 · 第三页')
  await shelfBtn('画笔').click()
  await shelfBtn('新增书页').click()
  await settled()
  assert.equal(await pagesText(),'4/4')
  await penInput(.37)
  assert.equal(await penSurface.locator('[data-stroke]').count(),1)
  await page.keyboard.press('Escape')
  await shelfBtn('新增书页').click()
  await settled()
  assert.equal(await pagesText(),'4–5/5')
  await shelfBtn('图库选图').click()
  await pickerModal.locator('[data-picker-asset-id="501"]').click()
  await pickerModal.getByRole('button',{name:'插入图片 (1)'}).click()
  await leaf.locator('[data-art-page="4"] [data-sticker]').waitFor({timeout:3000})
  await shelfBtn('新增书页').click()
  await settled()
  assert.equal(await pagesText(),'6/6')
  await page.waitForTimeout(480)
  await page.reload({waitUntil:'networkidle'})
  await shelfButton.click()
  await white.click()
  await bookPane.locator('.bk-board').waitFor({state:'detached'})
  assert.equal(await pagesText(),'6/6')
  assert.ok(await nextPage.isDisabled())
  await goTo(4)
  assert.equal(await pagesText(),'4–5/6')
  assert.equal(await leaf.locator('[data-art-page="3"] [data-stroke]').count(),1)
  assert.equal(await leaf.locator('[data-art-page="4"] [data-sticker]').count(),1)
  await page.screenshot({path:join(scratch,'manual-pages.png')})
  await page.keyboard.press('Control+f')
  await bookPane.locator('.bk-find input').fill('海风')
  assert.equal(await pageNo(),1)
  await page.keyboard.press('Enter')
  assert.equal(await pageNo(),2)
  await page.screenshot({path:join(scratch,'search-pages.png')})
  await page.keyboard.press('Shift+Enter')
  assert.equal(await pageNo(),1)
  await page.keyboard.press('Escape')
  await goTo(2)
  await shelfBtn('编辑').click()
  await shelfBtn('跳转页码').click()
  await page.getByLabel('目标页码').fill('99')
  assert.ok(await shelfBtn('跳转').isDisabled())
  await page.getByLabel('目标页码').fill('3')
  await page.screenshot({path:join(scratch,'jump.png')})
  await shelfBtn('在第 2 页后插入').click()
  await settled()
  assert.equal(await pagesText(),'2–3/7')
  assert.equal(await fieldAt(2).inputValue(),'')
  assert.equal(await fieldAt(3).inputValue(),'海风 · 第三页')
  await shelfBtn('跳转页码').click()
  await shelfBtn('删除手动书页').click()
  await shelfBtn('取消').click()
  assert.equal(await pagesText(),'2–3/7')
  await shelfBtn('删除手动书页').click()
  await shelfBtn('确认删除书页').click()
  assert.equal(await pagesText(),'2–3/6')
  await goTo(4)
  assert.equal(await leaf.locator('[data-art-page="3"] [data-stroke]').count(),1)
  assert.equal(await leaf.locator('[data-art-page="4"] [data-sticker]').count(),1)
  console.log('BLANK_PAGE_INSERT_DELETE_JUMP_SEARCH_RELOAD_PASS')

  console.log('JOURNAL_GESTURES_PEN_ERASER_PERSISTENCE_PASS')
  console.log('WHOLE_DESK_FOLD_AND_DOCK_PASS')
  console.log('INLINE_EDIT_RESIZE_ROTATE_IMPORT_MARK_MODE_SPEED_CLOSE_PASS')
  console.log('BOOKSHELF_MANUAL_IMAGES_PERSISTENCE_PASS')
  console.log('PASS notebookAlarm.smoke.mjs (append-to-end manual order, 3D tilt + drag reorder persistence, frosted confirm delete + wall/card context menus, recursive subfolder picker + external computer image lightbox, enlarged draggable aside, one-click format/extract/strict red dot state machine, date jump + Ctrl+F search)')
} finally {
  await browser?.close()
  await server?.close()
}
