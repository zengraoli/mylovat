import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ImageSettingsControls from '@/components/ImageSettingsControls'
import { TEST_CAPABILITIES, TEST_SETTINGS } from '@/test/fixtures'
import { defaultEnhanceTarget, placeholderDimensions, ratioKeyForSize, settingsForModel, validateImageSize } from './imageSettings'

describe('v0.4 模型与尺寸工具', () => {
  it('21 个预设全部合法，比例和占位框由 size 推导', () => {
    const profile = TEST_CAPABILITIES.size_profiles.flexible_v1
    const sizes = Object.entries(profile.ratios).flatMap(([ratio, values]) => values.map((size) => ({ ratio, size })))
    expect(sizes).toHaveLength(21)
    for (const { ratio, size } of sizes) {
      expect(validateImageSize(size, profile)).toBeNull()
      expect(ratioKeyForSize(size, profile)).toBe(ratio)
    }
    expect(placeholderDimensions('1536x864')).toEqual([1536, 864])
    expect(placeholderDimensions('auto')).toEqual([1024, 1024])
    expect(ratioKeyForSize('1536x864', profile)).toBe('custom')
  })

  it('非法格式和约束分别给出中文原因', () => {
    const profile = TEST_CAPABILITIES.size_profiles.flexible_v1
    expect(validateImageSize('1000x1000', profile)).toContain('16')
    expect(validateImageSize('768x768', profile)).toContain('655')
    expect(validateImageSize('2896x2896', profile)).toContain('8,294,400')
    expect(validateImageSize('4096x1024', profile)).toContain('3840')
    expect(validateImageSize('3072x1008', profile)).toContain('1:3')
    expect(validateImageSize(' 1024x1024', profile)).toContain('格式')
  })

  it('切到 GPT Image 2 时不支持的质量回退 auto，复杂度清空', () => {
    const result = settingsForModel({ ...TEST_SETTINGS, quality: 'max', complexity: 'medium' }, 'gpt-image-2', TEST_CAPABILITIES)
    expect(result.qualityReset).toBe(true)
    expect(result.settings.quality).toBe('auto')
    expect(result.settings.complexity).toBeNull()
    expect(result.settings.size).toBe(TEST_SETTINGS.size)
  })

  it('模型高清默认 2 倍，超限时只提供合法候选并明确提示', () => {
    expect(defaultEnhanceTarget(1024, 1024, TEST_SETTINGS, TEST_CAPABILITIES)).toEqual({ size: '2048x2048', notice: null })
    const limited = defaultEnhanceTarget(2880, 2880, TEST_SETTINGS, TEST_CAPABILITIES)
    expect(limited.size).toBe('2880x2880')
    expect(validateImageSize(limited.size, TEST_CAPABILITIES.size_profiles.flexible_v1)).toBeNull()
    expect(limited.notice).toContain('超出限制')
  })

  it('自定义输入保留编辑文本，合法后同步 size，非法时禁止提交', () => {
    const onChange = vi.fn()
    const onSizeError = vi.fn()
    render(<ImageSettingsControls settings={{ ...TEST_SETTINGS, size: '1536x864', ratio: 'custom' }} capabilities={TEST_CAPABILITIES} onChange={onChange} onSizeError={onSizeError} />)
    const width = screen.getByLabelText('自定义宽')
    fireEvent.change(width, { target: { value: '1' } })
    expect((width as HTMLInputElement).value).toBe('1')
    expect(onChange).not.toHaveBeenCalled()
    expect(onSizeError).toHaveBeenCalledWith(expect.stringContaining('16'))
    fireEvent.change(width, { target: { value: '1536' } })
    expect(onChange).toHaveBeenCalledWith({ size: '1536x864', ratio: 'custom' })
    expect(onSizeError).toHaveBeenLastCalledWith(null)
  })

  it('比例预设同步第一档尺寸，可再选明确像素档位', () => {
    const onChange = vi.fn()
    render(<ImageSettingsControls settings={TEST_SETTINGS} capabilities={TEST_CAPABILITIES} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('生成比例'), { target: { value: '16:9' } })
    expect(onChange).toHaveBeenCalledWith({ ratio: '16:9', size: '1792x1008' })
    fireEvent.change(screen.getByLabelText('生成比例'), { target: { value: 'custom' } })
    expect(screen.getByLabelText('自定义宽')).toBeTruthy()
  })
})
