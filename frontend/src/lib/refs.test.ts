import { describe, expect, it } from 'vitest'
import { mergeRefIds } from './refs'

describe('mergeRefIds', () => {
  it('一次合并多张新参考图，不互相覆盖', () => {
    expect(mergeRefIds(['a'], ['b', 'c'])).toEqual(['a', 'b', 'c'])
  })

  it('保留已有参考图并去重', () => {
    expect(mergeRefIds(['a', 'b'], ['b', 'c', 'c'])).toEqual(['a', 'b', 'c'])
  })

  it('不修改原数组', () => {
    const current = ['a']
    mergeRefIds(current, ['b'])
    expect(current).toEqual(['a'])
  })
})
