// case_ids: ST-001, ST-003
/**
 * 单据抬头接口面（issue #10373）—— 端点路径 / 方法必须与后端 `DocHeaderController` 一一对应：
 * 打印读面在 `/api/admin/doc-headers`（order 读码），管理读写在 `/api/admin/settings/doc-headers`（system:manage）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const get = vi.fn()
const post = vi.fn()
const put = vi.fn()
const del = vi.fn()

vi.mock('@/lib/request', () => ({
  default: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    delete: (...a: unknown[]) => del(...a),
  },
}))

import { docHeaderApi } from '@/lib/api-doc-headers'

const MANAGE = '/api/admin/settings/doc-headers'

describe('docHeaderApi（issue #10373）', () => {
  beforeEach(() => vi.clearAllMocks())

  it('打印面读 / 管理面读各打各的端点', () => {
    docHeaderApi.list()
    expect(get).toHaveBeenCalledWith('/api/admin/doc-headers')
    docHeaderApi.listManage()
    expect(get).toHaveBeenCalledWith(MANAGE)
  })

  it('写面：新增 POST / 更新 PUT 带 id / 删除 DELETE 带 id', () => {
    const body = { companyName: '分店', address: '杭州', phone: '13800138000' }
    docHeaderApi.create(body)
    expect(post).toHaveBeenCalledWith(MANAGE, body)

    docHeaderApi.update(7, { ...body, isDefault: true })
    expect(put).toHaveBeenCalledWith(`${MANAGE}/7`, { ...body, isDefault: true })

    docHeaderApi.remove(7)
    expect(del).toHaveBeenCalledWith(`${MANAGE}/7`)
  })

  it('所有调用都落在本系统 /api/admin 面（不直连外部域名）', () => {
    docHeaderApi.list()
    docHeaderApi.listManage()
    docHeaderApi.create({ companyName: 'A' })
    docHeaderApi.update(1, { companyName: 'A' })
    docHeaderApi.remove(1)
    const urls = [...get.mock.calls, ...post.mock.calls, ...put.mock.calls, ...del.mock.calls].map((c) =>
      String(c[0]),
    )
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url).toMatch(/^\/api\/admin\//)
  })
})
