// case_ids: ST-022, ST-023, ST-027
/**
 * 打印站接口面 —— `frontend/admin-web/src/lib/api-print-stations.ts`（issue #9871）。
 *
 * 为什么单独一个模块：`src/lib/api.ts` 在 `loc_freeze_ledger.json` 的**冻结面**里（只许缩短），
 * 打印站这 59 行塞进去会让它 2362 → 2421 ⇒ `test_loc_ratchet` 判红。
 *
 * 判据（都能红）：
 * 1. **每个方法打本系统端点**：五个方法分别命中 `/api/admin/print-stations[...]`；
 *    出现任何外部域名 ⇒ 红（前端不直连打印机/第三方）；
 * 2. **撤销走 DELETE 带 id**：`revoke(7)` 必须是 `delete('/api/admin/print-stations/7')`
 *    （拼错成 POST/无 id ⇒ 红）；
 * 3. **下发打印只发这一次 POST**：`createJob` 把 body 原样交给 `/jobs`，且**不**顺手发别的请求
 *    （不排队、不重试 —— 服务端判离线就是离线）；
 * 4. **配对码端点**：`createPairCode()` 打 `/pair-codes`（POST、无 body）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const get = vi.fn()
const post = vi.fn()
const del = vi.fn()

vi.mock('@/lib/request', () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    delete: (...a: unknown[]) => del(...a),
  },
}))

import { printStationApi } from '@/lib/api-print-stations'

const PREFIX = '/api/admin/print-stations'

describe('printStationApi（issue #9871）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('列表 / 任务列表都打本系统端点', () => {
    printStationApi.list()
    expect(get).toHaveBeenCalledWith(PREFIX)

    printStationApi.listJobs({ stationId: 3, limit: 20 })
    expect(get).toHaveBeenCalledWith(`${PREFIX}/jobs`, { params: { stationId: 3, limit: 20 } })

    for (const call of get.mock.calls) {
      expect(String(call[0])).toMatch(/^\/api\/admin\/print-stations/)
    }
  })

  it('撤销走 DELETE 且带 id（不是 POST、不是无 id）', () => {
    printStationApi.revoke(7)
    expect(del).toHaveBeenCalledTimes(1)
    expect(del).toHaveBeenCalledWith(`${PREFIX}/7`)
    expect(post).not.toHaveBeenCalled()
  })

  it('配对码是 POST /pair-codes（无 body）', () => {
    printStationApi.createPairCode()
    expect(post).toHaveBeenCalledWith(`${PREFIX}/pair-codes`)
  })

  it('站点默认出纸：GET /api/admin/print-stations/team/{id}/defaults（员工只读面）', () => {
    printStationApi.teamDefaults(30)
    expect(get).toHaveBeenCalledWith('/api/admin/print-stations/team/30/defaults')
  })

  it('下发打印：body 原样交给 /jobs，且只发这一次请求（不排队不重试）', () => {
    const body = {
      stationId: 3,
      printerName: 'XP-80C',
      docTarget: 'labels' as const,
      orderId: 'order-1',
      mediaId: 'label-50x140',
    }
    printStationApi.createJob(body)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(`${PREFIX}/jobs`, body)
    expect(get).not.toHaveBeenCalled()
  })
})
