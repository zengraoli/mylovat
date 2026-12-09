import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HomePage from './HomePage'
import { api } from '@/api'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('react-router-dom', async (importOriginal) => ({ ...await importOriginal<typeof import('react-router-dom')>(), useNavigate: () => navigate }))
vi.mock('@/components/projects/ProjectsContext', () => ({ useProjects: () => ({ projects: [], creating: false, error: '', refresh: vi.fn(), createBlank: vi.fn() }) }))
vi.mock('@/api', () => ({ api: { createProject: vi.fn(), uploadFiles: vi.fn() } }))

const project = { id: 'p1', name: '未命名项目', active_page_id: 'page1', created_at: '', updated_at: '' }
function image(name: string, modified = 1) {
  const file = new File(['image'], name, { type: 'image/png', lastModified: modified })
  Object.defineProperty(file, 'size', { value: 5 })
  return file
}
function renderHome() {
  return render(<MemoryRouter><HomePage /></MemoryRouter>)
}
function fileInput(container: HTMLElement) {
  return container.querySelector('input[type="file"]') as HTMLInputElement
}

describe('首页首句参考图', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    let sequence = 0
    Object.assign(URL, {
      createObjectURL: vi.fn(() => `blob:reference-${++sequence}`),
      revokeObjectURL: vi.fn(),
    })
  })

  it('选择、去重、移除和卸载清理 object URL，创建前不上传', () => {
    const { container, unmount } = renderHome()
    const first = image('one.png')
    fireEvent.change(fileInput(container), { target: { files: [first, first] } })
    expect(api.uploadFiles).not.toHaveBeenCalled()
    expect(screen.getByAltText('one.png')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('重复图片已忽略')
    fireEvent.click(screen.getByLabelText('移除参考图 one.png'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:reference-1')
    fireEvent.drop(screen.getByTestId('home-reference-dropzone'), { dataTransfer: { files: [image('two.png'), new File(['x'], 'x.txt', { type: 'text/plain' })] } })
    expect(screen.getByAltText('two.png')).toBeTruthy()
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:reference-2')
  })

  it('创建后一次上传两张并按顺序传 initialRefIds', async () => {
    vi.mocked(api.createProject).mockResolvedValue(project)
    vi.mocked(api.uploadFiles).mockResolvedValue({ items: [{ asset_id: 'a1' }, { asset_id: 'a2' }] as any })
    const { container } = renderHome()
    const files = [image('one.png'), image('two.png')]
    fireEvent.change(fileInput(container), { target: { files } })
    fireEvent.change(screen.getByLabelText('首句设计需求'), { target: { value: '参考两张图做海报' } })
    expect(api.createProject).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/project/p1', { state: { initialPrompt: '参考两张图做海报', initialRefIds: ['a1', 'a2'], autoSend: true } }))
    expect(api.uploadFiles).toHaveBeenCalledWith('p1', files, 'page1')
  })

  it('上传失败不发送且保留内容，重试使用已有项目', async () => {
    vi.mocked(api.createProject).mockResolvedValue(project)
    vi.mocked(api.uploadFiles)
      .mockRejectedValueOnce(Object.assign(new Error('假上传失败'), { items: [], failedIndex: 0 }))
      .mockResolvedValueOnce({ items: [{ asset_id: 'a1' }] as any })
    const { container } = renderHome()
    fireEvent.change(fileInput(container), { target: { files: [image('one.png')] } })
    fireEvent.change(screen.getByLabelText('首句设计需求'), { target: { value: '保留首句' } })
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('项目已创建，首句需求尚未发送'))
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.getByLabelText('首句设计需求')).toHaveProperty('value', '保留首句')
    fireEvent.click(screen.getByRole('button', { name: '重试上传并发送' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.createProject).toHaveBeenCalledTimes(1)
    expect(api.uploadFiles).toHaveBeenCalledTimes(2)
  })
})
