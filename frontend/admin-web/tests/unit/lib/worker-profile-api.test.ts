// @vitest-environment jsdom
// case_ids: HR-001
import { describe, it, expect, vi } from 'vitest'

const put = vi.fn(() => Promise.resolve({ data: { success: true } }))
vi.mock('@/lib/request', () => ({ default: { put: (...a: unknown[]) => put(...a) } }))

import { updateWorkerName } from '@/lib/worker-profile-api'

describe('工人改姓名客户端（issue #9911）', () => {
  it('打 PUT /api/admin/workers/{id}/name，body 只有 name', async () => {
    await updateWorkerName('worker-1', '张三')
    expect(put).toHaveBeenCalledWith('/api/admin/workers/worker-1/name', { name: '张三' })
  })
})
