'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { printFieldsApi } from './api-print-fields'
import { resolveFieldIds, type PrintFieldDoc, type PrintFieldsConfig } from './print-fields'

/**
 * 打印字段配置的加载 + 共享（issue #10475）。
 *
 * 挂在 `(dashboard)/layout` 与打印站页面：一次请求供页面内所有单据组件读；读失败 / 未登录
 * ⇒ 保持空配置 ⇒ 每份单据回落默认全字段（**不静默少印**，也不让打印层因 403 崩掉）。
 */
interface PrintFieldsContextValue {
  config: PrintFieldsConfig
  refresh: () => Promise<void>
}

const PrintFieldsContext = createContext<PrintFieldsContextValue>({
  config: {},
  refresh: async () => {},
})

export function PrintFieldsProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PrintFieldsConfig>({})

  const refresh = useCallback(async () => {
    try {
      const res = await printFieldsApi.get()
      const data = res.data?.data
      setConfig(data && typeof data === 'object' ? (data as PrintFieldsConfig) : {})
    } catch {
      // 读失败 / 无权限：保持空配置（= 默认全字段），不打断页面
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo(() => ({ config, refresh }), [config, refresh])
  return <PrintFieldsContext.Provider value={value}>{children}</PrintFieldsContext.Provider>
}

/** 某份单据**本次要印的字段 id 集合**（未配置 ⇒ 全部字段） */
export function usePrintFields(doc: PrintFieldDoc): Set<string> {
  const { config } = useContext(PrintFieldsContext)
  return useMemo(() => resolveFieldIds(doc, config[doc]), [config, doc])
}

/** 设置页保存后刷新共享配置（其它单据组件随之更新） */
export function useRefreshPrintFields(): () => Promise<void> {
  return useContext(PrintFieldsContext).refresh
}
