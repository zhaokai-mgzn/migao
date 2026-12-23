// case_ids: KF-059
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const { fetchImageMock } = vi.hoisted(() => ({ fetchImageMock: vi.fn() }))

vi.mock('@/lib/kf-media-api', () => ({
  kfMediaApi: { fetchImage: (...a: any[]) => fetchImageMock(...a) },
}))

import KfImageMessage from '@/components/kf/KfImageMessage'

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window.URL, 'createObjectURL', {
    value: vi.fn(() => 'blob:kf-image'),
    configurable: true,
  })
  Object.defineProperty(window.URL, 'revokeObjectURL', {
    value: vi.fn(),
    configurable: true,
  })
})

/**
 * 会话图片渲染（issue #9628）：媒体接口要鉴权 ⇒ 取 blob 再转 objectURL；
 * 三种终态都必须画出来（加载中 / 已过期 / 正常），**不允许空白**。
 */
describe('KfImageMessage', () => {
  it('取到 blob ⇒ 渲染 <img src=objectURL>', async () => {
    fetchImageMock.mockResolvedValue({ data: new Blob([new Uint8Array([1])], { type: 'image/png' }) })

    render(<KfImageMessage mediaKey="in/mid-1" />)

    // ⚠️ 不能缓存 `el`：从「加载中 span」切到「img」是**换元素**，旧引用永远是 SPAN（会一直重试到超时）
    await waitFor(() => {
      expect(screen.getByTestId('kf-image-message').tagName).toBe('IMG')
    })
    expect(screen.getByTestId('kf-image-message').getAttribute('src')).toBe('blob:kf-image')
    expect(fetchImageMock).toHaveBeenCalledWith('in/mid-1')
  })

  it('读取失败 ⇒ 说明「已过期或不可用」，不画空白', async () => {
    fetchImageMock.mockRejectedValue(new Error('404'))

    render(<KfImageMessage mediaKey="in/missing" />)

    await waitFor(() =>
      expect(screen.getByTestId('kf-image-message')).toHaveTextContent('图片已过期或不可用'),
    )
  })

  it('卸载时回收 objectURL（不泄漏）', async () => {
    fetchImageMock.mockResolvedValue({ data: new Blob([new Uint8Array([1])]) })
    const { unmount } = render(<KfImageMessage mediaKey="out/a.png" />)
    await screen.findByTestId('kf-image-message')

    unmount()

    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:kf-image')
  })
})
