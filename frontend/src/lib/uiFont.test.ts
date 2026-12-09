// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'
import { applyUiFontSize, normalizeUiFontSize, readUiFontSize, saveUiFontSize, UI_FONT_STORAGE_KEY } from './uiFont'

describe('三档界面字体', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) || null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      clear: () => values.clear(),
    } })
    document.documentElement.removeAttribute('data-ui-font')
    document.documentElement.style.fontSize = ''
  })

  it('14／16／18px 立即生效并持久化', () => {
    expect(saveUiFontSize('small')).toBe('small')
    expect(document.documentElement.style.fontSize).toBe('14px')
    expect(document.documentElement.dataset.uiFont).toBe('small')
    expect(readUiFontSize()).toBe('small')
    saveUiFontSize('large')
    expect(document.documentElement.style.fontSize).toBe('18px')
    expect(window.localStorage.getItem(UI_FONT_STORAGE_KEY)).toBe('large')
    saveUiFontSize('standard')
    expect(document.documentElement.style.fontSize).toBe('16px')
  })

  it('非法存储值和读取异常回退标准', () => {
    expect(normalizeUiFontSize('huge')).toBe('standard')
    expect(normalizeUiFontSize(null)).toBe('standard')
    expect(readUiFontSize({ getItem: () => 'broken' })).toBe('standard')
    expect(readUiFontSize({ getItem: () => { throw new Error('denied') } })).toBe('standard')
    expect(applyUiFontSize('invalid')).toBe('standard')
  })
})
