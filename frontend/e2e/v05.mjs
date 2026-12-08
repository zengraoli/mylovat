import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = fs.mkdtempSync(path.join(root, '.tmp', 'e2e-v05-'))
const python = path.join(root, '.venv', 'Scripts', 'python.exe')
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
let server
let chrome
let socket
let projectId

async function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer()
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port
      listener.close(() => resolve(port))
    })
    listener.on('error', reject)
  })
}

async function waitHttp(url, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try {
      const response = await fetch(url)
      if (response.ok) return response
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`等待服务超时: ${url}`)
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.sequence = 0
    this.pending = new Map()
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (!message.id) return
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message))
      else pending.resolve(message.result)
    }
  }
  send(method, params = {}) {
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result?.value
  }
  async waitFor(expression, timeout = 15000) {
    const end = Date.now() + timeout
    let lastError
    while (Date.now() < end) {
      try { if (await this.evaluate(expression)) return } catch (error) { lastError = error }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`浏览器条件超时: ${expression}${lastError ? `\n${lastError}` : ''}`)
  }
  clickTitle(title) {
    return this.evaluate(`(() => {
      const element = [...document.querySelectorAll('[title]')].find((node) => node.title === ${JSON.stringify(title)});
      if (!element) throw new Error('找不到 title: ' + ${JSON.stringify(title)});
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        element.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0 }));
      }
      return true;
    })()`)
  }
  clickAria(label) {
    return this.evaluate(`(() => {
      const element = document.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']');
      if (!element) throw new Error('找不到 aria-label: ' + ${JSON.stringify(label)});
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        element.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0 }));
      }
      return true;
    })()`)
  }
  clickText(text, selector = 'button') {
    return this.evaluate(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.trim() === ${JSON.stringify(text)} || node.textContent.includes(${JSON.stringify(text)}));
      if (!element) throw new Error('找不到按钮文本: ' + ${JSON.stringify(text)} + '；当前候选项：' + [...document.querySelectorAll(${JSON.stringify(selector)})].map((node) => node.textContent).join(' | '));
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        element.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0 }));
      }
      return true;
    })()`)
  }
  async setValue(selector, value) {
    await this.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); element.focus(); element.select(); return true; })()`)
    await this.send('Input.insertText', { text: value })
  }
  async mouse(type, point, button = 'left', clickCount = 1) {
    await this.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, clickCount })
  }
  async clickPoint(point, button = 'left', clickCount = 1) {
    await this.mouse('mousePressed', point, button, clickCount)
    await this.mouse('mouseReleased', point, button, clickCount)
  }
  async ctrl(key, code, keyCode) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers: 2 })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers: 2 })
  }
}

async function api(port, pathname, options) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}
function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}
async function waitApi(port, predicate, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const state = await api(port, `/api/projects/${projectId}/state`)
    if (predicate(state)) return state
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const lastState = await api(port, `/api/projects/${projectId}/state`)
  console.error('最后项目状态', JSON.stringify(lastState.items.map((item) => ({ id: item.id, x: item.x, y: item.y, z: item.z, hidden: item.hidden, locked: item.locked, status: item.status })), null, 2))
  throw new Error('等待项目状态超时')
}
async function canvasPoint(cdp, port, item) {
  const view = await cdp.evaluate(`JSON.parse(localStorage.getItem('mylovart:views:' + ${JSON.stringify(projectId)}) || '{}')[${JSON.stringify(item.page_id)}]`)
  const rect = await cdp.evaluate(`(() => { const r = document.querySelector('main canvas').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`)
  const state = await api(port, `/api/projects/${projectId}/state`)
  const current = state.items.find((candidate) => candidate.id === item.id) || item
  return { x: rect.left + view.x + (current.x + current.width / 2) * view.scale, y: rect.top + view.y + (current.y + current.height / 2) * view.scale }
}
async function rightItem(cdp, port, item) {
  const menuVisible = `(() => { const menu = document.querySelector('[role="menu"][aria-label="画布图片菜单"]'); return menu && getComputedStyle(menu).visibility === 'visible'; })()`
  await cdp.waitFor(`document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)
  await cdp.clickPoint(await canvasPoint(cdp, port, item), 'right')
  try {
    await cdp.waitFor(menuVisible, 5000)
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 100))
    await cdp.clickPoint(await canvasPoint(cdp, port, item), 'right')
    await cdp.waitFor(menuVisible)
  }
}

try {
  const serverPort = await freePort()
  const debugPort = await freePort()
  const dataDir = path.join(tempRoot, 'data')
  const legacy = spawnSync(python, ['-c', `
import sqlite3, sys
from pathlib import Path
sys.path.insert(0, str(Path(${JSON.stringify(root)}) / 'backend'))
from app import db
from app.config import Config
Config.DATA_DIR = Path(${JSON.stringify(dataDir)})
Config.DATA_DIR.mkdir(parents=True)
conn = sqlite3.connect(Config.DATA_DIR / 'app.db')
conn.row_factory = sqlite3.Row
conn.executescript(db.SCHEMA)
conn.execute('DROP INDEX IF EXISTS idx_items_page_order')
conn.execute('ALTER TABLE items DROP COLUMN hidden')
conn.execute('ALTER TABLE items DROP COLUMN locked')
conn.execute('PRAGMA user_version=4')
ts = '2026-01-01T00:00:00+00:00'
conn.execute("INSERT INTO projects (id,name,ask_count,active_page_id,image_settings,created_at,updated_at) VALUES ('legacy','旧项目',0,'legacy-page',NULL,?,?)", (ts,ts))
conn.execute("INSERT INTO pages (id,project_id,name,position,created_at,updated_at) VALUES ('legacy-page','legacy','页面 1',1,?,?)", (ts,ts))
conn.execute("INSERT INTO assets (id,project_id,filename,name,width,height,source,prompt,params,parent_asset_id,created_at) VALUES ('legacy-asset','legacy','legacy.png','旧图',1,1,'uploaded',NULL,NULL,NULL,?)", (ts,))
conn.execute("INSERT INTO items (id,project_id,page_id,asset_id,name,x,y,width,height,z,group_id,status,error,payload,created_at,updated_at) VALUES ('legacy-item','legacy','legacy-page','legacy-asset','旧图',0,0,64,64,7,'legacy-group','ready',NULL,NULL,?,?)", (ts,ts))
conn.execute("INSERT INTO project_references (id,project_id,asset_id,note,origin,created_at,updated_at) VALUES ('legacy-ref','legacy','legacy-asset','保留说明','uploaded',?,?)", (ts,ts))
(Config.DATA_DIR / 'assets').mkdir()
(Config.DATA_DIR / 'assets' / 'legacy.png').write_bytes(bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b49444154789c6364f80f00010401005c83c9d20000000049454e44ae426082'))
conn.commit(); conn.close()
`], { cwd: root })
  assert.equal(legacy.status, 0, legacy.stderr?.toString())
  server = spawn(python, ['backend/tests/e2e_server.py', '--port', String(serverPort), '--data-dir', dataDir], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENAI_API_KEY: 'fake-key' },
  })
  let serverErrors = ''
  server.stderr.on('data', (chunk) => { serverErrors += chunk.toString() })
  await waitHttp(`http://127.0.0.1:${serverPort}/api/health`)
  const legacyState = await api(serverPort, '/api/projects/legacy/state')
  assert.equal(legacyState.items[0].hidden, false)
  assert.equal(legacyState.items[0].locked, false)
  assert.equal(legacyState.items[0].z, 7)
  assert.equal(legacyState.items[0].group_id, 'legacy-group')
  assert.equal(legacyState.references[0].note, '保留说明')
  assert.ok(fs.readdirSync(path.join(dataDir, 'backups')).some((name) => name.startsWith('app-v04-')))

  chrome = spawn(chromePath, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(tempRoot, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' })
  const pages = await (await waitHttp(`http://127.0.0.1:${debugPort}/json/list`)).json()
  const page = pages.find((entry) => entry.type === 'page')
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  const cdp = new Cdp(socket)
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await cdp.send('Page.bringToFront')

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/project/legacy` })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  assert.equal(await cdp.evaluate(`document.querySelector('main').textContent.includes('旧图')`), false)

  const project = await api(serverPort, '/api/projects', json('POST', { name: 'v0.5 画布端到端' }))
  projectId = project.id
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/project/${projectId}` })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  await cdp.evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (let index = 0; index < 4; index++) {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
      const context = canvas.getContext('2d'); context.fillStyle = ['#d02020','#20d020','#2020d0','#d0d020'][index]; context.fillRect(0,0,64,64);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      transfer.items.add(new File([blob], 'layer-' + index + '.png', { type: 'image/png' }));
    }
    document.querySelector('[data-testid="composer-dropzone"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`)
  let state = await waitApi(serverPort, (value) => value.items.filter((item) => item.status === 'ready').length === 4)
  for (let index = 0; index < state.items.length; index++) {
    const item = state.items[index]
    await api(serverPort, `/api/items/${item.id}`, json('PATCH', { x: index * 100, y: 200 }))
  }
  state = await waitApi(serverPort, (value) => value.items.length === 4)
  await cdp.waitFor(`(() => { const root = document.querySelector('main div[data-item-positions]'); const positions = JSON.parse(root?.dataset.itemPositions || '{}'); return ${JSON.stringify(state.items.map((item) => item.id))}.every((id, index) => positions[id]?.[0] === index * 100 && positions[id]?.[1] === 200); })()`)
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('a', 'KeyA', 65)
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '4'`)
  await rightItem(cdp, serverPort, state.items[0])
  await cdp.clickText('复制', '[role="menuitem"]')
  await rightItem(cdp, serverPort, state.items[0])
  await cdp.clickText('粘贴', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => value.items.length === 8)
  await cdp.waitFor(`document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)
  assert.equal(state.items.filter((item) => item.hidden || item.locked).length, 0)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('z', 'KeyZ', 90)
  state = await waitApi(serverPort, (value) => value.items.length === 4)
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('y', 'KeyY', 89)
  state = await waitApi(serverPort, (value) => value.items.length === 8)
  await cdp.waitFor(`document.querySelector('main div[data-item-count]')?.dataset.itemCount === '8'`)

  const top = state.items.at(-1)
  await cdp.clickPoint(await canvasPoint(cdp, serverPort, top))
  await rightItem(cdp, serverPort, top)
  await cdp.clickText('移动至底层', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => value.items[0].id === top.id && value.items.every((item, index) => item.z === index))
  await api(serverPort, `/api/items/${top.id}`, json('PATCH', { x: 500, y: 300 }))
  await cdp.waitFor(`JSON.parse(document.querySelector('main div[data-item-positions]')?.dataset.itemPositions || '{}')[${JSON.stringify(top.id)}]?.[0] === 500`)

  await rightItem(cdp, serverPort, top)
  await cdp.clickText('隐藏图片', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => value.items.find((item) => item.id === top.id).hidden)
  await cdp.waitFor(`document.querySelector('main div[data-hidden-count]')?.dataset.hiddenCount === '1' && document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)
  await rightItem(cdp, serverPort, top)
  await cdp.clickText('显示图片', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => !value.items.find((item) => item.id === top.id).hidden)
  await cdp.waitFor(`document.querySelector('main div[data-hidden-count]')?.dataset.hiddenCount === '0' && document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)

  await rightItem(cdp, serverPort, top)
  await cdp.clickText('锁定图片', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => value.items.find((item) => item.id === top.id).locked)
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '1' && document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)
  const beforeDrag = state.items.find((item) => item.id === top.id)
  const dragStart = await canvasPoint(cdp, serverPort, top)
  await cdp.mouse('mousePressed', dragStart)
  await cdp.mouse('mouseMoved', { x: dragStart.x + 60, y: dragStart.y + 30 })
  await cdp.mouse('mouseReleased', { x: dragStart.x + 60, y: dragStart.y + 30 })
  state = await api(serverPort, `/api/projects/${projectId}/state`)
  assert.equal(state.items.find((item) => item.id === top.id).x, beforeDrag.x)
  await rightItem(cdp, serverPort, top)
  assert.equal(await cdp.evaluate(`document.querySelector('[role="menuitem"][title*="请先解锁"]') !== null`), true)
  await cdp.clickText('解锁图片', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => !value.items.find((item) => item.id === top.id).locked)
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '0' && document.querySelector('main div[data-busy]')?.dataset.busy === 'false'`)

  const mixedTarget = state.items.find((item) => item.id !== top.id)
  const mixedBefore = Object.fromEntries(state.items.map((item) => [item.id, [item.x, item.y]]))
  await api(serverPort, `/api/items/${top.id}`, json('PATCH', { locked: true }))
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '1'`)
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('a', 'KeyA', 65)
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '8'`)
  const mixedStart = await canvasPoint(cdp, serverPort, mixedTarget)
  await cdp.mouse('mousePressed', mixedStart)
  await cdp.mouse('mouseMoved', { x: mixedStart.x + 60, y: mixedStart.y + 30 })
  await cdp.mouse('mouseReleased', { x: mixedStart.x + 60, y: mixedStart.y + 30 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  state = await api(serverPort, `/api/projects/${projectId}/state`)
  assert.deepEqual(Object.fromEntries(state.items.map((item) => [item.id, [item.x, item.y]])), mixedBefore)
  assert.deepEqual(await cdp.evaluate(`JSON.parse(document.querySelector('main div[data-item-positions]').dataset.itemPositions)`), mixedBefore)
  await api(serverPort, `/api/items/${top.id}`, json('PATCH', { locked: false }))
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '0'`)

  const groupTargets = state.items.slice(0, 2)
  const group = await api(serverPort, `/api/pages/${project.active_page_id}/groups`, json('POST', { item_ids: groupTargets.map((item) => item.id) }))
  await api(serverPort, `/api/items/${groupTargets[0].id}`, json('PATCH', { locked: true }))
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '1'`)
  const groupStart = await canvasPoint(cdp, serverPort, groupTargets[1])
  await cdp.clickPoint(groupStart)
  await cdp.mouse('mousePressed', groupStart)
  await cdp.mouse('mouseMoved', { x: groupStart.x + 60, y: groupStart.y + 30 })
  await cdp.mouse('mouseReleased', { x: groupStart.x + 60, y: groupStart.y + 30 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  state = await api(serverPort, `/api/projects/${projectId}/state`)
  assert.deepEqual(Object.fromEntries(state.items.map((item) => [item.id, [item.x, item.y]])), mixedBefore)
  assert.deepEqual(await cdp.evaluate(`JSON.parse(document.querySelector('main div[data-item-positions]').dataset.itemPositions)`), mixedBefore)
  await api(serverPort, `/api/items/${groupTargets[0].id}`, json('PATCH', { locked: false }))
  await api(serverPort, `/api/pages/${project.active_page_id}/groups/${group.group_id}`, { method: 'DELETE' })
  await cdp.waitFor(`document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '0'`)

  await cdp.evaluate(`document.querySelectorAll('[title="取消引用"]').forEach((node) => node.click())`)
  await cdp.waitFor(`document.querySelectorAll('[title="取消引用"]').length === 0`)

  await cdp.clickPoint(await canvasPoint(cdp, serverPort, top))
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '1'`)
  await rightItem(cdp, serverPort, top)
  await cdp.clickText('发送至对话', '[role="menuitem"]')
  try {
    await cdp.waitFor(`document.querySelectorAll('[title="取消引用"]').length === 1`, 5000)
  } catch (error) {
    console.error('加入参考调试', await cdp.evaluate(`({ refs: document.querySelectorAll('[title="取消引用"]').length, text: document.body.textContent.slice(-1200) })`))
    throw error
  }
  let calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, 0)

  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('a', 'KeyA', 65)
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '8'`)
  await rightItem(cdp, serverPort, state.items[0])
  await cdp.clickText('合并图层', '[role="menuitem"]')
  state = await waitApi(serverPort, (value) => value.items.length === 1 && value.items[0].asset?.params?.op === 'merge')
  await new Promise((resolve) => setTimeout(resolve, 400))
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('z', 'KeyZ', 90)
  state = await waitApi(serverPort, (value) => value.items.length === 8)
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.ctrl('y', 'KeyY', 89)
  state = await waitApi(serverPort, (value) => value.items.length === 1)

  await cdp.setValue('#composer-input', 'Agent 生成一张结果图')
  await cdp.clickTitle('发送')
  state = await waitApi(serverPort, (value) => value.items.some((item) => item.payload.origin === 'agent' && item.status === 'ready'))
  await cdp.waitFor(`document.querySelector('[data-asset-id] [aria-label="加入参考"]') !== null`)
  const beforeReferenceCalls = await api(serverPort, '/api/__test__/calls')
  await cdp.evaluate(`document.querySelector('[data-asset-id] [aria-label="加入参考"]').click()`)
  await cdp.waitFor(`document.querySelectorAll('[title="取消引用"]').length === 1`)
  await cdp.clickTitle('工作方式')
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.includes('图像 · 直接生成，不经过 Agent'))`)
  await cdp.clickText('图像 · 直接生成，不经过 Agent', '[role="menuitem"]')
  await cdp.waitFor(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode === 'image' && document.querySelectorAll('[title="取消引用"]').length === 1`)
  calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, beforeReferenceCalls.calls.length)
  assert.equal(calls.text_calls, beforeReferenceCalls.text_calls)
  await cdp.evaluate(`document.querySelector('[data-asset-id] [aria-label="取消参考"]').click()`)
  await cdp.waitFor(`document.querySelectorAll('[title="取消引用"]').length === 0`)

  await cdp.clickTitle('工作方式')
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.trim() === 'Agent')`)
  await cdp.clickText('Agent', '[role="menuitem"]')
  await cdp.setValue('#composer-input', '保留这段草稿')
  const resizer = await cdp.evaluate(`(() => { const r = document.querySelector('[data-testid="agent-panel-resizer"]').getBoundingClientRect(); return { x: r.left + 4, y: 200 }; })()`)
  await cdp.mouse('mousePressed', resizer)
  await cdp.mouse('mouseMoved', { x: 450, y: 200 })
  await cdp.mouse('mouseReleased', { x: 450, y: 200 })
  await cdp.waitFor(`JSON.parse(localStorage.getItem('mylovart:agent-panel-layout:v1')).width === 450`)
  await cdp.clickPoint({ x: 450, y: 200 }, 'left', 2)
  await cdp.waitFor(`JSON.parse(localStorage.getItem('mylovart:agent-panel-layout:v1')).width === 360`)
  await cdp.clickAria('最大化对话区')
  await cdp.waitFor(`document.querySelector('[data-testid="agent-panel"]').style.width === '100%'`)
  await cdp.clickAria('还原对话区')
  await cdp.clickAria('收起对话区')
  await cdp.waitFor(`document.querySelector('[data-testid="agent-panel"]').style.width === '40px'`)
  await cdp.clickAria('展开对话区')
  assert.equal(await cdp.evaluate(`document.querySelector('#composer-input').value`), '保留这段草稿')
  await cdp.send('Page.reload', { ignoreCache: true })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  assert.equal(await cdp.evaluate(`JSON.parse(localStorage.getItem('mylovart:agent-panel-layout:v1')).width`), 360)
  assert.equal(await cdp.evaluate(`document.querySelector('#composer-input').value`), '保留这段草稿')

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/` })
  await cdp.waitFor(`!!document.querySelector('[aria-label="首句设计需求"]')`)
  await cdp.setValue('[aria-label="首句设计需求"]', '首句需求端到端项目')
  await cdp.clickText('创建项目')
  await cdp.waitFor(`location.pathname.startsWith('/project/') && !!document.querySelector('#composer-input')`)
  await cdp.clickAria('返回项目列表')
  await cdp.waitFor(`location.pathname === '/projects' && !!document.querySelector('[data-testid="new-project-card"]')`)
  await cdp.waitFor(`document.querySelector('[data-testid="new-project-card"]').nextElementSibling !== null`)
  await cdp.clickTitle('新建项目')
  await cdp.waitFor(`location.pathname.startsWith('/project/') && !!document.querySelector('#composer-input')`)
  await cdp.clickAria('返回项目列表')
  await cdp.waitFor(`location.pathname === '/projects' && document.querySelectorAll('[aria-label^="项目操作"]').length > 0`)
  const newProjectButton = await cdp.evaluate(`[...document.querySelectorAll('[aria-label^="项目操作"]')].at(-1).getAttribute('aria-label')`)
  await cdp.clickAria(newProjectButton)
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.includes('重命名'))`)
  await cdp.clickText('重命名', '[role="menuitem"]')
  await cdp.setValue('[aria-label="项目名称"]', '重命名后的空白项目')
  await cdp.clickText('保存')
  await cdp.waitFor(`document.body.textContent.includes('重命名后的空白项目')`)
  const renamedProjectButton = await cdp.evaluate(`(() => { const card = [...document.querySelectorAll('article')].find((node) => node.textContent.includes('重命名后的空白项目')); return card.querySelector('[aria-label^="项目操作"]').getAttribute('aria-label'); })()`)
  await cdp.clickAria(renamedProjectButton)
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.includes('删除项目'))`)
  await cdp.clickText('删除项目', '[role="menuitem"]')
  await cdp.waitFor(`document.querySelector('[role="dialog"]') !== null`)
  await cdp.clickText('删除', '[role="dialog"] button')
  await cdp.waitFor(`!document.body.textContent.includes('重命名后的空白项目')`)

  const finalCalls = await api(serverPort, '/api/__test__/calls')
  console.log(JSON.stringify({
    ok: true,
    scenarios: ['v4-upgrade', 'clipboard-history', 'reorder', 'visibility-lock', 'mixed-selection-lock-drag', 'group-lock-drag', 'merge', 'conversation-references', 'agent-panel', 'home-project-routes'],
    paid_model_calls: 0,
    fake_image_calls: finalCalls.calls.length,
    fake_text_calls: finalCalls.text_calls,
  }, null, 2))
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  if (socket) socket.close()
  if (chrome) chrome.kill()
  if (server) server.kill()
  fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
