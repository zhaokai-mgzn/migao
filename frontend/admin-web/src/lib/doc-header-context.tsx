'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { DocHeader } from './doc-header'

/**
 * 当前生效的单据抬头（issue #10373）。
 *
 * 为什么用 context 而不是每张纸各读一次：同页常驻多份单据（报价单 / 加工单 / 水洗唛），
 * 预览层与打印站打印页也会同时渲染同一份纸的「屏幕态」与「纸面态」。由调用方（订单详情 / 打印页）
 * 一次性解析出**本次要用的那条抬头**放进 provider，`PaperDocTitle` 与洗水唛只读同一个值
 * —— 切换抬头时所有纸面一起变，不会有的变有的不变。
 *
 * 不挂 provider（或值为 null）⇒ 单据组件回落既有 `useCompanyName()`（登录态企业名），
 * 行为与改前一致。
 */
const DocHeaderContext = createContext<DocHeader | null>(null)

export function DocHeaderProvider({
  header,
  children,
}: {
  header: DocHeader | null
  children: ReactNode
}) {
  return <DocHeaderContext.Provider value={header}>{children}</DocHeaderContext.Provider>
}

export function useDocHeader(): DocHeader | null {
  return useContext(DocHeaderContext)
}
