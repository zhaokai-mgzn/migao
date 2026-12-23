// case_ids: PP-024, PP-011, BM-084
// issue #10385：工人换了实际裁剪批次后，后台加工单/订单要能一眼看到「分配批次 ≠ 实际裁剪批次」。
// 判据：① 两批不一致 ⇒ 提示两个批次号 + 工序 + 报工人；② 一致 / 缺审计键 ⇒ 不渲染；
// ③ 同一变更分次报工重复出现 ⇒ 只显示一行（不刷屏）。
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import BatchChangeNotice from '@/components/production/BatchChangeNotice'

const baseLog = {
  operation_name: '裁剪',
  logical_name: '裁剪',
  position: '布帘',
  worker_name: '验收裁剪',
  qualified_qty: 1,
  work_type: 'normal',
  created_at: '2026-12-22T00:08:25+08:00',
}

describe('BatchChangeNotice', () => {
  it('分配批次 ≠ 实际裁剪批次 ⇒ 显示两个批次号、工序与报工人', () => {
    render(
      <BatchChangeNotice
        workLogs={[
          {
            ...baseLog,
            assigned_batch_no: 'PC-20261220-0001',
            actual_batch_no: 'PC-20261222-0001',
          },
        ]}
      />,
    )

    const notice = screen.getByTestId('batch-change-notice')
    expect(notice.textContent).toContain('裁剪批次已变更')
    expect(notice.textContent).toContain('分配批次')
    expect(notice.textContent).toContain('PC-20261220-0001')
    expect(notice.textContent).toContain('实际裁剪批次')
    expect(notice.textContent).toContain('PC-20261222-0001')
    expect(notice.textContent).toContain('裁剪')
    expect(notice.textContent).toContain('验收裁剪')
  })

  it('批次一致 / 缺审计键 / 非裁剪无审计 ⇒ 不渲染提示', () => {
    const { container } = render(
      <BatchChangeNotice
        workLogs={[
          { ...baseLog, assigned_batch_no: 'PC-A', actual_batch_no: 'PC-A' },
          { ...baseLog, assigned_batch_no: null, actual_batch_no: 'PC-B' },
          { ...baseLog, assigned_batch_no: 'PC-A', actual_batch_no: null },
          { ...baseLog, assigned_batch_no: '', actual_batch_no: '' },
        ]}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('同一分配批 → 实际批的重复报工只显示一行', () => {
    render(
      <BatchChangeNotice
        workLogs={[
          { ...baseLog, assigned_batch_no: 'PC-A', actual_batch_no: 'PC-B' },
          { ...baseLog, assigned_batch_no: 'PC-A', actual_batch_no: 'PC-B' },
        ]}
      />,
    )
    expect(screen.getAllByTestId(/^batch-change-notice-row-/)).toHaveLength(1)
  })
})
