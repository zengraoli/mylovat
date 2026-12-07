export interface Project {
  id: string
  name: string
  active_page_id: string
  page_count?: number
  reference_count?: number
  thumbnail_url?: string | null
  created_at: string
  updated_at: string
}

export interface CanvasPage {
  id: string
  project_id: string
  name: string
  position: number
  item_count: number
  created_at: string
  updated_at: string
}

export interface Asset {
  id: string
  name: string
  width: number
  height: number
  source: string
  prompt: string | null
  params: Record<string, any>
  parent_asset_id: string | null
  url: string
  download_url: string
  created_at: string
}

export type ItemStatus = 'ready' | 'generating' | 'failed'
export type ReferenceOrigin = 'uploaded' | 'generated' | 'edited'

export interface ProjectReference {
  id: string
  project_id: string
  asset_id: string
  name: string
  note: string
  origin: ReferenceOrigin
  created_at: string
  updated_at: string
  asset: Asset
}

export interface GenerationJob {
  id: string
  project_id: string
  page_id: string
  kind: 'generate' | 'edit'
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  item_ids: string[]
  error: string | null
  estimated_seconds: number | null
  started_at: string | null
  created_at: string
  updated_at: string
}

export interface CanvasItem {
  id: string
  project_id: string
  page_id: string
  asset_id: string | null
  name: string
  x: number
  y: number
  width: number
  height: number
  z: number
  group_id: string | null
  status: ItemStatus
  error: string | null
  payload: {
    prompt?: string
    ratio?: string
    quality?: string
    n?: number
    reference_asset_ids?: string[]
    reference_notes?: Record<string, string>
    estimated_seconds?: number
    moderation?: boolean
    origin?: 'direct' | 'agent'
    tool?: 'quick' | 'expand' | 'remove_bg' | 'erase'
    instruction?: string
    source_item_id?: string
    blur_asset_id?: string
    mask_filename?: string
  }
  asset?: Asset
  created_at?: string
}

export interface Source {
  title: string
  url: string
  site: string
}

export interface Question {
  question: string
  options: string[]
}

export interface Message {
  id: string
  project_id: string
  seq: number
  role: 'user' | 'assistant'
  kind: 'text' | 'process' | 'questions' | 'sample' | 'rejection' | 'error'
  content: {
    text?: string
    refs?: string[]
    pkind?: 'thinking' | 'search' | 'generate'
    status?: 'running' | 'done' | 'failed' | 'waiting' | 'answered' | 'accepted'
    summary?: string
    sources?: Source[]
    item_ids?: string[]
    asset_ids?: string[]
    questions?: Question[]
    answers?: { question: string; answer: string }[]
    skipped?: boolean
    assumptions?: string[]
    prompt?: string
  }
  created_at: string
  _live?: boolean
}

export interface Toast {
  id: number
  type: 'error' | 'success'
  text: string
}

export interface GenerateSettings {
  prompt: string
  ratio: string
  quality: string
  n: number
  reference_asset_ids: string[]
}

export interface CanvasView {
  x: number
  y: number
  scale: number
}

export const RATIOS = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', 'auto']
export const QUALITIES = [
  { value: 'auto', label: '自动' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
]
