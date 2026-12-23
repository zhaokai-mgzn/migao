'use client'

import { useEffect, useState } from 'react'
import { employeeApi } from '@/lib/api'
import { usePermission } from '@/lib/permission'

/**
 * 发货人姓名候选（issue #10388）：从在用员工档案取名字，给「发货人」字段做 datalist 候选。
 *
 * <p>为什么不改成必须从下拉里选：实际经手人可能是临时工 / 没有后台账号的人，纸面仍要留真实姓名
 * （issue #3768 的「默认当前登录人、可改实际经手人」口径不变）；员工档案只提供**候选**，不挡手填。</p>
 *
 * <p>读不到（无 employee:view 权限 / 网络故障）⇒ `failed = true` 由页面说明「可直接填写」，
 * 不把失败渲染成「只有这几个员工」。</p>
 */
export function useEmployeeNameOptions(enabled = true) {
  const [names, setNames] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  // 没有员工读码的岗位不拉名单（否则 403 拦截器会在发货页弹一条「没有权限执行此操作」）
  const { has } = usePermission()
  const permitted = has('employee:view')

  useEffect(() => {
    if (!enabled || !permitted) return
    let cancelled = false
    const load = async () => {
      try {
        const res = await employeeApi.getEmployees({ page: 1, size: 200, status: 'active' })
        if (cancelled) return
        const items = res.data?.data?.items ?? []
        const unique = Array.from(
          new Set(items.map((e) => (e.name || '').trim()).filter((name) => name !== '')),
        )
        unique.sort((a, b) => a.localeCompare(b, 'zh-CN'))
        setNames(unique)
      } catch {
        if (!cancelled) setFailed(true)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [enabled, permitted])

  return { names, failed }
}
