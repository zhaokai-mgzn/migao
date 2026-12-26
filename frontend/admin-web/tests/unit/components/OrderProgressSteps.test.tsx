// @vitest-environment jsdom
// case_ids: OR-009, OR-010

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import dayjs from 'dayjs'
import OrderProgressSteps, { getStepStates, isPaidStep } from '@/components/orders/OrderProgressSteps'
import { OrderStatusLabels, type OrderStatus } from '@/types'

describe('OrderProgressSteps', () => {
  describe('step rendering', () => {
    it('renders all 4 steps（未付款第 1 步是「待付款」，不是「已付款」）', () => {
      render(<OrderProgressSteps status="pending_payment" />)
      expect(screen.getByText('待付款')).toBeInTheDocument()
      expect(screen.queryByText('已付款')).not.toBeInTheDocument()
      expect(screen.getByText('待发货')).toBeInTheDocument()
      expect(screen.getByText('待收货')).toBeInTheDocument()
      expect(screen.getByText('已完成')).toBeInTheDocument()
    })

    it('renders step numbers 1-4', () => {
      render(<OrderProgressSteps status="pending_payment" />)
      expect(screen.getByText('1')).toBeInTheDocument()
      expect(screen.getByText('2')).toBeInTheDocument()
      expect(screen.getByText('3')).toBeInTheDocument()
      expect(screen.getByText('4')).toBeInTheDocument()
    })
  })

  describe('pending_payment status', () => {
    it('shows step 1 as current, steps 2-4 as upcoming', () => {
      render(<OrderProgressSteps status="pending_payment" />)
      // Step 1 is current (no check, shows number)
      expect(screen.getByText('1')).toBeInTheDocument()
      expect(screen.queryByTestId('icon-check')).not.toBeInTheDocument()
    })
  })

  describe('pending_shipment status', () => {
    it('shows step 1 completed with check, step 2 current', () => {
      render(<OrderProgressSteps status="pending_shipment" />)
      // Step 1 should be completed (check icon)
      const checks = screen.getAllByTestId('icon-check')
      expect(checks.length).toBe(1)
      // Step 2 num should still be visible (current)
      expect(screen.getByText('2')).toBeInTheDocument()
    })
  })

  describe('producing（生产中）status（issue #3916）', () => {
    it('shows step 2 label 生产中 when producing is true', () => {
      render(<OrderProgressSteps status="pending_shipment" producing />)
      expect(screen.getByText('生产中')).toBeInTheDocument()
      expect(screen.queryByText('待发货')).not.toBeInTheDocument()
    })

    it('shows step 1 completed with check, step 2 current when producing', () => {
      render(<OrderProgressSteps status="pending_shipment" producing />)
      const checks = screen.getAllByTestId('icon-check')
      expect(checks.length).toBe(1)
      // Step 2 num should still be visible (current)
      expect(screen.getByText('2')).toBeInTheDocument()
    })

    it('shows step 2 label 待发货 when producing is not set', () => {
      render(<OrderProgressSteps status="pending_shipment" />)
      expect(screen.getByText('待发货')).toBeInTheDocument()
      expect(screen.queryByText('生产中')).not.toBeInTheDocument()
    })
  })

  describe('shipped status', () => {
    it('shows steps 1-2 completed, step 3 current', () => {
      render(<OrderProgressSteps status="shipped" />)
      const checks = screen.getAllByTestId('icon-check')
      expect(checks.length).toBe(2)
    })
  })

  describe('completed status', () => {
    it('shows all 4 steps as completed with check icons', () => {
      render(<OrderProgressSteps status="completed" />)
      const checks = screen.getAllByTestId('icon-check')
      expect(checks.length).toBe(4)
    })

    it('does not show any step numbers when all completed', () => {
      render(<OrderProgressSteps status="completed" />)
      // All steps show check, no numbers
      expect(screen.queryByText('1')).not.toBeInTheDocument()
    })
  })

  describe('closed and refund status', () => {
    it('shows all steps as upcoming for closed status', () => {
      render(<OrderProgressSteps status="closed" />)
      expect(screen.queryByTestId('icon-check')).not.toBeInTheDocument()
      // All numbers should be visible
      expect(screen.getByText('1')).toBeInTheDocument()
      expect(screen.getByText('2')).toBeInTheDocument()
      expect(screen.getByText('3')).toBeInTheDocument()
      expect(screen.getByText('4')).toBeInTheDocument()
    })

    it('shows all steps as upcoming for refund status', () => {
      render(<OrderProgressSteps status="refund" />)
      expect(screen.queryByTestId('icon-check')).not.toBeInTheDocument()
      expect(screen.getByText('1')).toBeInTheDocument()
    })
  })

  describe('time display', () => {
    // Use dayjs to compute expected values dynamically, matching the component's fmt()
    // This avoids timezone-dependent failures between local (UTC+8) and CI (UTC).
    function fmt(time: string): string {
      return dayjs(time).format('YYYY-MM-DD HH:mm')
    }

    it('shows paidAt time on step 1 and step 2 when status is pending_shipment', () => {
      const paidAt = '2025-06-15T08:30:00Z'
      render(
        <OrderProgressSteps
          status="pending_shipment"
          paidAt={paidAt}
        />
      )
      // Both step 1 (completed) and step 2 (current) use paidAt, so time appears twice
      const expected = fmt(paidAt)
      const times = screen.getAllByText(expected)
      expect(times.length).toBe(2)
    })

    it('390 四步同排：步骤列 min-w-0，完整时间在窄屏隐藏、桌面显示（UI-03）', () => {
      render(
        <OrderProgressSteps
          status="pending_shipment"
          paidAt="2025-06-15T08:30:00Z"
        />
      )
      const times = screen.getAllByText(fmt('2025-06-15T08:30:00Z'))
      for (const time of times) {
        expect(time.className).toContain('hidden')
        expect(time.className).toContain('sm:block')
      }
      const step = screen.getByText('待发货').parentElement?.parentElement!
      expect(step.className).toContain('min-w-0')
    })

    it('keeps paidAt time on step 1 and step 2 when producing（与现状一致）', () => {
      const paidAt = '2025-06-15T08:30:00Z'
      render(
        <OrderProgressSteps
          status="pending_shipment"
          producing
          paidAt={paidAt}
        />
      )
      // producing 只改步骤 2 标签，时间仍与 pending_shipment 一致（step1/step2 均显示 paidAt）
      const expected = fmt(paidAt)
      const times = screen.getAllByText(expected)
      expect(times.length).toBe(2)
    })

    it('shows shippedAt time on step 3 when provided and status is shipped', () => {
      const paidAt = '2025-06-15T08:30:00Z'
      const shippedAt = '2025-06-16T10:00:00Z'
      render(
        <OrderProgressSteps
          status="shipped"
          paidAt={paidAt}
          shippedAt={shippedAt}
        />
      )
      // step 3 time is unique (shippedAt), step 1-2 both use paidAt
      expect(screen.getByText(fmt(shippedAt))).toBeInTheDocument()
      // paidAt also appears on step 1-2
      expect(screen.getAllByText(fmt(paidAt)).length).toBe(2)
    })

    it('shows receivedAt time on step 4 when status is completed', () => {
      const paidAt = '2025-06-15T08:30:00Z'
      const shippedAt = '2025-06-16T10:00:00Z'
      const receivedAt = '2025-06-18T14:00:00Z'
      render(
        <OrderProgressSteps
          status="completed"
          paidAt={paidAt}
          shippedAt={shippedAt}
          receivedAt={receivedAt}
        />
      )
      // step 4 time is unique (receivedAt)
      expect(screen.getByText(fmt(receivedAt))).toBeInTheDocument()
    })

    it('shows time only for current step when status is pending_payment', () => {
      const paidAt = '2025-06-15T08:30:00Z'
      render(
        <OrderProgressSteps
          status="pending_payment"
          paidAt={paidAt}
        />
      )
      // Step 1 is current → time shown. Steps 2-4 are upcoming → no time shown.
      // Only step 1 shows the time since step 2 is upcoming (not current/completed)
      const expected = fmt(paidAt)
      const times = screen.getAllByText(expected)
      expect(times.length).toBe(1)
    })

    it('does not show time placeholder when not provided', () => {
      render(<OrderProgressSteps status="completed" />)
      // No time text with YYYY-MM-DD format should appear
      expect(screen.queryByText(/\d{4}-\d{2}-\d{2}/)).not.toBeInTheDocument()
    })
  })

  describe('label styling', () => {
    it('completed step labels use text-gray-900', () => {
      render(<OrderProgressSteps status="completed" />)
      const label = screen.getByText('已付款')
      expect(label.className).toContain('text-neutral-900')
    })

    it('upcoming step labels use neutral-600（信息性文字达 AA，issue #10563 F9）', () => {
      render(<OrderProgressSteps status="pending_payment" />)
      // Step 4 "已完成" is upcoming
      const label = screen.getByText('已完成')
      expect(label.className).toContain('text-neutral-600')
      expect(label.className).not.toContain('text-neutral-400')
    })
  })

  // ===== 支付进度状态机与标签对齐（issue #10563 F1）=====
  describe('支付进度状态机与标签对齐（issue #10563 F1）', () => {
    // 全集从 canonical 标签表现取：新增 OrderStatus 会被自动纳入本守卫
    const ALL_STATUSES = Object.keys(OrderStatusLabels) as OrderStatus[]

    it('全部 OrderStatus 逐项：未付款不标「已付款」，进度状态机与标签状态机同源', () => {
      expect([...ALL_STATUSES].sort()).toEqual([
        'closed',
        'completed',
        'pending_payment',
        'pending_shipment',
        'refund',
        'shipped',
      ])
      for (const status of ALL_STATUSES) {
        const paid = isPaidStep(status, undefined)
        const states = getStepStates(status, paid)
        expect(states, status).toHaveLength(4)
        // 未付款的档不许出现「已完成」步骤（那会被读成钱已到账）
        if (!paid) expect(states, status).not.toContain('completed')

        const { unmount } = render(<OrderProgressSteps status={status} />)
        const checks = screen.queryAllByTestId('icon-check')
        expect(checks.length, `${status} 的已完成步骤数`).toBe(
          states.filter((s) => s === 'completed').length
        )
        if (paid) {
          expect(screen.getByText('已付款'), status).toBeInTheDocument()
          expect(screen.queryByText('待付款'), status).not.toBeInTheDocument()
        } else {
          expect(screen.queryByText('已付款'), status).not.toBeInTheDocument()
          expect(screen.getByText('待付款'), status).toBeInTheDocument()
        }
        unmount()
      }
    })

    it('pending_payment 只有 paidAt 存在时才标「已付款」', () => {
      const first = render(<OrderProgressSteps status="pending_payment" />)
      expect(screen.queryByText('已付款')).not.toBeInTheDocument()
      expect(screen.getByText('待付款')).toBeInTheDocument()
      first.unmount()

      render(<OrderProgressSteps status="pending_payment" paidAt="2026-06-20T10:30:00Z" />)
      expect(screen.getByText('已付款')).toBeInTheDocument()
      expect(screen.queryByText('待付款')).not.toBeInTheDocument()
    })
  })
})
