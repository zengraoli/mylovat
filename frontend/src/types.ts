export type ImageQuality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type ImageComplexity = 'low' | 'medium' | 'high'
export type GenerationMode = 'agent' | 'image'

export interface ImageSettings {
  model: string
  quality: ImageQuality
  complexity: ImageComplexity | null
  ratio: string
  size: string
}

export interface ImageModel {
  label: string
  description: string
  status: 'active' | 'deprecated'
  qualities: ImageQuality[]
  default_quality: ImageQuality
  complexities: ImageComplexity[]
  api_default_complexity: ImageComplexity | null
  size_profile: string
  supports_generate: boolean
  supports_edit: boolean
  supports_transparent: boolean
  supports_markup: boolean
  transparent_preview?: boolean
}

export interface SizeProfile {
  multiple: number
  min_pixels: number
  max_pixels: number
  max_edge: number
  min_aspect: number
  max_aspect: number
  experimental_above: Record<string, [number, number]>
  ratios: Record<string, string[]>
}

export interface ImageCapabilities {
  version: number
  default_model: string
  quality_labels: Record<string, string>
  complexity_labels: Record<string, string>
  models: Record<string, ImageModel>
  size_profiles: Record<string, SizeProfile>
  max_count: number
}

export interface CostEstimate {
  estimable: boolean
  currency?: 'USD'
  min?: string
  max?: string
  output_tokens_min?: number
  output_tokens_max?: number
  basis: 'output_only'
  pricing_version: string
  source: string
}

export interface ActualCost {
  cost_usd: string | null
  credits: string | null
  cost_status: 'complete' | 'partial' | 'missing' | 'unpriced'
  pricing_version: string
  task_item_count: number
}

export interface AnnotationComment {
  number: number
  instruction: string
}

export interface AnnotationMetadata {
  id: string
  project_id: string
  page_id: string
  source_item_id: string
  source_asset_id: string
  comment_count: number
}

export interface PendingAnnotation {
  sourceItemId: string
  sourceAssetId: string
  markup: Blob
  comments: AnnotationComment[]
  annotationId?: string
}

export interface ImageUsage {
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  input_tokens_details?: Record<string, number>
  output_tokens_details?: Record<string, number>
}

export interface UsageCategory {
  key: 'image' | 'agent_text' | 'deepseek_tool' | 'total'
  label: string
  event_count: number
  input_tokens: number
  output_tokens: number
  cost_usd: string
  credits: string
  partial_count: number
  unpriced_count: number
}

export interface UsageSummary {
  mode: 'record_only'
  pricing_version: string
  credit_usd: string
  categories: UsageCategory[]
  total: UsageCategory
}

export interface Project {
  id: string
  name: string
  active_page_id: string
  image_settings?: ImageSettings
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
  hidden: boolean
  locked: boolean
  status: ItemStatus
  error: string | null
  payload: {
    prompt?: string
    model?: string
    size?: string
    ratio?: string
    quality?: ImageQuality
    complexity?: ImageComplexity | null
    n?: number
    reference_asset_ids?: string[]
    reference_notes?: Record<string, string>
    estimated_seconds?: number
    moderation?: boolean
    origin?: 'direct' | 'agent'
    tool?: 'quick' | 'expand' | 'remove_bg' | 'erase' | 'region_edit' | 'markup_edit' | 'enhance_model'
    annotation_id?: string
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
    image_settings?: ImageSettings
    annotation_id?: string
    annotation?: AnnotationMetadata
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

export interface GenerateSettings extends ImageSettings {
  prompt: string
  n: number
  reference_asset_ids: string[]
}

export interface CanvasView {
  x: number
  y: number
  scale: number
}

export interface ComposerDraft {
  mode: GenerationMode
  prompt: string
  n: number
}
