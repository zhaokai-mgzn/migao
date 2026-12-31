// case_ids: ST-001, ST-003, UI-243
// @vitest-environment jsdom
/**
 * 企业信息 · 单据抬头管理（issue #10373）：
 * 列表 / 新增 / 编辑 / 设为默认 / 删除（二次确认）/ 读失败重试 / 删最后一条的护栏。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

const api = vi.hoisted(() => ({
  listManage: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/lib/api-doc-headers', () => ({
  docHeaderApi: {
    list: vi.fn(),
    listManage: (...a: unknown[]) => api.listManage(...a),
    create: (...a: unknown[]) => api.create(...a),
    update: (...a: unknown[]) => api.update(...a),
    remove: (...a: unknown[]) => api.remove(...a),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import DocHeadersPanel from '@/components/settings/DocHeadersPanel'

const twoHeaders = [
  { id: 1, companyName: '总店', address: '杭州西湖', phone: '0571-1', isDefault: true },
  { id: 2, companyName: '分店', address: null, phone: null, isDefault: false },
]

describe('DocHeadersPanel（issue #10373）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listManage.mockResolvedValue({ data: { data: twoHeaders } })
    api.create.mockResolvedValue({ data: { data: twoHeaders[1] } })
    api.update.mockResolvedValue({ data: { data: twoHeaders[1] } })
    api.remove.mockResolvedValue({ data: { data: null } })
  })
  afterEach(() => cleanup())

  it('单据信息标题 / 新增信息按钮 / 表单标签为单据抬头（issue #10954）', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    await screen.findByTestId('doc-header-row-1')
    expect(screen.getByTestId('doc-headers-panel')).toHaveTextContent('单据信息')
    expect(screen.getByTestId('doc-headers-panel')).not.toHaveTextContent('新增抬头')
    expect(screen.getByTestId('doc-header-add')).toHaveTextContent('新增信息')
    fireEvent.click(screen.getByTestId('doc-header-add'))
    const form = screen.getByTestId('doc-header-form')
    expect(form).toHaveTextContent('单据抬头')
    expect(form).not.toHaveTextContent('企业名称')
    expect(screen.getByLabelText('单据抬头')).toBeInTheDocument()
  })

  it('展示全部抬头：默认标记 + 地址 / 电话（缺值不印）', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    expect(await screen.findByTestId('doc-header-row-1')).toHaveTextContent('总店')
    expect(screen.getByTestId('doc-header-default-badge-1')).toHaveTextContent('默认')
    expect(screen.getByTestId('doc-header-row-1')).toHaveTextContent('地址：杭州西湖')
    expect(screen.getByTestId('doc-header-row-1')).toHaveTextContent('电话：0571-1')
    const second = screen.getByTestId('doc-header-row-2')
    expect(second).not.toHaveTextContent('地址：')
    expect(second).not.toHaveTextContent('电话：')
    expect(screen.queryByTestId('doc-header-default-1')).toBeNull()
  })

  it('新增：表单预填当前公司名称；保存调 create 并重读列表', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    await screen.findByTestId('doc-header-row-1')
    fireEvent.click(screen.getByTestId('doc-header-add'))
    expect((screen.getByTestId('doc-header-company-name') as HTMLInputElement).value).toBe('测试企业')
    fireEvent.change(screen.getByTestId('doc-header-company-name'), { target: { value: ' 新店 ' } })
    fireEvent.change(screen.getByTestId('doc-header-address'), { target: { value: '新地址' } })
    fireEvent.change(screen.getByTestId('doc-header-phone'), { target: { value: '13900000000' } })
    fireEvent.click(screen.getByTestId('doc-header-save'))
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        companyName: '新店',
        address: '新地址',
        phone: '13900000000',
      }),
    )
    await waitFor(() => expect(api.listManage).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('doc-header-form')).toBeNull()
  })

  it('企业名称空白不提交；编辑回填原值后更新', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    await screen.findByTestId('doc-header-row-1')
    fireEvent.click(screen.getByTestId('doc-header-edit-2'))
    expect((screen.getByTestId('doc-header-company-name') as HTMLInputElement).value).toBe('分店')
    fireEvent.change(screen.getByTestId('doc-header-company-name'), { target: { value: '   ' } })
    fireEvent.click(screen.getByTestId('doc-header-save'))
    expect(api.update).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('doc-header-company-name'), { target: { value: '分店二店' } })
    fireEvent.click(screen.getByTestId('doc-header-save'))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(2, { companyName: '分店二店', address: '', phone: '' }),
    )
  })

  it('设为默认：调 update 带 isDefault: true（并带上原字段）', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    await screen.findByTestId('doc-header-row-1')
    fireEvent.click(screen.getByTestId('doc-header-default-2'))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(2, {
        companyName: '分店',
        address: '',
        phone: '',
        isDefault: true,
      }),
    )
  })

  it('删除需二次确认；只剩一条时删除按钮禁用（至少保留一个抬头）', async () => {
    render(<DocHeadersPanel defaultCompanyName="测试企业" />)
    await screen.findByTestId('doc-header-row-1')
    fireEvent.click(screen.getByTestId('doc-header-delete-2'))
    expect(api.remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('doc-header-confirm-delete-2'))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(2))

    cleanup()
    api.listManage.mockResolvedValue({ data: { data: [twoHeaders[0]] } })
    render(<DocHeadersPanel />)
    await screen.findByTestId('doc-header-row-1')
    expect(screen.getByTestId('doc-header-delete-1')).toBeDisabled()
  })

  it('读失败 ⇒ 显式报错 + 重试（不画成「没有抬头」）', async () => {
    api.listManage.mockRejectedValueOnce(new Error('500'))
    render(<DocHeadersPanel />)
    expect(await screen.findByTestId('doc-header-retry')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('doc-header-retry'))
    await waitFor(() => expect(screen.getByTestId('doc-header-row-1')).toBeInTheDocument())
  })
})
