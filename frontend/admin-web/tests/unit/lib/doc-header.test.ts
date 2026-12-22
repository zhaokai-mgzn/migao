// case_ids: UI-053, UI-062
import { describe, it, expect } from 'vitest'
import { defaultDocHeader, docHeaderMeta, pickDocHeader } from '@/lib/doc-header'

const headers = [
  { id: 1, companyName: '分店', address: ' 分店地址 ', phone: null, isDefault: false },
  { id: 2, companyName: '总店', address: null, phone: ' 0571-1 ', isDefault: true },
]

describe('单据抬头取值口径（issue #10373）', () => {
  it('默认抬头 = isDefault 的那条；没有标记 ⇒ 回落第一条', () => {
    expect(defaultDocHeader(headers)?.id).toBe(2)
    expect(defaultDocHeader([{ id: 3, companyName: '唯一', isDefault: false }])?.id).toBe(3)
    expect(defaultDocHeader([])).toBeNull()
  })

  it('按 id 选；id 缺失或不在列表 ⇒ 回落默认抬头（不返回空）', () => {
    expect(pickDocHeader(headers, 1)?.companyName).toBe('分店')
    expect(pickDocHeader(headers, null)?.id).toBe(2)
    expect(pickDocHeader(headers, 999)?.id).toBe(2)
  })

  it('地址/电话拆出时去空白；缺值给空串（调用方整行不渲染）', () => {
    expect(docHeaderMeta(headers[0])).toEqual({ address: '分店地址', phone: '' })
    expect(docHeaderMeta(headers[1])).toEqual({ address: '', phone: '0571-1' })
    expect(docHeaderMeta(null)).toEqual({ address: '', phone: '' })
  })
})
