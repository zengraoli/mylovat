import { create } from 'zustand'
import { api } from './api'
import { HistoryStack } from './history'
import { expandSelectionForGroups } from './lib/canvasSelection'
import { EMPTY_IMAGE_SETTINGS, profileFor, settingsForModel, validateImageSize } from './lib/imageSettings'
import { mergeRefIds } from './lib/refs'
import type { CanvasItem, CanvasPage, CanvasView, ComposerDraft, GenerateSettings, GenerationJob, GenerationMode, ImageCapabilities, ImageSettings, Message, PendingAnnotation, Project, ProjectReference, Toast } from './types'

export interface Draft extends GenerateSettings {
  x: number
  y: number
  width: number
  height: number
  page_id?: string
}

let eventSource: EventSource | null = null
let toastSeq = 1
const imageSettingsSaveQueues = new Map<string, Promise<void>>()
const imageSettingsRequestVersions = new Map<string, number>()

interface AppState {
  project: Project | null
  pages: CanvasPage[]
  activePageId: string | null
  itemsByPage: Record<string, CanvasItem[]>
  jobs: Record<string, GenerationJob>
  references: ProjectReference[]
  messages: Message[]
  agentRunning: boolean
  selectedByPage: Record<string, string[]>
  viewsByPage: Record<string, CanvasView>
  completedPageIds: string[]
  chatRefIds: string[]
  toasts: Toast[]
  draft: Draft | null
  histories: Record<string, HistoryStack>
  capabilities: ImageCapabilities | null
  capabilitiesError: string | null
  imageSizeError: string | null
  composerDrafts: Record<string, ComposerDraft>
  annotationDraft: PendingAnnotation | null
  setAnnotationDraft: (draft: PendingAnnotation | null) => void
  load: (pid: string) => Promise<void>
  updateImageSettings: (patch: Partial<ImageSettings>) => Promise<ImageSettings | null>
  setImageSizeError: (message: string | null) => void
  setComposerText: (text: string) => void
  setComposerCount: (n: number) => void
  setGenerationMode: (mode: GenerationMode) => void
  setChatRefs: (assetIds: string[]) => void
  reuseItem: (item: CanvasItem) => Promise<boolean>
  connect: (pid: string) => void
  disconnect: () => void
  switchPage: (pageId: string) => Promise<void>
  createPage: () => Promise<void>
  renamePage: (pageId: string, name: string) => Promise<void>
  deletePage: (pageId: string) => Promise<void>
  upsertItem: (item: CanvasItem) => void
  setItems: (pageId: string, items: CanvasItem[]) => void
  removeItem: (id: string, pageId?: string) => void
  setSelection: (ids: string[], pageId?: string) => void
  setView: (pageId: string, update: CanvasView | ((view: CanvasView) => CanvasView)) => void
  addChatRef: (assetId: string) => void
  addAssetToConversation: (projectId: string, assetId: string) => Promise<void>
  removeChatRef: (assetId: string) => void
  setDraft: (draft: Draft | null) => void
  loadReferences: () => Promise<void>
  upsertReference: (reference: ProjectReference) => void
  removeReference: (id: string) => void
  toast: (text: string, type?: 'error' | 'success') => void
  dismissToast: (id: number) => void
  setAgentRunning: (running: boolean) => void
  record: (label: string, changes: { id: string; before: CanvasItem | null; after: CanvasItem | null }[]) => void
  undo: (pageId?: string) => Promise<void>
  redo: (pageId?: string) => Promise<void>
}

function readViews(pid: string): Record<string, CanvasView> {
  try {
    return JSON.parse(localStorage.getItem(`mylovart:views:${pid}`) || '{}')
  } catch {
    return {}
  }
}

function readComposerDraft(pid: string): ComposerDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(`mylovart:composer-draft:v1:${pid}`) || 'null')
    if (value?.version !== 1 || typeof value.prompt !== 'string' || !['agent', 'image'].includes(value.mode)) return null
    return { mode: value.mode, prompt: value.prompt, n: Math.max(1, Math.min(4, Number(value.n) || 1)) }
  } catch {
    return null
  }
}

function saveComposerDraft(pid: string, draft: ComposerDraft) {
  try {
    localStorage.setItem(`mylovart:composer-draft:v1:${pid}`, JSON.stringify({ version: 1, ...draft }))
  } catch {}
}

function sortedItems(items: CanvasItem[]) {
  return [...items].sort((a, b) => (a.z - b.z) || (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id))
}

export function defaultImageSettings(capabilities: ImageCapabilities | null): ImageSettings {
  const modelId = capabilities?.default_model || ''
  const model = capabilities?.models[modelId]
  const profile = model ? profileFor(capabilities, modelId) : null
  return {
    model: modelId,
    quality: model?.default_quality || 'auto',
    complexity: model?.api_default_complexity || null,
    ratio: '1:1',
    size: profile?.ratios['1:1']?.[0] || 'auto',
  }
}

export const useStore = create<AppState>((set, get) => ({
  project: null,
  pages: [],
  activePageId: null,
  itemsByPage: {},
  jobs: {},
  references: [],
  messages: [],
  agentRunning: false,
  selectedByPage: {},
  viewsByPage: {},
  completedPageIds: [],
  chatRefIds: [],
  toasts: [],
  draft: null,
  histories: {},
  capabilities: null,
  capabilitiesError: null,
  imageSizeError: null,
  composerDrafts: {},
  annotationDraft: null,
  setAnnotationDraft: (annotationDraft) => set({ annotationDraft }),

  load: async (pid) => {
    const state = await api.getState(pid)
    let capabilities: ImageCapabilities | null = null
    let capabilitiesError: string | null = null
    try {
      capabilities = await api.getImageModels()
      if (!Object.keys(capabilities.models || {}).length) throw new Error('图像模型能力为空')
    } catch (error: any) {
      capabilitiesError = error?.message || '图像模型能力加载失败'
    }
    const fallback = defaultImageSettings(capabilities)
    set({
      project: { ...state.project, image_settings: state.project.image_settings || fallback },
      pages: state.pages,
      activePageId: state.active_page_id,
      itemsByPage: { [state.active_page_id]: state.items },
      jobs: Object.fromEntries(state.jobs.map((job) => [job.id, job])),
      references: state.references,
      messages: state.messages,
      agentRunning: state.agent_running,
      selectedByPage: {},
      viewsByPage: readViews(pid),
      completedPageIds: [],
      chatRefIds: [],
      draft: null,
      annotationDraft: null,
      histories: {},
      capabilities,
      capabilitiesError,
      imageSizeError: null,
      composerDrafts: {
        ...get().composerDrafts,
        [pid]: get().composerDrafts[pid] || readComposerDraft(pid) || { mode: 'agent', prompt: '', n: 1 },
      },
    })
  },

  connect: (pid) => {
    get().disconnect()
    eventSource = new EventSource(`/api/projects/${pid}/events`)
    const onItem = (event: MessageEvent) => {
      const item = JSON.parse(event.data) as CanvasItem
      if (item.status === 'failed' && item.payload?.origin === 'direct' && item.payload?.moderation && !item.payload?.tool) {
        const settings = get().project?.image_settings || EMPTY_IMAGE_SETTINGS
        set({
          draft: {
            x: item.x,
            y: item.y,
            width: item.width,
            height: item.height,
            page_id: item.page_id,
            ...settings,
            prompt: item.payload.prompt || '',
            model: item.payload.model || settings.model,
            size: item.payload.size || settings.size,
            ratio: item.payload.ratio || 'auto',
            quality: item.payload.quality || 'auto',
            complexity: item.payload.complexity ?? settings.complexity,
            n: item.payload.n || 1,
            reference_asset_ids: item.payload.reference_asset_ids || [],
          },
        })
        api.deleteItem(item.id).catch(() => {})
        return
      }
      get().upsertItem(item)
      if (item.status === 'ready' && item.asset_id && !get().references.some((ref) => ref.asset_id === item.asset_id)) {
        get().loadReferences().catch(() => {})
      }
    }
    eventSource.addEventListener('item.created', onItem)
    eventSource.addEventListener('item.updated', onItem)
    eventSource.addEventListener('item.deleted', (event) => {
      const data = JSON.parse(event.data)
      get().removeItem(data.id, data.page_id)
    })
    const onMessage = (event: MessageEvent) => {
      const msg = { ...(JSON.parse(event.data) as Message), _live: true }
      set((state) => ({
        messages: [...state.messages.filter((message) => message.id !== msg.id), msg].sort((a, b) => a.seq - b.seq),
      }))
    }
    eventSource.addEventListener('message.created', onMessage)
    eventSource.addEventListener('message.updated', onMessage)
    eventSource.addEventListener('job.updated', (event) => {
      const job = JSON.parse(event.data) as GenerationJob
      set((state) => ({
        jobs: { ...state.jobs, [job.id]: job },
        completedPageIds:
          (job.status === 'succeeded' || job.status === 'failed') && job.page_id !== state.activePageId
            ? Array.from(new Set([...state.completedPageIds, job.page_id]))
            : state.completedPageIds,
      }))
    })
    eventSource.addEventListener('page.deleted', (event) => {
      const data = JSON.parse(event.data)
      set((state) => {
        if (!state.pages.some((page) => page.id === data.id)) return {}
        const itemsByPage = { ...state.itemsByPage }
        delete itemsByPage[data.id]
        return {
          pages: state.pages.filter((page) => page.id !== data.id),
          activePageId: data.active_page_id,
          itemsByPage,
          draft: null,
        }
      })
    })
    eventSource.addEventListener('toast', (event) => {
      const data = JSON.parse(event.data)
      get().toast(data.text, data.type)
    })
    eventSource.addEventListener('agent.status', (event) => get().setAgentRunning(JSON.parse(event.data).running))
    eventSource.addEventListener('project.renamed', (event) => {
      const data = JSON.parse(event.data)
      set((state) => {
        const project = state.project
        if (!project || project.id !== data.id) return {}
        return { project: { ...project, name: data.name } }
      })
    })
  },

  disconnect: () => {
    eventSource?.close()
    eventSource = null
  },

  switchPage: async (pageId) => {
    const state = get()
    if (!state.project || !state.pages.some((page) => page.id === pageId)) return
    const pid = state.project.id
    set((current) => ({
      activePageId: pageId,
      project: current.project ? { ...current.project, active_page_id: pageId } : null,
      draft: null,
      completedPageIds: current.completedPageIds.filter((id) => id !== pageId),
    }))
    try {
      await api.setActivePage(pid, pageId)
      const result = await api.getPageItems(pid, pageId)
      get().setItems(pageId, result.items)
    } catch (error: any) {
      get().toast(error.message)
    }
  },

  createPage: async () => {
    const project = get().project
    if (!project) return
    try {
      const result = await api.createPage(project.id)
      set((state) => ({
        pages: [...state.pages, result.page],
        activePageId: result.active_page_id,
        project: state.project ? { ...state.project, active_page_id: result.active_page_id } : null,
        itemsByPage: { ...state.itemsByPage, [result.page.id]: [] },
        draft: null,
      }))
    } catch (error: any) {
      get().toast(error.message)
    }
  },

  renamePage: async (pageId, name) => {
    try {
      const page = await api.renamePage(pageId, name)
      set((state) => ({ pages: state.pages.map((item) => (item.id === pageId ? page : item)) }))
    } catch (error: any) {
      get().toast(error.message)
    }
  },

  deletePage: async (pageId) => {
    try {
      const result = await api.deletePage(pageId)
      set((state) => {
        const itemsByPage = { ...state.itemsByPage }
        const histories = { ...state.histories }
        const selectedByPage = { ...state.selectedByPage }
        const viewsByPage = { ...state.viewsByPage }
        delete itemsByPage[pageId]
        delete histories[pageId]
        delete selectedByPage[pageId]
        delete viewsByPage[pageId]
        return {
          pages: result.pages,
          activePageId: result.active_page_id,
          project: result.project,
          itemsByPage,
          histories,
          selectedByPage,
          viewsByPage,
          draft: null,
        }
      })
      const project = get().project
      if (project) {
        const items = await api.getPageItems(project.id, result.active_page_id)
        get().setItems(result.active_page_id, items.items)
      }
    } catch (error: any) {
      get().toast(error.message)
      throw error
    }
  },

  upsertItem: (item) =>
    set((state) => {
      const items = state.itemsByPage[item.page_id] || []
      const previous = items.find((existing) => existing.id === item.id)
      const completedPageIds =
        item.status === 'ready' && previous?.status === 'generating' && item.page_id !== state.activePageId
          ? Array.from(new Set([...state.completedPageIds, item.page_id]))
          : state.completedPageIds
      return {
        itemsByPage: {
          ...state.itemsByPage,
          [item.page_id]: sortedItems([...items.filter((existing) => existing.id !== item.id), item]),
        },
        pages: previous ? state.pages : state.pages.map((page) => page.id === item.page_id ? { ...page, item_count: page.item_count + 1 } : page),
        completedPageIds,
      }
    }),

  setItems: (pageId, items) =>
    set((state) => ({
      itemsByPage: { ...state.itemsByPage, [pageId]: sortedItems(items) },
      pages: state.pages.map((page) => page.id === pageId ? { ...page, item_count: items.length } : page),
      selectedByPage: {
        ...state.selectedByPage,
        [pageId]: expandSelectionForGroups(items, state.selectedByPage[pageId] || []),
      },
    })),

  removeItem: (id, pageId) =>
    set((state) => {
      const targetPage = pageId || Object.keys(state.itemsByPage).find((key) => state.itemsByPage[key].some((item) => item.id === id))
      if (!targetPage) return {}
      const removed = state.itemsByPage[targetPage].some((item) => item.id === id)
      return {
        itemsByPage: { ...state.itemsByPage, [targetPage]: state.itemsByPage[targetPage].filter((item) => item.id !== id) },
        pages: removed ? state.pages.map((page) => page.id === targetPage ? { ...page, item_count: Math.max(0, page.item_count - 1) } : page) : state.pages,
        selectedByPage: {
          ...state.selectedByPage,
          [targetPage]: (state.selectedByPage[targetPage] || []).filter((selectedId) => selectedId !== id),
        },
      }
    }),

  setSelection: (ids, pageId) => {
    const target = pageId || get().activePageId
    if (target) set((state) => {
      const items = state.itemsByPage[target] || []
      const singleHidden = ids.length === 1 && items.some((item) => item.id === ids[0] && item.hidden)
      return {
        selectedByPage: {
          ...state.selectedByPage,
          [target]: singleHidden ? ids : expandSelectionForGroups(items, ids),
        },
      }
    })
  },

  setView: (pageId, update) => {
    const state = get()
    const current = state.viewsByPage[pageId] || { x: 40, y: 40, scale: 0.5 }
    const view = typeof update === 'function' ? update(current) : update
    const viewsByPage = { ...state.viewsByPage, [pageId]: view }
    set({ viewsByPage })
    if (state.project) {
      try {
        localStorage.setItem(`mylovart:views:${state.project.id}`, JSON.stringify(viewsByPage))
      } catch {}
    }
  },

  addChatRef: (assetId) => set((state) => (state.chatRefIds.includes(assetId) ? {} : { chatRefIds: [...state.chatRefIds, assetId] })),
  addAssetToConversation: async (projectId, assetId) => {
    if (get().project?.id !== projectId) return
    try {
      let reference = get().references.find((item) => item.asset_id === assetId)
      if (!reference) {
        const result = await api.referenceFromAsset(projectId, assetId)
        if (get().project?.id !== projectId) return
        reference = result.reference
        get().upsertReference(reference)
      }
      if (get().project?.id === projectId) {
        set((state) => ({ chatRefIds: mergeRefIds(state.chatRefIds, [assetId]) }))
      }
    } catch (error: any) {
      get().toast(error?.message || '加入参考失败，请重试')
      throw error
    }
  },
  removeChatRef: (assetId) => set((state) => ({ chatRefIds: state.chatRefIds.filter((id) => id !== assetId) })),
  setDraft: (draft) => set({ draft }),

  updateImageSettings: async (patch) => {
    const project = get().project
    if (!project) return null
    const pid = project.id
    const previous = project.image_settings || defaultImageSettings(get().capabilities)
    let next = { ...previous, ...patch }
    let qualityReset = false
    if (patch.model && patch.model !== previous.model && get().capabilities) {
      const derived = settingsForModel(previous, patch.model, get().capabilities!)
      next = derived.settings
      qualityReset = derived.qualityReset
    }
    if (patch.size) {
      const error = validateImageSize(next.size, profileFor(get().capabilities, next.model))
      if (error) {
        set({ imageSizeError: error })
        return null
      }
    }
    set((state) => ({
      project: state.project?.id === pid ? { ...state.project, image_settings: next } : state.project,
      imageSizeError: null,
    }))
    if (qualityReset) get().toast('该模型不支持原质量，已改为自动')
    const version = (imageSettingsRequestVersions.get(pid) || 0) + 1
    imageSettingsRequestVersions.set(pid, version)
    const isCurrent = () => imageSettingsRequestVersions.get(pid) === version
    const save = async (): Promise<ImageSettings | null> => {
      try {
        const response = await api.updateImageSettings(pid, next)
        if (isCurrent()) {
          if (response.quality_reset && !qualityReset) get().toast('该模型不支持原质量，已改为自动')
          set((state) => ({
            project: state.project?.id === pid ? { ...state.project, image_settings: response.image_settings } : state.project,
          }))
          return response.image_settings
        }
        return get().project?.id === pid ? get().project?.image_settings || next : next
      } catch (error: any) {
        if (!isCurrent()) return get().project?.id === pid ? get().project?.image_settings || next : next
        let serverSettings = previous
        try {
          serverSettings = (await api.getImageSettings(pid)).image_settings
        } catch {}
        if (isCurrent()) {
          set((state) => ({
            project: state.project?.id === pid ? { ...state.project, image_settings: serverSettings } : state.project,
          }))
        }
        get().toast(error?.message || '项目图像设置保存失败')
        return null
      }
    }
    const result = (imageSettingsSaveQueues.get(pid) || Promise.resolve()).then(save, save)
    imageSettingsSaveQueues.set(pid, result.then(() => undefined))
    return result
  },
  setImageSizeError: (imageSizeError) => set({ imageSizeError }),
  setComposerText: (prompt) => {
    const pid = get().project?.id
    if (!pid) return
    const current = get().composerDrafts[pid] || { mode: 'agent' as const, n: 1 }
    const draft = { ...current, prompt }
    saveComposerDraft(pid, draft)
    set((state) => ({ composerDrafts: { ...state.composerDrafts, [pid]: draft } }))
  },
  setComposerCount: (n) => {
    const pid = get().project?.id
    if (!pid) return
    const current = get().composerDrafts[pid] || { mode: 'agent' as const, prompt: '' }
    const draft = { ...current, n }
    saveComposerDraft(pid, draft)
    set((state) => ({ composerDrafts: { ...state.composerDrafts, [pid]: draft } }))
  },
  setGenerationMode: (mode) => {
    const pid = get().project?.id
    if (!pid) return
    const current = get().composerDrafts[pid] || { prompt: '', n: 1 }
    const draft = { ...current, mode }
    saveComposerDraft(pid, draft)
    set((state) => ({ composerDrafts: { ...state.composerDrafts, [pid]: draft } }))
  },
  setChatRefs: (chatRefIds) => set({ chatRefIds: Array.from(new Set(chatRefIds)) }),
  reuseItem: async (item) => {
    const project = get().project
    const asset = item.asset
    if (!project || !asset) return false
    const params = asset.params || {}
    const current = project.image_settings || defaultImageSettings(get().capabilities)
    const patch: Partial<ImageSettings> = {}
    if (typeof params.model === 'string' && get().capabilities?.models[params.model]) patch.model = params.model
    if (typeof (params.requested_quality ?? params.quality) === 'string') patch.quality = params.requested_quality ?? params.quality
    const requestedSize = params.requested_size ?? params.size
    if (typeof requestedSize === 'string') patch.size = requestedSize
    if (typeof params.ratio === 'string') patch.ratio = params.ratio
    if (Object.prototype.hasOwnProperty.call(params, 'complexity')) patch.complexity = params.complexity
    const settings = Object.keys(patch).length ? await get().updateImageSettings(patch) : current
    if (!settings) return false
    const pid = project.id
    const count = typeof params.n === 'number' ? Math.max(1, Math.min(4, params.n)) : 1
    saveComposerDraft(pid, { mode: 'image', prompt: asset.prompt || '', n: count })
    set((state) => ({
      composerDrafts: { ...state.composerDrafts, [pid]: { mode: 'image', prompt: asset.prompt || '', n: count } },
      chatRefIds: Array.from(new Set([
        ...(Array.isArray(params.reference_asset_ids) ? params.reference_asset_ids : asset.parent_asset_id ? [asset.parent_asset_id] : []),
      ])),
      draft: null,
    }))
    return !params.model || !requestedSize || !(params.requested_quality ?? params.quality)
  },

  loadReferences: async () => {
    const project = get().project
    if (!project) return
    const result = await api.getReferences(project.id)
    if (get().project?.id === project.id) set({ references: result.references })
  },
  upsertReference: (reference) =>
    set((state) => ({ references: [...state.references.filter((item) => item.id !== reference.id), reference] })),
  removeReference: (id) => set((state) => ({ references: state.references.filter((item) => item.id !== id) })),

  toast: (text, type = 'error') => {
    const id = toastSeq++
    set((state) => ({ toasts: [...state.toasts, { id, text, type }] }))
    setTimeout(() => get().dismissToast(id), 6000)
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
  setAgentRunning: (agentRunning) => set({ agentRunning }),

  record: (label, changes) => {
    const pageId = changes[0]?.before?.page_id || changes[0]?.after?.page_id || get().activePageId
    if (!pageId) return
    const histories = get().histories
    const history = histories[pageId] || new HistoryStack()
    history.push({ label, changes })
    set({ histories: { ...histories, [pageId]: history } })
  },

  undo: async (pageId) => {
    const target = pageId || get().activePageId
    if (!target) return
    try {
      const histories = get().histories
      const history = histories[target] || new HistoryStack()
      await history.undo()
      set({ histories: { ...histories, [target]: history } })
    } catch (error: any) {
      get().toast(error.message || '撤销失败')
    }
  },

  redo: async (pageId) => {
    const target = pageId || get().activePageId
    if (!target) return
    try {
      const histories = get().histories
      const history = histories[target] || new HistoryStack()
      await history.redo()
      set({ histories: { ...histories, [target]: history } })
    } catch (error: any) {
      get().toast(error.message || '重做失败')
    }
  },
}))
