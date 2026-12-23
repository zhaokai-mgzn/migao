// case_ids: UI-040
/**
 * 发货人员工候选 hook（issue #10388）：只把员工档案当候选，不把读失败冒充成「只有这几个员工」。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

const mockGetEmployees = vi.fn()
const mockHasPermission = vi.fn()

vi.mock('@/lib/permission', () => ({
  usePermission: () => ({ has: (...args: unknown[]) => mockHasPermission(...args) }),
}))

vi.mock('@/lib/api', () => ({
  employeeApi: {
    getEmployees: (...args: unknown[]) => mockGetEmployees(...args),
  },
}))

import { useEmployeeNameOptions } from '@/lib/use-employee-name-options'

describe('useEmployeeNameOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasPermission.mockReturnValue(true)
  })

  it('读取在用员工：去空白、去重、排序，只取姓名', async () => {
    mockGetEmployees.mockResolvedValue({
      data: { data: { items: [{ name: ' 王五 ' }, { name: '李四' }, { name: '李四' }, { name: '' }] } },
    })
    const { result } = renderHook(() => useEmployeeNameOptions())

    await waitFor(() => expect(result.current.names).toHaveLength(2))
    expect(mockGetEmployees).toHaveBeenCalledWith({ page: 1, size: 200, status: 'active' })
    expect(result.current.names).toEqual(expect.arrayContaining(['王五', '李四']))
    expect(result.current.failed).toBe(false)
  })

  it('读取失败 ⇒ failed=true（不把读失败当成「没有员工」）', async () => {
    mockGetEmployees.mockRejectedValue(new Error('403'))
    const { result } = renderHook(() => useEmployeeNameOptions())

    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.names).toEqual([])
  })

  it('关闭时零请求（不打扰无发货场景的页面）', () => {
    renderHook(() => useEmployeeNameOptions(false))
    expect(mockGetEmployees).not.toHaveBeenCalled()
  })

  it('没有 employee:view 权限 ⇒ 不发请求（不让 403 拦截器在发货页弹无权限提示）', () => {
    mockHasPermission.mockReturnValue(false)
    renderHook(() => useEmployeeNameOptions())
    expect(mockGetEmployees).not.toHaveBeenCalled()
  })
})
