'use client'

import StatusBadge from '@/components/ui/StatusBadge'
import { chipToneClasses, orderStatusChipFor } from '@/lib/status-chip'

interface OrderStatusBadgeProps {
  /** 原始状态值（后端枚举或前端枚举均可，chip 内统一归一/区分） */
  status: string
  /** 订单作废标记（issue #10182）：作废只展示，不与「已关闭/已取消」混为一谈 */
  voided?: boolean
  className?: string
  onClick?: () => void
}

export default function OrderStatusBadge({ status, voided, className, onClick }: OrderStatusBadgeProps) {
  const chip = voided ? { tone: 'neutral' as const, label: '已作废' } : orderStatusChipFor(status)
  return (
    <StatusBadge
      label={chip.label}
      color={chipToneClasses[chip.tone]}
      dot
      className={className}
      onClick={onClick}
    />
  )
}
