import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = fs.mkdtempSync(path.join(root, '.tmp', 'e2e-v06-'))
const python = path.join(root, '.venv', 'Scripts', 'python.exe')
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
let server
let chrome
let socket
let projectId
let serverErrors = ''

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
    try { const response = await fetch(url); if (response.ok) return response } catch {}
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
  clickText(text, selector = 'button') {
    return this.evaluate(`(() => { const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((entry) => entry.textContent.trim() === ${JSON.stringify(text)} || entry.textContent.includes(${JSON.stringify(text)})); if (!node) throw new Error('找不到文本: ' + ${JSON.stringify(text)}); node.click(); return true; })()`)
  }
  clickTitle(title) {
    return this.evaluate(`(() => { const node = [...document.querySelectorAll('[title]')].find((entry) => entry.title === ${JSON.stringify(title)}); if (!node) throw new Error('找不到 title: ' + ${JSON.stringify(title)}); node.click(); return true; })()`)
  }
  clickAria(label) {
    return this.evaluate(`(() => { const node = document.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']'); if (!node) throw new Error('找不到 aria: ' + ${JSON.stringify(label)}); node.click(); return true; })()`)
  }
  async setValue(selector, value) {
    await this.evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) throw new Error('找不到输入框: ' + ${JSON.stringify(selector)}); node.focus(); node.select(); return true; })()`)
    await this.send('Input.insertText', { text: value })
  }
  async mouse(type, point) {
    await this.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 })
  }
  async clickPoint(point) { await this.mouse('mousePressed', point); await this.mouse('mouseReleased', point) }
}
async function api(port, pathname, options) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}
function json(method, body) { return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } }
async function state(port) { return api(port, `/api/projects/${projectId}/state`) }
async function waitState(port, predicate, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await state(port)
    if (predicate(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const last = await state(port)
  throw new Error(`等待项目状态超时: ${JSON.stringify({ items: last.items.map((item) => ({ id: item.id, status: item.status, error: item.error })), messages: last.messages.length })}`)
}
async function canvasPoint(cdp, port, item) {
  const view = await cdp.evaluate(`JSON.parse(localStorage.getItem('mylovart:views:' + ${JSON.stringify(projectId)}) || '{}')[${JSON.stringify(item.page_id)}]`)
  const rect = await cdp.evaluate(`(() => { const rect = document.querySelector('main canvas').getBoundingClientRect(); return { left: rect.left, top: rect.top }; })()`)
  const current = (await state(port)).items.find((entry) => entry.id === item.id) || item
  return { x: rect.left + view.x + (current.x + current.width / 2) * view.scale, y: rect.top + view.y + (current.y + current.height / 2) * view.scale }
}
async function selectItem(cdp, port, item) {
  await cdp.clickTitle('显示全部')
  await new Promise((resolve) => setTimeout(resolve, 120))
  await cdp.clickPoint(await canvasPoint(cdp, port, item))
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '1'`)
}
async function openMarkup(cdp, port, source) {
  await selectItem(cdp, port, source)
  await cdp.clickTitle('标定修改')
  await cdp.waitFor(`!!document.querySelector('canvas[aria-label="涂抹要修改的区域"]')`)
  await cdp.clickText('圈选评论')
  await cdp.waitFor(`!!document.querySelector('canvas[aria-label="点击物体添加编号，拖动编号调整位置"]')`)
}
async function addPoint(cdp, xRatio, yRatio) {
  const point = await cdp.evaluate(`(() => { const canvas = document.querySelector('canvas[aria-label="点击物体添加编号，拖动编号调整位置"]'); const rect = canvas.getBoundingClientRect(); return { x: rect.left + rect.width * ${xRatio}, y: rect.top + rect.height * ${yRatio} }; })()`)
  await cdp.clickPoint(point)
}
async function uploadComposer(cdp, count = 1) {
  await cdp.evaluate(`(async () => { const transfer = new DataTransfer(); for (let index = 0; index < ${count}; index++) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64; const context = canvas.getContext('2d'); context.fillStyle = ['#d02020','#20d020'][index]; context.fillRect(0,0,64,64); const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png')); transfer.items.add(new File([blob], 'reference-' + index + '.png', { type: 'image/png' })); } document.querySelector('[data-testid="composer-dropzone"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })); return true; })()`)
}

try {
  const serverPort = await freePort()
  const debugPort = await freePort()
  server = spawn(python, ['backend/tests/e2e_server.py', '--port', String(serverPort), '--data-dir', path.join(tempRoot, 'data')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENAI_API_KEY: 'fake-key' },
  })
  server.stderr.on('data', (chunk) => { serverErrors += chunk.toString() })
  await waitHttp(`http://127.0.0.1:${serverPort}/api/health`)
  chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(tempRoot, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' })
  const pages = await (await waitHttp(`http://127.0.0.1:${debugPort}/json/list`)).json()
  const page = pages.find((entry) => entry.type === 'page')
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  const cdp = new Cdp(socket)
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await cdp.send('Page.bringToFront')

  const project = await api(serverPort, '/api/projects', json('POST', { name: 'v0.6 标定端到端' }))
  projectId = project.id
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/project/${projectId}` })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  await cdp.waitFor(`document.querySelector('[title="图像生成参数"]')?.textContent.includes('GPT Image')`)
  await uploadComposer(cdp)
  let current = await waitState(serverPort, (value) => value.items.length === 1 && value.items[0].status === 'ready')
  const source = current.items[0]
  await selectItem(cdp, serverPort, source)
  await cdp.clickTitle('标定修改')
  await cdp.waitFor(`!!document.querySelector('canvas[aria-label="涂抹要修改的区域"]')`)
  const paint = await cdp.evaluate(`(() => { const rect = document.querySelector('canvas[aria-label="涂抹要修改的区域"]').getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }; })()`)
  await cdp.mouse('mousePressed', { x: paint.left + paint.width * 0.3, y: paint.top + paint.height * 0.5 })
  await cdp.mouse('mouseMoved', { x: paint.left + paint.width * 0.6, y: paint.top + paint.height * 0.5 })
  await cdp.mouse('mouseReleased', { x: paint.left + paint.width * 0.6, y: paint.top + paint.height * 0.5 })
  await cdp.setValue('[aria-label="想怎么改"]', '把涂抹区域改成蓝色')
  await cdp.clickText('生成新图')
  current = await waitState(serverPort, (value) => value.items.some((item) => item.asset?.params?.tool === 'region_edit' && item.status === 'ready'))
  let calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, 1)
  assert.equal(calls.calls[0].tool, 'region_edit')
  assert.equal(calls.calls[0].has_mask, true)
  assert.equal(calls.calls[0].has_markup, false)
  assert.equal(calls.calls[0].n, 1)
  assert.equal(calls.calls[0].quality, 'low')

  await openMarkup(cdp, serverPort, source)
  await addPoint(cdp, 0.3, 0.4)
  await addPoint(cdp, 0.7, 0.6)
  await cdp.waitFor(`!!document.querySelector('[aria-label="说明 2"]')`)
  await cdp.setValue('[aria-label="说明 1"]', '把花瓶改成蓝色')
  await cdp.setValue('[aria-label="说明 2"]', '去掉背景人物')
  await cdp.clickText('直接修改')
  current = await waitState(serverPort, (value) => value.items.some((item) => item.asset?.params?.tool === 'markup_edit' && item.payload.origin === 'direct' && item.status === 'ready'))
  calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, 2)
  assert.equal(calls.calls[1].tool, 'markup_edit')
  assert.equal(calls.calls[1].has_markup, true)
  assert.equal(calls.calls[1].has_mask, false)
  assert.equal(calls.calls[1].source_count, 1)
  assert.deepEqual(calls.calls[1].comments, ['1. 把花瓶改成蓝色', '2. 去掉背景人物'])
  assert.ok(current.items.some((item) => item.id === source.id))

  await openMarkup(cdp, serverPort, source)
  await addPoint(cdp, 0.5, 0.5)
  await cdp.waitFor(`!!document.querySelector('[aria-label="说明 1"]')`)
  await cdp.setValue('[aria-label="说明 1"]', '把主体改成红色')
  const beforeDraft = await api(serverPort, '/api/__test__/calls')
  await cdp.clickText('发送至对话')
  await cdp.waitFor(`!!document.querySelector('[data-testid="annotation-draft"]')`)
  calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, beforeDraft.calls.length)
  assert.equal(calls.text_calls, beforeDraft.text_calls)
  await cdp.clickTitle('发送')
  current = await waitState(serverPort, (value) => value.items.some((item) => item.payload.tool === 'markup_edit' && item.payload.origin === 'agent' && item.status === 'ready') && !value.agent_running, 20000)
  assert.ok(current.messages.some((message) => message.role === 'user' && message.content.annotation_id))
  calls = await api(serverPort, '/api/__test__/calls')
  assert.equal(calls.calls.length, beforeDraft.calls.length + 1)
  assert.equal(calls.calls.at(-1).tool, 'markup_edit')

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/` })
  await cdp.waitFor(`!!document.querySelector('[data-testid="home-reference-dropzone"]')`)
  await cdp.evaluate(`(async () => { const transfer = new DataTransfer(); for (let index = 0; index < 2; index++) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64; canvas.getContext('2d').fillRect(0,0,64,64); const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png')); transfer.items.add(new File([blob], 'home-' + index + '.png', { type: 'image/png' })); } document.querySelector('[data-testid="home-reference-dropzone"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })); return true; })()`)
  await cdp.waitFor(`document.querySelectorAll('[data-testid="home-reference-dropzone"] img').length === 2`)
  await cdp.setValue('[aria-label="首句设计需求"]', '首句双参考项目')
  await cdp.clickText('创建项目')
  await cdp.waitFor(`location.pathname.startsWith('/project/') && !!document.querySelector('#composer-input')`)
  projectId = await cdp.evaluate(`location.pathname.split('/').pop()`)
  current = await waitState(serverPort, (value) => value.messages.some((message) => message.role === 'user' && message.content.refs?.length === 2) && value.items.some((item) => item.payload.origin === 'agent' && item.status === 'ready') && !value.agent_running, 20000)
  assert.equal(current.messages.filter((message) => message.role === 'user').length, 1)
  const beforeReload = await api(serverPort, '/api/__test__/calls')
  await cdp.send('Page.reload', { ignoreCache: true })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  await new Promise((resolve) => setTimeout(resolve, 400))
  current = await state(serverPort)
  assert.equal(current.messages.filter((message) => message.role === 'user').length, 1)
  assert.equal((await api(serverPort, '/api/__test__/calls')).text_calls, beforeReload.text_calls)

  const usageBefore = await api(serverPort, '/api/usage/summary')
  const imageCountBefore = (await api(serverPort, '/api/__test__/calls')).calls.length
  await api(serverPort, `/api/projects/${projectId}/generate`, json('POST', { prompt: '双图费用', n: 2, quality: 'low', size: '1024x1024', page_id: current.project.active_page_id }))
  await waitState(serverPort, (value) => value.items.filter((item) => item.payload.prompt === '双图费用' && item.status === 'ready').length === 2)
  const usageAfter = await api(serverPort, '/api/usage/summary')
  const imageBefore = usageBefore.categories.find((entry) => entry.key === 'image')
  const imageAfter = usageAfter.categories.find((entry) => entry.key === 'image')
  assert.equal(imageAfter.event_count, imageBefore.event_count + 1)
  assert.ok(Math.abs(Number(imageAfter.cost_usd) - Number(imageBefore.cost_usd) - 0.0012) < 1e-9)
  assert.equal(usageAfter.mode, 'record_only')
  assert.equal(imageAfter.event_count, imageCountBefore + 1)

  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/` })
  await cdp.waitFor(`!!document.querySelector('[aria-label="设置"]')`)
  await cdp.clickAria('设置')
  await cdp.clickAria('界面字体-大')
  assert.equal(await cdp.evaluate(`document.documentElement.style.fontSize`), '18px')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false })
  await cdp.waitFor(`document.documentElement.scrollWidth <= 800 && document.body.scrollWidth <= 800`)
  await cdp.send('Page.reload', { ignoreCache: true })
  await cdp.waitFor(`document.readyState === 'complete' && document.documentElement.style.fontSize === '18px'`)
  assert.equal(await cdp.evaluate(`localStorage.getItem('mylovart:ui-font-size')`), 'large')
  await cdp.clickAria('设置')
  await cdp.clickAria('界面字体-小')
  assert.equal(await cdp.evaluate(`document.documentElement.style.fontSize`), '14px')
  await cdp.clickAria('界面字体-标准')
  assert.equal(await cdp.evaluate(`document.documentElement.style.fontSize`), '16px')
  await cdp.waitFor(`document.documentElement.scrollWidth <= 800 && document.body.scrollWidth <= 800`)

  const finalCalls = await api(serverPort, '/api/__test__/calls')
  console.log(JSON.stringify({
    ok: true,
    scenarios: ['region-edit', 'two-point-markup', 'annotation-agent-draft', 'home-two-refs-refresh', 'usage-n2-once', 'ui-fonts-800x900'],
    paid_model_calls: 0, fake_image_calls: finalCalls.calls.length, fake_text_calls: finalCalls.text_calls,
  }, null, 2))
} catch (error) {
  console.error(error)
  if (serverErrors) console.error(serverErrors)
  process.exitCode = 1
} finally {
  if (socket) socket.close()
  if (chrome) chrome.kill()
  if (server) server.kill()
  fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
