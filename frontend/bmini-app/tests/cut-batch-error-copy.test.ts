// case_ids: BM-089
/**
 * 整单批量裁剪：失败文案的中文可行动口径（issue #10605 新发现 — 404 原样英文）
 *
 * 病灶：`/pages/worker/cut-batch/index?t=<失效/不匹配的短码>` 时请求层抛
 * `Request failed with status 404`，服务层把它当 `message` 原样上屏。
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 404 / 410 ⇒ 中文可行动文案（没找到这张加工单…），不是英文技术串 | 回落 `error.message` ⇒ 红 |
 * | ② | 其它有状态码失败且服务端无中文文案 ⇒ 中文兜底（不露 `Request failed with status …`） | 透传英文 ⇒ 红 |
 * | ③ | 服务端给了中文 error.message ⇒ 逐字优先（保留服务端真值） | 一律用兜底覆盖服务端文案 ⇒ 红 |
 * | ④ | 批量提交失败同口径（404 / 500 都不露英文） | 只在读面修 ⇒ 红 |
 */
jest.mock('@tarojs/taro', () => ({
  __esModule: true,
  default: { getStorageSync: jest.fn(() => ''), setStorageSync: jest.fn(), removeStorageSync: jest.fn() },
}))
jest.mock('../src/utils/request', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  del: jest.fn(),
}))
jest.mock('../src/utils/workerSession', () => ({
  workerSessionHeaders: () => ({}),
}))

import { get, post } from '../src/utils/request'
import {
  CUT_BATCH_NOT_FOUND_HINT,
  fetchCutBatch,
  reportCutBatch,
} from '../src/services/cutBatchService'

const mockGet = get as jest.MockedFunction<typeof get>
const mockPost = post as jest.MockedFunction<typeof post>

function httpError(statusCode: number, data: any = {}, message = `Request failed with status ${statusCode}`) {
  return Object.assign(new Error(message), { statusCode, data })
}

beforeEach(() => jest.clearAllMocks())

describe('整单批量裁剪失败文案（issue #10605）', () => {
  it('① 404 / 410 ⇒ 中文可行动文案，不是 Request failed with status 404', async () => {
    mockGet.mockRejectedValue(httpError(404))
    const res = await fetchCutBatch('BADCODE')
    expect(res.success).toBe(false)
    expect(res.statusCode).toBe(404)
    expect(res.message).toBe(CUT_BATCH_NOT_FOUND_HINT)
    expect(res.message).toContain('没找到这张加工单')
    expect(res.message).not.toMatch(/Request failed|status 404/)

    mockGet.mockRejectedValue(httpError(410))
    expect((await fetchCutBatch('EXPIRED')).message).toBe(CUT_BATCH_NOT_FOUND_HINT)
  })

  it('② 其它有状态码失败且无服务端文案 ⇒ 中文兜底（不露英文）', async () => {
    mockGet.mockRejectedValue(httpError(500))
    const res = await fetchCutBatch('CODE')
    expect(res.message).toBe('读取整单报工清单失败，请重试')
    expect(res.message).not.toMatch(/Request failed/)
  })

  it('③ 服务端给了中文 error.message ⇒ 逐字优先', async () => {
    mockGet.mockRejectedValue(
      httpError(422, { success: false, error: { message: '这张加工单还没排产' } }),
    )
    const res = await fetchCutBatch('CODE')
    expect(res.message).toBe('这张加工单还没排产')
  })

  it('④ 批量提交失败同口径（404 / 500 都不露英文）', async () => {
    mockPost.mockRejectedValue(httpError(404))
    expect((await reportCutBatch('CODE', ['set-1'], {})).message).toBe(CUT_BATCH_NOT_FOUND_HINT)

    mockPost.mockRejectedValue(httpError(500))
    const failed = await reportCutBatch('CODE', ['set-1'], {})
    expect(failed.message).toBe('批量报工失败，请重试')
    expect(failed.message).not.toMatch(/Request failed/)
  })
})
