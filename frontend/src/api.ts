import type { AnnotationComment, AnnotationMetadata, CanvasItem, CanvasPage, CostEstimate, GenerateSettings, GenerationJob, ImageCapabilities, ImageComplexity, ImageQuality, ImageSettings, Message, Project, ProjectReference, UsageSummary } from './types'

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

export interface ProjectState {
  project: Project
  pages: CanvasPage[]
  active_page_id: string
  items: CanvasItem[]
  messages: Message[]
  references: ProjectReference[]
  jobs: GenerationJob[]
  agent_running: boolean
}

async function uploadRequest(pid: string, path: string, files: File[], pageId?: string) {
  const form = new FormData()
  files.forEach((file) => form.append('file', file, file.name))
  if (pageId) form.append('page_id', pageId)
  const resp = await fetch(`/api/projects/${pid}/${path}`, { method: 'POST', body: form })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) throw Object.assign(new Error(data.error || '上传失败'), { items: data.items || [], failedIndex: data.failed_index })
  return data
}

export const api = {
  listProjects: () => req<Project[]>('/api/projects'),
  createProject: (name: string) => req<Project>('/api/projects', json('POST', { name })),
  renameProject: (id: string, name: string) => req<Project>(`/api/projects/${id}`, json('PATCH', { name })),
  deleteProject: (id: string) => req(`/api/projects/${id}`, json('DELETE')),
  getState: (id: string) => req<ProjectState>(`/api/projects/${id}/state`),
  getImageModels: () => req<ImageCapabilities>('/api/image-models'),
  getImageSettings: (pid: string) => req<{ image_settings: ImageSettings }>(`/api/projects/${pid}/image-settings`),
  updateImageSettings: (pid: string, settings: Partial<ImageSettings>) =>
    req<{ image_settings: ImageSettings; quality_reset: boolean }>(`/api/projects/${pid}/image-settings`, json('PATCH', settings)),
  estimateImageCost: (settings: ImageSettings & { n: number; operation?: string }) =>
    req<CostEstimate>('/api/image-cost/estimate', json('POST', settings)),
  getUsageSummary: (projectId?: string) => req<UsageSummary>(projectId ? `/api/projects/${projectId}/usage` : '/api/usage/summary'),
  createPage: (pid: string) => req<{ page: CanvasPage; active_page_id: string }>(`/api/projects/${pid}/pages`, json('POST')),
  renamePage: (pageId: string, name: string) => req<CanvasPage>(`/api/pages/${pageId}`, json('PATCH', { name })),
  deletePage: (pageId: string) => req<{ active_page_id: string; pages: CanvasPage[]; project: Project }>(`/api/pages/${pageId}`, json('DELETE')),
  setActivePage: (pid: string, pageId: string) => req(`/api/projects/${pid}/active-page`, json('PUT', { page_id: pageId })),
  getPageItems: (pid: string, pageId: string) => req<{ items: CanvasItem[] }>(`/api/projects/${pid}/pages/${pageId}/items`),
  updateItem: (id: string, fields: Partial<CanvasItem>) => req<CanvasItem>(`/api/items/${id}`, json('PATCH', fields)),
  deleteItem: (id: string) => req(`/api/items/${id}`, json('DELETE')),
  duplicateItem: (id: string) => req<CanvasItem>(`/api/items/${id}/duplicate`, json('POST')),
  batchUpdateItems: (pageId: string, updates: Partial<CanvasItem>[]) =>
    req<{ items: CanvasItem[] }>(`/api/pages/${pageId}/items/batch`, json('PATCH', { updates })),
  createGroup: (pageId: string, itemIds: string[]) =>
    req<{ group_id: string; items: CanvasItem[] }>(`/api/pages/${pageId}/groups`, json('POST', { item_ids: itemIds })),
  ungroup: (pageId: string, groupId: string) =>
    req<{ items: CanvasItem[] }>(`/api/pages/${pageId}/groups/${groupId}`, json('DELETE')),
  duplicateItems: (pageId: string, itemIds: string[]) =>
    req<{ items: CanvasItem[] }>(`/api/pages/${pageId}/items/duplicate`, json('POST', { item_ids: itemIds })),
  pasteItems: (pageId: string, body: { items: unknown[]; anchor: { x: number; y: number }; placement: 'pointer' | 'offset' }) =>
    req<{ items: CanvasItem[] }>(`/api/pages/${pageId}/items/paste`, json('POST', body)),
  reorderItems: (pageId: string, itemIds: string[], operation: 'move_up' | 'move_down' | 'bring_to_front' | 'send_to_back') =>
    req<{ items: CanvasItem[]; changed: boolean }>(`/api/pages/${pageId}/items/reorder`, json('POST', { item_ids: itemIds, operation })),
  deleteItems: (pageId: string, itemIds: string[]) =>
    req<{ removed_ids: string[] }>(`/api/pages/${pageId}/items/delete`, json('POST', { item_ids: itemIds })),
  mergeItems: (pageId: string, itemIds: string[]) =>
    req<{ item: CanvasItem; removed_ids: string[] }>(`/api/pages/${pageId}/merge`, json('POST', { item_ids: itemIds })),
  downloadSelection: async (pageId: string, itemIds: string[]) => {
    const resp = await fetch(`/api/pages/${pageId}/download-selection`, json('POST', { item_ids: itemIds }))
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}))
      throw new Error(data.error || `下载失败（${resp.status}）`)
    }
    return resp.blob()
  },
  restoreItem: (pid: string, item: CanvasItem) => req<CanvasItem>(`/api/projects/${pid}/items`, json('POST', item)),
  uploadFiles: async (pid: string, files: File[], pageId?: string) =>
    uploadRequest(pid, 'upload', files, pageId) as Promise<{ items: CanvasItem[] }>,
  uploadUrl: (pid: string, url: string, pageId?: string) =>
    req<{ item: CanvasItem }>(`/api/projects/${pid}/upload_url`, json('POST', { url, page_id: pageId })),
  getReferences: (pid: string, params = '') => req<{ references: ProjectReference[] }>(`/api/projects/${pid}/references${params}`),
  referenceFromAsset: (pid: string, assetId: string) =>
    req<{ reference: ProjectReference }>(`/api/projects/${pid}/references/from-asset`, json('POST', { asset_id: assetId })),
  uploadReferences: async (pid: string, files: File[]) =>
    uploadRequest(pid, 'references/upload', files) as Promise<{ references: ProjectReference[] }>,
  addReferenceUrl: (pid: string, url: string) =>
    req<{ reference: ProjectReference }>(`/api/projects/${pid}/references/url`, json('POST', { url })),
  updateReference: (id: string, note: string) => req<ProjectReference>(`/api/references/${id}`, json('PATCH', { note })),
  deleteReference: (id: string) => req(`/api/references/${id}`, json('DELETE')),
  placeReference: (id: string, pageId: string) => req<CanvasItem>(`/api/references/${id}/place`, json('POST', { page_id: pageId })),
  generate: (pid: string, settings: GenerateSettings & { x?: number; y?: number; page_id?: string }) =>
    req<{ job_id: string; item_ids: string[] }>(`/api/projects/${pid}/generate`, json('POST', settings)),
  retryItem: (id: string) => req(`/api/items/${id}/retry`, json('POST')),
  editItem: (id: string, body: { tool: string; instruction?: string; model?: string; size?: string; ratio?: string; quality?: ImageQuality; complexity?: ImageComplexity | null; reference_asset_ids?: string[] }) =>
    req<{ job_id: string; item_id: string }>(`/api/items/${id}/edit`, json('POST', body)),
  transformItem: (id: string, body: { op: string; x?: number; y?: number; w?: number; h?: number; brightness?: number; contrast?: number; saturation?: number; temperature?: number }) =>
    req<CanvasItem>(`/api/items/${id}/transform`, json('POST', body)),
  eraseItem: (id: string, mask: Blob, quality: ImageQuality = 'low', settings?: Partial<ImageSettings>) => {
    const form = new FormData()
    form.append('mask', mask, 'mask.png')
    form.append('quality', quality)
    if (settings?.model) form.append('model', settings.model)
    if (settings?.size) form.append('size', settings.size)
    if (settings?.complexity) form.append('complexity', settings.complexity)
    return req<{ job_id: string; item_id: string }>(`/api/items/${id}/erase`, { method: 'POST', body: form })
  },
  regionEditItem: (id: string, mask: Blob, instruction: string, quality: ImageQuality = 'low', settings?: Partial<ImageSettings>) => {
    const form = new FormData()
    form.append('mask', mask, 'mask.png')
    form.append('instruction', instruction)
    form.append('quality', quality)
    if (settings?.model) form.append('model', settings.model)
    if (settings?.complexity) form.append('complexity', settings.complexity)
    return req<{ job_id: string; item_id: string }>(`/api/items/${id}/region-edit`, { method: 'POST', body: form })
  },
  markupEditItem: (id: string, markup: Blob, comments: AnnotationComment[], quality: ImageQuality = 'low', settings?: Partial<ImageSettings>) => {
    const form = new FormData()
    form.append('markup', markup, 'markup.png')
    form.append('comments', JSON.stringify(comments))
    form.append('quality', quality)
    if (settings?.model) form.append('model', settings.model)
    if (settings?.complexity) form.append('complexity', settings.complexity)
    return req<{ job_id: string; item_id: string; annotation_id: string }>(`/api/items/${id}/markup-edit`, { method: 'POST', body: form })
  },
  createAnnotation: (pid: string, sourceItemId: string, markup: Blob, comments: AnnotationComment[]) => {
    const form = new FormData()
    form.append('source_item_id', sourceItemId)
    form.append('markup', markup, 'markup.png')
    form.append('comments', JSON.stringify(comments))
    return req<{ annotation: AnnotationMetadata }>(`/api/projects/${pid}/annotations`, { method: 'POST', body: form })
  },
  sendMessage: (pid: string, text: string, refAssetIds: string[], pageId?: string, imageSettings?: ImageSettings, annotationId?: string) =>
    req(`/api/projects/${pid}/messages`, json('POST', { text, ref_asset_ids: refAssetIds, page_id: pageId, image_settings: imageSettings, annotation_id: annotationId })),
  retryAgent: (pid: string, pageId?: string) =>
    req(`/api/projects/${pid}/retry`, json('POST', { page_id: pageId })),
  answerQuestions: (pid: string, messageId: string, answers: { question: string; answer: string }[], skipped = false) =>
    req(`/api/projects/${pid}/answer`, json('POST', { message_id: messageId, answers, skipped })),
  acceptSample: (pid: string, messageId: string) => req(`/api/projects/${pid}/sample`, json('POST', { message_id: messageId })),
  stopAgent: (pid: string) => req(`/api/projects/${pid}/stop`, json('POST')),
}
