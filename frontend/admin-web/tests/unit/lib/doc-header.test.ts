// case_ids: UI-053, UI-062
import { describe, it, expect } from 'vitest'
import {
  CUSTOMER_TITLE_HEADER_ID,
  defaultDocHeader,
  defaultWashLabelHeaderId,
  docHeaderMeta,
  pickDocHeader,
  washLabelHeaderOptions,
} from '@/lib/doc-header'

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

describe('水洗唛抬头选项（issue #11017）', () => {
  it('客户定制 title 排第一且默认选中；公司抬头跟在后面（不再标默认）', () => {
    expect(washLabelHeaderOptions(headers, ' 客户专属布艺 ')).toEqual([
      { id: CUSTOMER_TITLE_HEADER_ID, label: '客户专属布艺', isDefault: true },
      { id: 1, label: '分店', isDefault: false },
      { id: 2, label: '总店', isDefault: false },
    ])
    expect(defaultWashLabelHeaderId(headers, '客户专属布艺')).toBe(CUSTOMER_TITLE_HEADER_ID)
  })

  it('未配置客户定制 title ⇒ 仍是公司抬头列表、默认选默认抬头（既有行为不变）', () => {
    expect(washLabelHeaderOptions(headers, '  ')).toEqual([
      { id: 1, label: '分店', isDefault: false },
      { id: 2, label: '总店', isDefault: true },
    ])
    expect(washLabelHeaderOptions(headers, null)).toHaveLength(2)
    expect(defaultWashLabelHeaderId(headers, '')).toBe(2)
    expect(defaultWashLabelHeaderId([], '')).toBeNull()
  })
})
