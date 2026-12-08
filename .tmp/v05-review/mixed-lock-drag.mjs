import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = fs.mkdtempSync(path.join(root, '.tmp', 'audit-mixed-lock-'))
const python = path.join(root, '.venv', 'Scripts', 'python.exe')
let server, chrome, socket
async function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer()
    listener.listen(0, '127.0.0.1', () => { const port = listener.address().port; listener.close(() => resolve(port)) })
    listener.on('error', reject)
  })
}
async function waitHttp(url, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try { const response = await fetch(url); if (response.ok) return response } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('HTTP timeout: ' + url)
}
class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map()
    ws.onmessage = event => {
      const message = JSON.parse(event.data)
      if (!message.id) return
      const pending = this.pending.get(message.id); if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message)); else pending.resolve(message.result)
    }
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => { this.pending.set(id, {resolve, reject}); this.ws.send(JSON.stringify({id, method, params})) })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true})
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result?.value
  }
  async waitFor(expression, timeout = 15000) {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await this.evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)) }
    throw new Error('Browser timeout: ' + expression)
  }
}
async function api(port, pathname, options) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}
const json = (method, body) => ({method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
try {
  const serverPort = await freePort(), debugPort = await freePort()
  server = spawn(python, ['backend/tests/e2e_server.py', '--port', String(serverPort), '--data-dir', path.join(temp, 'data')], {cwd: root, stdio: 'ignore', env: {...process.env, OPENAI_API_KEY: 'fake-key'}})
  await waitHttp(`http://127.0.0.1:${serverPort}/api/health`)
  const project = await api(serverPort, '/api/projects', json('POST', {name: '混合锁定拖动审核'}))
  const pageId = project.active_page_id
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const items = []
  for (let index = 0; index < 2; index++) {
    const form = new FormData(); form.set('page_id', pageId); form.set('file', new Blob([png], {type: 'image/png'}), `image-${index}.png`)
    const result = await api(serverPort, `/api/projects/${project.id}/upload`, {method: 'POST', body: form})
    items.push(result.items[0])
  }
  await api(serverPort, `/api/items/${items[0].id}`, json('PATCH', {x: 100, y: 100, width: 100, height: 100}))
  await api(serverPort, `/api/items/${items[1].id}`, json('PATCH', {x: 350, y: 100, width: 100, height: 100}))
  await api(serverPort, `/api/items/${items[0].id}`, json('PATCH', {locked: true}))
  chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1200,900', 'about:blank'], {stdio: 'ignore'})
  const pages = await (await waitHttp(`http://127.0.0.1:${debugPort}/json/list`)).json()
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {socket.onopen = resolve; socket.onerror = reject})
  const cdp = new Cdp(socket); await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
  await cdp.send('Page.navigate', {url: `http://127.0.0.1:${serverPort}/project/${project.id}`})
  await cdp.waitFor(`document.querySelector('main div[data-item-count]')?.dataset.itemCount === '2' && document.querySelector('main div[data-locked-count]')?.dataset.lockedCount === '1'`)
  await cdp.evaluate(`document.querySelector('main div[tabindex="0"]').focus()`)
  await cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2})
  await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2})
  await cdp.waitFor(`document.querySelector('main div[data-selection-count]')?.dataset.selectionCount === '2'`)
  const point = await cdp.evaluate(`(() => {const views=JSON.parse(localStorage.getItem('mylovart:views:'+${JSON.stringify(project.id)}) || '{}');const view=views[${JSON.stringify(pageId)}];const r=document.querySelector('main canvas').getBoundingClientRect();return {x:r.left+view.x+400*view.scale,y:r.top+view.y+150*view.scale}})()`)
  const pixels = `(() => {const c=document.querySelector('main canvas'),r=c.getBoundingClientRect(),ratio=c.width/r.width;const sample=(x,y)=>Array.from(c.getContext('2d').getImageData(Math.round((x-r.left)*ratio),Math.round((y-r.top)*ratio),1,1).data);return {old:sample(${point.x},${point.y}),target:sample(${point.x+80},${point.y})}})()`
  await new Promise(resolve => setTimeout(resolve, 700))
  const before = await cdp.evaluate(pixels)
  await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1})
  await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: point.x + 80, y: point.y, button: 'left', buttons: 1})
  await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: point.x + 80, y: point.y, button: 'left', clickCount: 1})
  await new Promise(resolve => setTimeout(resolve, 500))
  const after = await cdp.evaluate(pixels)
  const state = await api(serverPort, `/api/projects/${project.id}/state`)
  assert.equal(state.items.find(item => item.id === items[1].id).x, 350)
  console.log(JSON.stringify({serverX: 350, before, after, toast: await cdp.evaluate(`document.body.textContent.includes('锁定或隐藏图片不能移动')`)}, null, 2))
  assert.deepEqual(after, before, '混合锁定选择被阻止后，画布像素仍发生变化')
} catch (error) { console.error(error); process.exitCode = 1 } finally {
  if (socket) socket.close(); if (chrome) chrome.kill(); if (server) server.kill()
  fs.rmSync(temp, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})
}
