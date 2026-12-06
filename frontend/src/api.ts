import type { CanvasItem, GenerateSettings, Message, Project } from './types'

async function req<T>(url: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(url, options)
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(data.error || `请求失败（${resp.status}）`)
  return data as T
}

function json(method: string, body?: any): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

export const api = {
  listProjects: () => req<Project[]>('/api/projects'),
  createProject: (name: string) => req<Project>('/api/projects', json('POST', { name })),
  renameProject: (id: string, name: string) => req<Project>(`/api/projects/${id}`, json('PATCH', { name })),
  deleteProject: (id: string) => req(`/api/projects/${id}`, json('DELETE')),
  getState: (id: string) =>
    req<{ project: Project; items: CanvasItem[]; messages: Message[]; agent_running: boolean }>(
      `/api/projects/${id}/state`,
    ),
  updateItem: (id: string, fields: Partial<CanvasItem>) =>
    req<CanvasItem>(`/api/items/${id}`, json('PATCH', fields)),
  deleteItem: (id: string) => req(`/api/items/${id}`, json('DELETE')),
  duplicateItem: (id: string) => req<CanvasItem>(`/api/items/${id}/duplicate`, json('POST')),
  restoreItem: (pid: string, item: CanvasItem) =>
    req<CanvasItem>(`/api/projects/${pid}/items`, json('POST', item)),
  uploadFiles: async (pid: string, files: File[]) => {
    const form = new FormData()
    files.forEach((f) => form.append('file', f, f.name))
    const resp = await fetch(`/api/projects/${pid}/upload`, { method: 'POST', body: form })
    const data = await resp.json()
    if (!resp.ok) throw new Error(data.error || '上传失败')
    return data as { items: CanvasItem[] }
  },
  uploadUrl: (pid: string, url: string) =>
    req<{ item: CanvasItem }>(`/api/projects/${pid}/upload_url`, json('POST', { url })),
  generate: (pid: string, settings: GenerateSettings & { x?: number; y?: number }) =>
    req<{ job_id: string; item_ids: string[] }>(`/api/projects/${pid}/generate`, json('POST', settings)),
  retryItem: (id: string) => req(`/api/items/${id}/retry`, json('POST')),
  editItem: (id: string, body: { tool: string; instruction?: string; ratio?: string; quality?: string }) =>
    req<{ job_id: string; item_id: string }>(`/api/items/${id}/edit`, json('POST', body)),
  transformItem: (id: string, body: { op: string; x?: number; y?: number; w?: number; h?: number }) =>
    req<CanvasItem>(`/api/items/${id}/transform`, json('POST', body)),
  sendMessage: (pid: string, text: string, refAssetIds: string[]) =>
    req(`/api/projects/${pid}/messages`, json('POST', { text, ref_asset_ids: refAssetIds })),
  answerQuestions: (pid: string, messageId: string, answers: { question: string; answer: string }[], skipped = false) =>
    req(`/api/projects/${pid}/answer`, json('POST', { message_id: messageId, answers, skipped })),
  acceptSample: (pid: string, messageId: string) =>
    req(`/api/projects/${pid}/sample`, json('POST', { message_id: messageId })),
  stopAgent: (pid: string) => req(`/api/projects/${pid}/stop`, json('POST')),
}
