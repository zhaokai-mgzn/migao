'use client'

import { formatBusinessDateTime } from '@/lib/timezone'
import { Check } from 'lucide-react'
import dayjs from 'dayjs'
import type { OrderStatus } from '@/types'
import { cn } from '@/lib/utils'

interface OrderProgressStepsProps {
  status: OrderStatus
  /** issue #3916：producing（生产中）订单的步骤 2 标签显示「生产中」而非「待发货」 */
  producing?: boolean
  paidAt?: string
  shippedAt?: string
  receivedAt?: string
}

interface StepDef {
  index: number
  label: string
  time?: string
}

/**
 * 计算每个步骤的状态
 * - completed: 已完成（蓝色 + 勾号）
 * - current: 当前步骤（蓝色 + 数字 + 外圈光晕）
 * - upcoming: 未来步骤（灰色 + 数字）
 *
 * issue #10563 F1：状态机与**支付标签状态机**同源 —— `paid` 为 false 时任何步骤都不许
 * 标 `completed`（那会与同屏「待付款」自相矛盾）。
 */
export type ProgressStepState = 'completed' | 'current' | 'upcoming'

export function getStepStates(status: OrderStatus, paid: boolean): ProgressStepState[] {
  const paidStep: ProgressStepState = paid ? 'completed' : 'upcoming'
  // 4 steps: 已付款(0) -> 待发货(1) -> 待收货(2) -> 已完成(3)
  switch (status) {
    case 'pending_payment':
      return ['current', 'upcoming', 'upcoming', 'upcoming']
    case 'pending_shipment':
      return [paidStep, 'current', 'upcoming', 'upcoming']
    case 'shipped':
      return [paidStep, paidStep, 'current', 'upcoming']
    case 'completed':
      return paid
        ? ['completed', 'completed', 'completed', 'completed']
        : ['upcoming', 'upcoming', 'upcoming', 'upcoming']
    case 'closed':
    case 'refund':
      return ['upcoming', 'upcoming', 'upcoming', 'upcoming']
    default:
      return ['upcoming', 'upcoming', 'upcoming', 'upcoming']
  }
}

/**
 * 第 1 步是否已发生付款（issue #10563 F1）：
 * - `pending_payment`：**只有 `paidAt` 存在**才算已付款（状态本身就是「还没付款」）；
 * - `pending_shipment` / `shipped` / `completed`：流程已越过付款 ⇒ 视为已付款
 *   （存量单没采集 `paidAt` 也不把已付款说成待付款）；
 * - `closed` / `refund`：按 `paidAt` 判（没付款就关的单不标「已付款」）。
 */
export function isPaidStep(status: OrderStatus, paidAt?: string): boolean {
  if (status === 'pending_payment') return Boolean(paidAt)
  if (status === 'closed' || status === 'refund') return Boolean(paidAt)
  return true
}

function fmt(time?: string): string | undefined {
  if (!time) return undefined
  return formatBusinessDateTime(time) || undefined
}

export default function OrderProgressSteps({
  status,
  producing = false,
  paidAt,
  shippedAt,
  receivedAt,
}: OrderProgressStepsProps) {
  const paid = isPaidStep(status, paidAt)
  const states = getStepStates(status, paid)

  const steps: StepDef[] = [
    // issue #10563 F1：未付款时第 1 步是「待付款」；只有 paidAt / 已过付款档才标「已付款」
    { index: 1, label: paid ? '已付款' : '待付款', time: fmt(paidAt) },
    // issue #3916：producing（生产中）是独立真实状态（confirmed→producing→shipped），
    // 步骤 2 标签随之区分；getStepStates 不变（producing 归一后仍走 pending_shipment 档）
    { index: 2, label: producing ? '生产中' : '待发货', time: fmt(paidAt) },
    { index: 3, label: '待收货', time: fmt(shippedAt) },
    { index: 4, label: '已完成', time: fmt(receivedAt) },
  ]

  return (
    <div className="w-full">
      <div className="flex items-start">
        {steps.map((step, i) => {
          const state = states[i]
          const isFirst = i === 0
          const isLast = i === steps.length - 1
          // 左侧连接线：根据"前一个节点"是否已完成决定颜色
          const leftActive = !isFirst && states[i - 1] === 'completed'
          // 右侧连接线：根据"当前节点"是否已完成决定颜色
          const rightActive = !isLast && state === 'completed'

          return (
            <div
              key={step.label}
              className="flex-1 min-w-0 flex flex-col items-center relative"
            >
              {/* 节点 + 连接线层 */}
              <div className="relative w-full flex items-center justify-center h-9">
                {/* 左侧连接线（首个节点不需要） */}
                {!isFirst && (
                  <div
                    className={cn(
                      'absolute top-1/2 right-1/2 h-0.5 w-1/2 -translate-y-1/2 transition-colors',
                      leftActive ? 'bg-primary-500' : 'bg-neutral-200'
                    )}
                  />
                )}

                {/* 右侧连接线（末尾节点不需要） */}
                {!isLast && (
                  <div
                    className={cn(
                      'absolute top-1/2 left-1/2 h-0.5 w-1/2 -translate-y-1/2 transition-colors',
                      rightActive ? 'bg-primary-500' : 'bg-neutral-200'
                    )}
                  />
                )}

                {/* 圆形节点 */}
                <div
                  className={cn(
                    'relative z-10 flex items-center justify-center w-9 h-9 rounded-full border-2 text-sm font-medium shrink-0 transition-colors',
                    state === 'completed' && 'bg-primary-500 border-primary-500 text-white',
                    state === 'current' && 'bg-primary-500 border-primary-500 text-white ring-4 ring-primary-100',
                    state === 'upcoming' && 'bg-white border-neutral-300 text-neutral-600'
                  )}
                >
                  {state === 'completed' ? (
                    <Check className="w-4 h-4" strokeWidth={3} />
                  ) : (
                    <span>{step.index}</span>
                  )}
                </div>
              </div>

              {/* 标签 */}
              <div className="mt-3 text-center">
                <div
                  className={cn(
                    'text-sm font-medium',
                    state === 'completed' || state === 'current' ? 'text-neutral-900' : 'text-neutral-600'
                  )}
                >
                  {step.label}
                </div>
                {step.time && (state === 'completed' || state === 'current') && (
                  // 390 下四步同排时完整时间必然撑破列宽（UI-03）；窄屏保留状态标签、桌面保留时间。
                  <div className="text-xs text-neutral-600 mt-1 hidden whitespace-nowrap sm:block">{step.time}</div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
