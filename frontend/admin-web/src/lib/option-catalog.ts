'use client'

/**
 * 特殊选项目录的**前端读取口**（issue #10393）。
 *
 * 页面（下单页 / 水洗唛预览 / 企业基础设置）都从这里取同一份租户配置：
 * - 下单页：`orderOptionNames()`（未加 `order_enabled` 的过滤）
 * - 水洗唛：`washLabelOptionGroupsFromCatalog()`（`wash_label_print` 的专属唛类别）
 * - 设置面板：`useOptionCatalog()`
 *
 * 读取失败 / 尚未加载 ⇒ 回落到代码里维护的内置口径（与升级前行为逐字一致），
 * 不让一次配置读面失败导致下单页没有选项、或水洗唛少印专属唛。
 */
import { useCallback, useEffect, useState } from 'react'
import {
  optionCatalogApi,
  type SpecialOptionCreateParams,
  type SpecialOptionGroup,
  type SpecialOptionUpdateParams,
} from './api-option-catalog'
import { specialOptionDisplayOptions } from './order-craft-fields'
import { WASH_LABEL_OPTION_GROUPS, type WashLabelOptionGroup } from './wash-label-content'

let cache: SpecialOptionGroup[] | null = null
let inflight: Promise<SpecialOptionGroup[]> | null = null

/** 清除模块级缓存（保存成功后由面板/测试调用；正常读取无需调用）。 */
export function clearOptionCatalogCache(): void {
  cache = null
  inflight = null
}

/**
 * 拉取租户特殊选项目录。默认复用缓存 / 在飞请求（同页多个订单行只发一次）。
 * `force` = 设置页保存后 / 打印站带短时效 token 重新取。
 */
export async function fetchOptionCatalog(
  options: { force?: boolean } = {},
): Promise<SpecialOptionGroup[]> {
  if (!options.force) {
    if (cache) return cache
    if (inflight) return inflight
  }
  const promise = optionCatalogApi.list().then((res) => {
    const data = res?.data?.data
    if (!Array.isArray(data)) {
      throw new Error('特殊选项配置格式不正确')
    }
    cache = data
    return data
  })
  inflight = promise
  try {
    return await promise
  } finally {
    if (inflight === promise) inflight = null
  }
}

/** 已缓存的目录（打印站 / 测试可直接读；无缓存 ⇒ null） */
export function cachedOptionCatalog(): SpecialOptionGroup[] | null {
  return cache
}

/** 展示名排序：内置选项按 `specialOptionDisplayOptions()` 的既有顺序，自定义项排在后面、保持接口顺序 */
function sortedKeys(groups: SpecialOptionGroup[]): string[] {
  const order = new Map(specialOptionDisplayOptions().map((name, index) => [name, index]))
  return groups
    .map((group, index) => ({ key: group.key, index }))
    .sort((a, b) => {
      const ai = order.get(a.key) ?? Number.MAX_SAFE_INTEGER
      const bi = order.get(b.key) ?? Number.MAX_SAFE_INTEGER
      return ai - bi || a.index - b.index
    })
    .map((entry) => entry.key)
}

/**
 * 下单页可选项：只取 `order_enabled` 的语义名。
 * 接口未返回（加载中 / 失败）⇒ 回落内置词表，行为与升级前一致。
 */
export function orderOptionNames(groups: SpecialOptionGroup[] | null | undefined): string[] {
  if (!groups) return specialOptionDisplayOptions()
  return sortedKeys(groups.filter((group) => group.order_enabled))
}

/** 工序条件等配置面可用的全部选项名（含已关闭下单的选项，历史规则仍要能编辑）。 */
export function catalogOptionNames(groups: SpecialOptionGroup[] | null | undefined): string[] {
  if (!groups) return specialOptionDisplayOptions()
  return sortedKeys(groups)
}

/**
 * 水洗唛专属唛类别：只取 `wash_label_print` 的语义组，名称 = 展示名、options = 落库 join key。
 * 接口未返回 ⇒ 回落内置口径（余料带回 / 绑带）。
 */
export function washLabelOptionGroupsFromCatalog(
  groups: SpecialOptionGroup[] | null | undefined,
): WashLabelOptionGroup[] {
  if (!groups) {
    return WASH_LABEL_OPTION_GROUPS.map((group) => ({
      label: group.label,
      options: [...group.options],
    }))
  }
  const order = new Map(specialOptionDisplayOptions().map((name, index) => [name, index]))
  return groups
    .filter((group) => group.wash_label_print)
    .map((group, index) => ({ group, index }))
    .sort((a, b) => {
      const ai = order.get(a.group.key) ?? Number.MAX_SAFE_INTEGER
      const bi = order.get(b.group.key) ?? Number.MAX_SAFE_INTEGER
      return ai - bi || a.index - b.index
    })
    .map(({ group }) => ({ label: group.key, options: group.names }))
}

export interface OptionCatalogState {
  /** null = 尚未加载 / 读取失败（调用方据此回落到内置口径） */
  groups: SpecialOptionGroup[] | null
  loading: boolean
  error: boolean
  reload: () => void
  /** 写成功后就地更新（同时更新模块缓存），避免整表重新加载闪动；新增项追加到末尾 */
  applyGroup: (group: SpecialOptionGroup) => void
  /** 删除成功后就地从列表移除（同时更新模块缓存） */
  removeGroup: (key: string) => void
}

/** 组件读取口（模块级缓存 ⇒ 同页多组件只发一次请求） */
export function useOptionCatalog(): OptionCatalogState {
  const [groups, setGroups] = useState<SpecialOptionGroup[] | null>(() => cache)
  const [loading, setLoading] = useState(cache == null)
  const [error, setError] = useState(false)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (cache) {
      setGroups(cache)
      setLoading(false)
      setError(false)
      return
    }
    let alive = true
    setLoading(true)
    setError(false)
    fetchOptionCatalog()
      .then((data) => {
        if (!alive) return
        setGroups(data)
        setLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setLoading(false)
        setError(true)
      })
    return () => {
      alive = false
    }
  }, [nonce])

  const reload = useCallback(() => {
    clearOptionCatalogCache()
    setNonce((current) => current + 1)
  }, [])

  const applyGroup = useCallback((group: SpecialOptionGroup) => {
    setGroups((previous) => {
      const next = previous
        ? previous.some((entry) => entry.key === group.key)
          ? previous.map((entry) => (entry.key === group.key ? group : entry))
          : [...previous, group]
        : [group]
      cache = next
      return next
    })
  }, [])

  const removeGroup = useCallback((key: string) => {
    setGroups((previous) => {
      if (!previous) return previous
      const next = previous.filter((entry) => entry.key !== key)
      cache = next
      return next
    })
  }, [])

  return { groups, loading, error, reload, applyGroup, removeGroup }
}

/** 面板写面统一出口：调接口并抹掉缓存（保存后其他页面自然拿新配置）。 */
export async function updateOptionGroup(
  key: string,
  data: SpecialOptionUpdateParams,
): Promise<SpecialOptionGroup> {
  const res = await optionCatalogApi.update(key, data)
  const updated = res?.data?.data
  if (!updated || typeof updated !== 'object') {
    throw new Error('特殊选项保存结果格式不正确')
  }
  clearOptionCatalogCache()
  return updated
}

/** 面板写面：新增特殊选项（成功后抹缓存，读面自然拿到新目录）。 */
export async function createOptionGroup(
  data: SpecialOptionCreateParams,
): Promise<SpecialOptionGroup> {
  const res = await optionCatalogApi.create(data)
  const created = res?.data?.data
  if (!created || typeof created !== 'object') {
    throw new Error('特殊选项新增结果格式不正确')
  }
  clearOptionCatalogCache()
  return created
}

/** 面板写面：删除特殊选项（整组；成功后抹缓存）。 */
export async function deleteOptionGroup(key: string): Promise<void> {
  await optionCatalogApi.remove(key)
  clearOptionCatalogCache()
}
