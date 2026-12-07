import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = fs.mkdtempSync(path.join(root, '.tmp', 'e2e-v04-'))
const python = path.join(root, '.venv', 'Scripts', 'python.exe')
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
let server
let chrome
let socket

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
      try {
        if (await this.evaluate(expression)) return
      } catch (error) { lastError = error }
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

  clickText(text, selector = 'button') {
    return this.evaluate(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.trim() === ${JSON.stringify(text)} || node.textContent.includes(${JSON.stringify(text)}));
      if (!element) throw new Error('找不到按钮文本: ' + ${JSON.stringify(text)});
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
      element.click();
      return true;
    })()`)
  }

  async setValue(selector, value, kind = 'input') {
    if (kind !== 'change') {
      await this.evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('找不到输入控件: ' + ${JSON.stringify(selector)});
        element.focus();
        element.select();
        return true;
      })()`)
      await this.send('Input.insertText', { text: value })
      return true
    }
    return this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('找不到输入控件: ' + ${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`)
  }

  async canvasClick() {
    const point = await this.evaluate(`(() => {
      const canvas = document.querySelector('main canvas');
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  }
}

async function api(port, pathname, options) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

async function waitApi(port, predicate, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const state = await api(port, `/api/projects/${projectId}/state`)
    if (predicate(state)) return state
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('等待项目状态超时')
}

function waitSettings(port, expected) {
  return waitApi(port, (state) => Object.entries(expected).every(([key, value]) => state.project.image_settings?.[key] === value))
}

let projectId
try {
  const serverPort = await freePort()
  const debugPort = await freePort()
  server = spawn(python, ['backend/tests/e2e_server.py', '--port', String(serverPort), '--data-dir', path.join(tempRoot, 'data')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENAI_API_KEY: 'fake-key' },
  })
  let serverErrors = ''
  server.stderr.on('data', (chunk) => { serverErrors += chunk.toString() })
  await waitHttp(`http://127.0.0.1:${serverPort}/api/health`)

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

  const project = await api(serverPort, '/api/projects', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'v0.4 端到端' }),
  })
  projectId = project.id
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/project/${projectId}` })
  await cdp.waitFor(`document.readyState === 'complete' && !!document.querySelector('#composer-input')`)
  await cdp.waitFor(`document.querySelector('[title="图像生成参数"]')?.textContent.includes('GPT Image')`)
  await waitSettings(serverPort, { model: 'gpt-image-2.6-sunburst' })
  assert.equal(await cdp.evaluate(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode`), 'agent')

  await cdp.setValue('#composer-input', '端到端原始提示词')
  await cdp.waitFor(`document.querySelector('#composer-input').value === '端到端原始提示词'`)
  await cdp.evaluate(`(() => {
    const transfer = new DataTransfer();
    for (const name of ['ref-one.png', 'ref-two.png']) {
      const bytes = Uint8Array.from(atob(${JSON.stringify(tinyPng)}), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], name, { type: 'image/png' }));
    }
    document.querySelector('[data-testid="composer-dropzone"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    return true;
  })()`)
  await cdp.waitFor(`document.querySelectorAll('[title="取消引用"]').length === 2`)
  await cdp.clickTitle('工作方式')
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.includes('图像 · 直接生成，不经过 Agent'))`)
  await cdp.clickText('图像 · 直接生成，不经过 Agent', '[role="menuitem"]')
  await cdp.waitFor(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode === 'image' && !!document.querySelector('[title="生成"]')`)
  assert.equal(await cdp.evaluate(`document.querySelector('#composer-input').value`), '端到端原始提示词')
  assert.equal(await cdp.evaluate(`document.querySelectorAll('[title="取消引用"]').length`), 2)

  await cdp.clickTitle('图像生成参数')
  await cdp.waitFor(`!!document.querySelector('#composer-model')`)
  await cdp.setValue('#composer-model', 'gpt-image-2.6-flare', 'change')
  await cdp.setValue('#composer-ratio', 'custom', 'change')
  await cdp.waitFor(`!!document.querySelector('input[aria-label="自定义宽"]')`)
  await cdp.evaluate(`(() => {
    const checkbox = document.querySelector('input[type="checkbox"]');
    if (checkbox.checked) checkbox.click();
    return true;
  })()`)
  await cdp.setValue('#composer-ratio ~ * input', '1536').catch(async () => cdp.setValue('input[aria-label="自定义宽"]', '1536'))
  await cdp.setValue('input[aria-label="自定义高"]', '864')
  await cdp.clickAria('质量-低')
  await cdp.waitFor(`document.body.textContent.includes('预计输出费用：约 $')`)
  await waitSettings(serverPort, { model: 'gpt-image-2.6-flare', size: '1536x864', quality: 'low', complexity: 'high' })
  await cdp.clickTitle('图像生成参数')
  await cdp.clickTitle('生成')
  let state = await waitApi(serverPort, (value) => value.items.some((item) => item.status === 'ready' && item.asset?.source === 'generated'))
  let generated = state.items.find((item) => item.status === 'ready' && item.asset?.source === 'generated')
  assert.equal(generated.width, 1536)
  assert.equal(generated.height, 864)
  assert.equal(generated.payload.model, 'gpt-image-2.6-flare')
  assert.equal(generated.payload.size, '1536x864')
  assert.equal(generated.payload.quality, 'low')
  assert.equal(generated.payload.complexity, 'high')
  assert.deepEqual(generated.payload.reference_asset_ids.length, 2)
  assert.equal(state.messages.length, 0)
  let testCalls = await api(serverPort, '/api/__test__/calls')
  assert.equal(testCalls.calls.length, 1)
  assert.equal(testCalls.text_calls, 0)

  await cdp.canvasClick()
  await cdp.waitFor(`!!document.querySelector('[title="画同款"]')`)
  await cdp.clickTitle('画同款')
  await cdp.waitFor(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode === 'image' && document.querySelector('#composer-input').value === '端到端原始提示词'`)
  testCalls = await api(serverPort, '/api/__test__/calls')
  assert.equal(testCalls.calls.length, 1)
  await waitSettings(serverPort, { model: 'gpt-image-2.6-flare', size: '1536x864', quality: 'low' })

  await cdp.clickTitle('工作方式')
  await cdp.waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((node) => node.textContent.trim() === 'Agent')`)
  await cdp.clickText('Agent', '[role="menuitem"]')
  await cdp.waitFor(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode === 'agent' && !!document.querySelector('[title="发送"]')`)
  await cdp.clickTitle('图像生成参数')
  await cdp.setValue('#composer-model', 'gpt-image-2', 'change')
  await cdp.waitFor(`document.querySelector('#composer-model').value === 'gpt-image-2'`)
  await waitSettings(serverPort, { model: 'gpt-image-2', quality: 'low', complexity: null })
  assert.equal(await cdp.evaluate(`[...document.querySelectorAll('button')].some((node) => ['质量-超高', '质量-极高'].includes(node.getAttribute('aria-label')))`), false)
  await cdp.clickTitle('图像生成参数')
  await cdp.setValue('#composer-input', 'Agent 直接生成')
  await cdp.waitFor(`document.querySelector('[data-testid="composer-dropzone"]').dataset.mode === 'agent' && !!document.querySelector('[title="发送"]')`)
  await cdp.clickTitle('发送')
  await waitApi(serverPort, (value) => value.items.some((item) => item.status === 'ready' && item.payload.origin === 'agent'))
  testCalls = await api(serverPort, '/api/__test__/calls')
  assert.equal(testCalls.calls.length, 2)
  assert.equal(testCalls.calls[1].model, 'gpt-image-2')
  assert.equal(testCalls.calls[1].size, '1024x1024')

  await cdp.clickTitle('图像生成参数')
  await cdp.setValue('#composer-model', 'gpt-image-2.6-flare', 'change')
  await waitSettings(serverPort, { model: 'gpt-image-2.6-flare' })
  await cdp.clickTitle('图像生成参数')
  await cdp.clickTitle('选择模型高清或本地快速放大')
  await cdp.waitFor(`document.body.textContent.includes('模型高清（推荐）')`)
  let beforeEnhance = await api(serverPort, '/api/__test__/calls')
  await cdp.clickText('取消')
  assert.equal((await api(serverPort, '/api/__test__/calls')).calls.length, beforeEnhance.calls.length)

  await cdp.clickTitle('选择模型高清或本地快速放大')
  await cdp.clickText('本地放大为新图')
  state = await waitApi(serverPort, (value) => value.items.some((item) => item.asset?.params?.op === 'enhance'))
  assert.equal((await api(serverPort, '/api/__test__/calls')).calls.length, beforeEnhance.calls.length)
  const localItem = state.items.find((item) => item.asset?.params?.op === 'enhance')

  await cdp.clickTitle('选择模型高清或本地快速放大')
  await cdp.waitFor(`document.querySelector('#enhance-model') && document.querySelector('#enhance-model').value === 'gpt-image-2.6-flare'`)
  await cdp.waitFor(`document.body.textContent.includes('生成高清新图')`)
  await cdp.clickText('生成高清新图')
  try {
    state = await waitApi(serverPort, (value) => value.items.some((item) => item.asset?.params?.tool === 'enhance_model' && item.status === 'ready'))
  } catch (error) {
    console.error(JSON.stringify(await api(serverPort, '/api/__test__/calls'), null, 2))
    console.error(JSON.stringify(await api(serverPort, `/api/projects/${projectId}/state`), null, 2))
    throw error
  }
  const enhanced = state.items.find((item) => item.asset?.params?.tool === 'enhance_model')
  assert.equal(enhanced.asset.parent_asset_id, generated.asset_id)
  assert.equal(localItem.asset.parent_asset_id, generated.asset_id)
  assert.ok(state.items.some((item) => item.asset_id === generated.asset_id))
  const enhancedCall = (await api(serverPort, '/api/__test__/calls')).calls.at(-1)
  assert.equal(enhancedCall.tool, 'enhance_model')
  assert.equal(enhancedCall.quality, 'high')
  assert.equal(enhancedCall.complexity, 'low')
  assert.equal(enhancedCall.n, 1)
  assert.equal(enhancedCall.size, '3072x1728')

  await api(serverPort, '/api/__test__/fail-next', { method: 'POST' })
  await new Promise((resolve) => setTimeout(resolve, 300))
  await cdp.evaluate(`document.querySelector('[title="选择模型高清或本地快速放大"]').click()`)
  try {
    await cdp.waitFor(`(() => { const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('生成高清新图')); return button && !button.disabled; })()`)
  } catch (error) {
    console.error(await cdp.evaluate(`[...document.querySelectorAll('button')].map((node) => ({ text: node.textContent, disabled: node.disabled, title: node.title }))`))
    throw error
  }
  await cdp.clickText('生成高清新图')
  try {
    state = await waitApi(serverPort, (value) => value.items.some((item) => item.status === 'failed' && item.payload.tool === 'enhance_model'))
  } catch (error) {
    console.error(JSON.stringify(await api(serverPort, '/api/__test__/calls'), null, 2))
    const debugState = await api(serverPort, `/api/projects/${projectId}/state`)
    console.error(JSON.stringify(debugState.items.map((item) => ({ id: item.id, status: item.status, payload: item.payload, params: item.asset?.params })), null, 2))
    throw error
  }
  const failed = state.items.find((item) => item.status === 'failed' && item.payload.tool === 'enhance_model')
  const failedCount = (await api(serverPort, '/api/__test__/calls')).calls.length
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal((await api(serverPort, '/api/__test__/calls')).calls.length, failedCount)
  await cdp.clickText('重试')
  await waitApi(serverPort, (value) => value.items.some((item) => item.id === failed.id && item.status === 'ready'))
  const retryCall = (await api(serverPort, '/api/__test__/calls')).calls.at(-1)
  assert.equal(retryCall.model, failed.payload.model)
  assert.equal(retryCall.size, failed.payload.size)
  assert.equal((await api(serverPort, '/api/__test__/calls')).calls.length, failedCount + 1)

  await api(serverPort, '/api/__test__/cost-mode', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ failed: true }),
  })
  await cdp.clickTitle('图像生成参数')
  await cdp.setValue('#composer-model', 'gpt-image-2.5-flare', 'change')
  await waitSettings(serverPort, { model: 'gpt-image-2.5-flare' })
  await cdp.waitFor(`document.body.textContent.includes('暂无法准确预估')`)
  const finalCalls = await api(serverPort, '/api/__test__/calls')
  assert.equal(finalCalls.calls.length, failedCount + 1)

  console.log(JSON.stringify({
    ok: true,
    scenarios: ['direct-image', 'same-style', 'agent', 'enhance-local', 'enhance-model', 'manual-retry', 'estimate-failure'],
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
