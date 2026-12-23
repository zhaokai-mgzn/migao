// case_ids: UI-054
/**
 * 特殊选项目录前端读取口（issue #10393）：下单页可选项 / 专属唛类别 / 缓存回落。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { optionCatalogApi, type SpecialOptionGroup } from '@/lib/api-option-catalog'
import {
  catalogOptionNames,
  clearOptionCatalogCache,
  fetchOptionCatalog,
  orderOptionNames,
  updateOptionGroup,
  washLabelOptionGroupsFromCatalog,
} from '@/lib/option-catalog'
import { specialOptionDisplayOptions } from '@/lib/order-craft-fields'

function group(key: string, names: string[], enabled = true, wash = false): SpecialOptionGroup {
  return {
    key,
    names,
    customer_unit_price: null,
    price_mixed: false,
    order_enabled: enabled,
    wash_label_print: wash,
  }
}

describe('option-catalog 读取口（issue #10393）', () => {
  beforeEach(() => {
    clearOptionCatalogCache()
    vi.mocked(optionCatalogApi.list).mockReset()
    vi.mocked(optionCatalogApi.update).mockReset()
  })

  it('目录未返回 ⇒ 回落到内置 17 个语义选项（不因读面失败掏空下单页）', () => {
    expect(orderOptionNames(null)).toEqual(specialOptionDisplayOptions())
    expect(catalogOptionNames(undefined)).toEqual(specialOptionDisplayOptions())
  })

  it('下单可选过滤 + 内置顺序优先、自定义项排后', () => {
    const groups = [
      group('客户自定义', ['客户自定义']),
      group('绑带', ['布绑带', '纱绑带'], false),
      group('余料带回', ['余料带回-布', '余料带回-纱']),
      group('加铅块', ['加铅块']),
    ]
    expect(orderOptionNames(groups)).toEqual(['余料带回', '加铅块', '客户自定义'])
    // 配置面仍列出已隐藏下单的选项（历史规则要能编辑）
    expect(catalogOptionNames(groups)).toEqual(['余料带回', '绑带', '加铅块', '客户自定义'])
  })

  it('专属唛类别：只取 wash_label_print，label=语义名 / options=join key；未返回时回落内置口径', () => {
    expect(washLabelOptionGroupsFromCatalog(null)).toEqual([
      { label: '余料带回', options: ['余料带回-布', '余料带回-纱'] },
      { label: '绑带', options: ['布绑带', '纱绑带'] },
    ])
    expect(
      washLabelOptionGroupsFromCatalog([
        group('绑带', ['布绑带', '纱绑带'], true, true),
        group('余料带回', ['余料带回-布', '余料带回-纱'], true, true),
        group('加花边', ['加花边'], true, false),
      ]),
    ).toEqual([
      { label: '余料带回', options: ['余料带回-布', '余料带回-纱'] },
      { label: '绑带', options: ['布绑带', '纱绑带'] },
    ])
    // 商家全部关闭专属唛 ⇒ 返回空数组（不是回落内置）
    expect(washLabelOptionGroupsFromCatalog([group('余料带回', ['余料带回-布'], true, false)])).toEqual([])
  })

  it('fetchOptionCatalog 复用缓存 / 在飞请求；force 时重新读', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: { success: true, data: [group('余料带回', ['余料带回-布'])] },
    } as never)
    await fetchOptionCatalog()
    await fetchOptionCatalog()
    expect(optionCatalogApi.list).toHaveBeenCalledTimes(1)
    await fetchOptionCatalog({ force: true })
    expect(optionCatalogApi.list).toHaveBeenCalledTimes(2)
  })

  it('updateOptionGroup 返回更新后的组并清掉缓存（其他页面之后自然拿新配置）', async () => {
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: { success: true, data: [group('加花边', ['加花边'], true, false)] },
    } as never)
    await fetchOptionCatalog()
    const updated = group('加花边', ['加花边'], true, true)
    vi.mocked(optionCatalogApi.update).mockResolvedValue({
      data: { success: true, data: updated },
    } as never)
    const result = await updateOptionGroup('加花边', { wash_label_print: true })
    expect(optionCatalogApi.update).toHaveBeenCalledWith('加花边', { wash_label_print: true })
    expect(result).toEqual(updated)
    // 缓存已被清掉 ⇒ 下一次读取会重新发请求
    vi.mocked(optionCatalogApi.list).mockResolvedValue({
      data: { success: true, data: [updated] },
    } as never)
    await fetchOptionCatalog()
    expect(optionCatalogApi.list).toHaveBeenCalledTimes(2)
  })
})
