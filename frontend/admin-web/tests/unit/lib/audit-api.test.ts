// case_ids: API-001
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 操作日志 API（issue #9631 / 安全基线 P1-3）。
 *
 * 只钉两件事，零网络：
 * 1. **端点路径与后端 `@GetMapping` 逐字一致** —— 路径写错时页面只会显示「读取失败」，
 *    而没有任何东西会告诉你是路径漂了；
 * 2. **筛选条件原样透传** —— 前端不许私吞筛选（尤其时间：后端对格式错要给 422，
 *    前端若静默丢掉，用户会读成「这段时间没有记录」）。
 */
const mockGet = vi.fn()

vi.mock('@/lib/request', () => ({ default: { get: (...args: unknown[]) => mockGet(...args) } }))

const emptyPage = { data: { success: true, data: { items: [], total: 0, page: 1, size: 20 } } }

describe('auditApi.getAuditLogs', () => {
  beforeEach(() => mockGet.mockReset())

  it('① 端点路径 = /api/admin/settings/audit-logs', async () => {
    mockGet.mockResolvedValue(emptyPage)
    const { auditApi } = await import('@/lib/audit-api')

    await auditApi.getAuditLogs({ page: 1, size: 20 })

    expect(mockGet).toHaveBeenCalledWith('/api/admin/settings/audit-logs', {
      params: { page: 1, size: 20 },
    })
  })

  it('② 筛选条件（动作 / 时间）原样透传，不吞', async () => {
    mockGet.mockResolvedValue(emptyPage)
    const { auditApi } = await import('@/lib/audit-api')

    await auditApi.getAuditLogs({ action: 'login_failed', start: '2026-12-05T00:00:00+08:00' })

    expect(mockGet).toHaveBeenCalledWith('/api/admin/settings/audit-logs', {
      params: { action: 'login_failed', start: '2026-12-05T00:00:00+08:00' },
    })
  })
})
