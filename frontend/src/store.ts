import { create } from 'zustand'
import { api } from './api'
import { HistoryStack } from './history'
import type { CanvasItem, GenerateSettings, Message, Project, Toast } from './types'

export interface Draft extends GenerateSettings {
  x: number
  y: number
  width: number
  height: number
}

let eventSource: EventSource | null = null
let toastSeq = 1

interface AppState {
  project: Project | null
  items: CanvasItem[]
  messages: Message[]
  agentRunning: boolean
  selectedIds: string[]
  chatRefIds: string[]
  toasts: Toast[]
  draft: Draft | null
  history: HistoryStack
  load: (pid: string) => Promise<void>
  connect: (pid: string) => void
  disconnect: () => void
  upsertItem: (item: CanvasItem) => void
  removeItem: (id: string) => void
  setSelection: (ids: string[]) => void
  addChatRef: (assetId: string) => void
  removeChatRef: (assetId: string) => void
  setDraft: (draft: Draft | null) => void
  toast: (text: string, type?: 'error' | 'success') => void
  dismissToast: (id: number) => void
  setAgentRunning: (running: boolean) => void
  record: (label: string, changes: { id: string; before: CanvasItem | null; after: CanvasItem | null }[]) => void
  undo: () => Promise<void>
  redo: () => Promise<void>
}

export const useStore = create<AppState>((set, get) => ({
  project: null,
  items: [],
  messages: [],
  agentRunning: false,
  selectedIds: [],
  chatRefIds: [],
  toasts: [],
  draft: null,
  history: new HistoryStack(),

  load: async (pid) => {
    const state = await api.getState(pid)
    set({
      project: state.project,
      items: state.items,
      messages: state.messages,
      agentRunning: state.agent_running,
      selectedIds: [],
      chatRefIds: [],
      draft: null,
      history: new HistoryStack(),
    })
  },

  connect: (pid) => {
    get().disconnect()
    eventSource = new EventSource(`/api/projects/${pid}/events`)
    const onItem = (e: MessageEvent) => {
      const item = JSON.parse(e.data) as CanvasItem
      // 直接出图被内容政策拒绝：占位框恢复成可编辑状态，提示词保留
      if (item.status === 'failed' && item.payload?.origin === 'direct' && item.payload?.moderation) {
        set({
          draft: {
            x: item.x,
            y: item.y,
            width: item.width,
            height: item.height,
            prompt: item.payload.prompt || '',
            ratio: item.payload.ratio || 'auto',
            quality: item.payload.quality || 'auto',
            n: 1,
            reference_asset_ids: item.payload.reference_asset_ids || [],
          },
        })
        api.deleteItem(item.id).catch(() => {})
        return
      }
      get().upsertItem(item)
    }
    eventSource.addEventListener('item.created', onItem)
    eventSource.addEventListener('item.updated', onItem)
    eventSource.addEventListener('item.deleted', (e) => get().removeItem(JSON.parse(e.data).id))
    const onMessage = (e: MessageEvent) => {
      const msg = JSON.parse(e.data) as Message
      set((s) => {
        const rest = s.messages.filter((m) => m.id !== msg.id)
        return { messages: [...rest, msg].sort((a, b) => a.seq - b.seq) }
      })
    }
    eventSource.addEventListener('message.created', onMessage)
    eventSource.addEventListener('message.updated', onMessage)
    eventSource.addEventListener('toast', (e) => {
      const data = JSON.parse(e.data)
      get().toast(data.text, data.type)
    })
    eventSource.addEventListener('agent.status', (e) => {
      get().setAgentRunning(JSON.parse(e.data).running)
    })
    eventSource.addEventListener('project.renamed', (e) => {
      const data = JSON.parse(e.data)
      set((s) => (s.project && s.project.id === data.id ? { project: { ...s.project, name: data.name } } : {}))
    })
  },

  disconnect: () => {
    eventSource?.close()
    eventSource = null
  },

  upsertItem: (item) =>
    set((s) => {
      const rest = s.items.filter((i) => i.id !== item.id)
      return { items: [...rest, item].sort((a, b) => a.z - b.z) }
    }),

  removeItem: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id), selectedIds: s.selectedIds.filter((i) => i !== id) })),

  setSelection: (ids) => set({ selectedIds: ids }),

  addChatRef: (assetId) => set((s) => (s.chatRefIds.includes(assetId) ? {} : { chatRefIds: [...s.chatRefIds, assetId] })),
  removeChatRef: (assetId) => set((s) => ({ chatRefIds: s.chatRefIds.filter((id) => id !== assetId) })),

  setDraft: (draft) => set({ draft }),

  toast: (text, type = 'error') => {
    const id = toastSeq++
    set((s) => ({ toasts: [...s.toasts, { id, text, type }] }))
    setTimeout(() => get().dismissToast(id), 6000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setAgentRunning: (running) => set({ agentRunning: running }),

  record: (label, changes) => {
    get().history.push({ label, changes })
    set({})
  },

  undo: async () => {
    try {
      await get().history.undo()
      set({})
    } catch (e: any) {
      get().toast(e.message || '撤销失败')
    }
  },
  redo: async () => {
    try {
      await get().history.redo()
      set({})
    } catch (e: any) {
      get().toast(e.message || '重做失败')
    }
  },
}))
