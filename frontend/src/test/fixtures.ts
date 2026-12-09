import type { ImageCapabilities, ImageModel, ImageSettings, Project } from '@/types'

const qualities26 = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const qualities2 = ['auto', 'low', 'medium', 'high'] as const

function model(label: string, generation: '2.6' | '2.5' | '2'): ImageModel {
  return {
    label,
    description: label,
    status: generation === '2' ? 'deprecated' : 'active',
    qualities: [...(generation === '2' ? qualities2 : qualities26)],
    default_quality: 'auto',
    complexities: generation === '2.6' ? ['low', 'medium', 'high'] : [],
    api_default_complexity: generation === '2.6' ? 'high' : null,
    size_profile: 'flexible_v1',
    supports_generate: true,
    supports_edit: true,
    supports_transparent: true,
    supports_markup: generation !== '2',
  }
}

export const TEST_CAPABILITIES: ImageCapabilities = {
  version: 1,
  default_model: 'gpt-image-2.6-sunburst',
  quality_labels: { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '超高', max: '极高' },
  complexity_labels: { low: '低', medium: '中', high: '高' },
  models: {
    'gpt-image-2.6-sunburst': model('GPT Image 2.6 Sunburst', '2.6'),
    'gpt-image-2.6-flare': model('GPT Image 2.6 Flare', '2.6'),
    'gpt-image-2.5-sunburst': model('GPT Image 2.5 Sunburst', '2.5'),
    'gpt-image-2.5-flare': model('GPT Image 2.5 Flare', '2.5'),
    'gpt-image-2': model('GPT Image 2', '2'),
  },
  size_profiles: {
    flexible_v1: {
      multiple: 16,
      min_pixels: 655360,
      max_pixels: 8294400,
      max_edge: 3840,
      min_aspect: 1 / 3,
      max_aspect: 3,
      experimental_above: { 'gpt-image-2.5-sunburst': [2560, 1440], 'gpt-image-2.5-flare': [2560, 1440] },
      ratios: {
        '1:1': ['1024x1024', '2048x2048', '2880x2880'],
        '3:2': ['1536x1024', '2304x1536', '3456x2304'],
        '2:3': ['1024x1536', '1536x2304', '2304x3456'],
        '4:3': ['1536x1152', '2304x1728', '3200x2400'],
        '3:4': ['1152x1536', '1728x2304', '2400x3200'],
        '16:9': ['1792x1008', '2560x1440', '3840x2160'],
        '9:16': ['1008x1792', '1440x2560', '2160x3840'],
      },
    },
  },
  max_count: 4,
}

export const TEST_SETTINGS: ImageSettings = {
  model: 'gpt-image-2.6-sunburst', quality: 'auto', complexity: 'high', ratio: '1:1', size: '1024x1024',
}

export const TEST_PROJECT: Project = {
  id: 'p1', name: '项目', active_page_id: 'page1', image_settings: TEST_SETTINGS,
  created_at: '2026-01-01', updated_at: '2026-01-01',
}
