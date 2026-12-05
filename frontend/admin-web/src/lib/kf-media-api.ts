import request from './request'
import type { ApiResponse } from '@/types'

/**
 * 会话图片（issue #9628）。
 *
 * <p>独立成文件而不是塞进 `lib/api.ts`：后者是 LOC 棘轮冻结文件（只许向下）。</p>
 *
 * <p>🔴 为什么要走 blob：媒体接口按登录态鉴权（JWT 在 header 里），`<img src>` 带不上 token
 * ⇒ 先 `responseType: 'blob'` 取回再 `URL.createObjectURL`。</p>
 */

export interface KfImageRef {
  id: string
  contentType: string
  content: string
}

export const kfMediaApi = {
  /** 坐席发图：sessionId 走 query，文件走 multipart 字段 `file`。 */
  sendImage: (sessionId: string, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request.post<ApiResponse<KfImageRef>>('/api/admin/kf/media/images', form, {
      params: { sessionId },
    })
  },
  /** 取图片二进制（key = `out/<uuid>.<ext>` 或 `in/<企微 media_id>`）。 */
  fetchImage: (key: string) =>
    request.get<Blob>('/api/admin/kf/media', { params: { key }, responseType: 'blob' }),
}
