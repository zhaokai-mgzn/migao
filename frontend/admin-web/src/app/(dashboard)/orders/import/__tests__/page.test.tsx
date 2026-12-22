// case_ids: MIG-018
//
// 历史订单导入页（issue #9761）的页面动线判据：
// - 任意表头上传后渲染映射表，订单级/明细级字段都能映射；
// - 试运行按「旧订单号」分组展示，明示历史归档口径（不扣库存/不进生产/不生成待收款）；
// - 正式导入确认后调用 commit，展示新建张数与逐单结果。

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mockAnalyze = vi.fn()
const mockPreview = vi.fn()
const mockCommit = vi.fn()

vi.mock('@/lib/migration-api', () => ({
  migrationApi: {
    orderAnalyze: (...args: unknown[]) => mockAnalyze(...args),
    orderPreview: (...args: unknown[]) => mockPreview(...args),
    orderCommit: (...args: unknown[]) => mockCommit(...args),
  },
}))

vi.mock('next/link', () => {
  function MockLink({ href, children }: { href: string; children: React.ReactNode }) {
    return <a href={href}>{children}</a>
  }
  MockLink.displayName = 'MockLink'
  return { default: MockLink }
})

import OrderImportPage from '@/app/(dashboard)/orders/import/page'

const fields = [
  { key: 'externalOrderNo', label: '旧订单号', required: true, type: 'string', aliases: ['单据编号'] },
  { key: 'customerName', label: '客户名称', required: false, type: 'string', aliases: ['购货单位'] },
  { key: 'orderDate', label: '下单日期', required: false, type: 'date', aliases: ['下单日期'] },
  { key: 'skuCode', label: '货号', required: true, type: 'string', aliases: ['货号'] },
  { key: 'quantity', label: '数量', required: true, type: 'decimal', aliases: ['米数'] },
  { key: 'unitPrice', label: '单价', required: true, type: 'decimal', aliases: ['成交价'] },
]

const analyzeResult = {
  headers: ['单据编号', '购货单位', '下单日期', '货号', '米数', '成交价'],
  samples: [['SO-1', '张三', '2026/1/2', 'SKU-1', '10', '12.50']],
  totalRows: 2,
  fields,
  suggestions: fields.map((field, index) => ({
    sourceIndex: index,
    sourceHeader: fields[index].label,
    targetField: field.key,
    confidence: 0.9,
    reason: '列名匹配',
  })),
  aiDegraded: false,
  aiMessage: '',
}

const previewResult = {
  mode: 'preview',
  total: 1,
  newCount: 1,
  updateCount: 0,
  skipCount: 0,
  errorCount: 0,
  warnCount: 0,
  createdCount: 0,
  updatedCount: 0,
  skippedCount: 0,
  failedCount: 0,
  runId: null,
  message: '共 1 张订单（2 行）：新建 1 张、已存在跳过 0 张、有错误 0 张。历史归档：不扣库存、不进生产、不生成待收款。',
  rows: [
    {
      rowNo: 2,
      key: 'SO-1',
      label: '张三',
      detail: '2 行 · ¥225.00',
      action: 'NEW',
      message: '将导入为历史订单（已完成、不扣库存）',
    },
  ],
}

const commitResult = {
  ...previewResult,
  mode: 'commit',
  newCount: 0,
  createdCount: 1,
  message: '已导入 1 张历史订单（已完成、来源=迁移；未扣库存、未进生产），跳过 0 张，失败 0 张。',
  rows: [{ ...previewResult.rows[0], action: 'CREATED', message: '已导入为历史订单' }],
}

function makeFile(): File {
  return new File(['x'], 'orders.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

async function upload(file: File): Promise<void> {
  fireEvent.change(screen.getByLabelText('选择历史订单 Excel'), { target: { files: [file] } })
  await screen.findByTestId('import-mapping')
}

describe('历史订单导入', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAnalyze.mockResolvedValue({ data: { data: analyzeResult } })
    mockPreview.mockResolvedValue({ data: { data: previewResult } })
    mockCommit.mockResolvedValue({ data: { data: commitResult } })
  })

  it('上传后预选订单级与明细级字段，并明示历史归档口径', async () => {
    render(<OrderImportPage />)
    await upload(makeFile())

    expect((screen.getByTestId('import-map-0') as HTMLSelectElement).value).toBe('externalOrderNo')
    expect((screen.getByTestId('import-map-3') as HTMLSelectElement).value).toBe('skuCode')
    expect((screen.getByTestId('import-map-4') as HTMLSelectElement).value).toBe('quantity')
    expect((screen.getByTestId('import-map-5') as HTMLSelectElement).value).toBe('unitPrice')
    expect(screen.getByText(/不扣库存、不进生产、不生成待收款/)).toBeInTheDocument()
    // 改成「不含商品主数据」口径：原句会被读成「商品不能导入」（issue #9772）
    expect(screen.getByText(/本批只导入历史订单，不含商品主数据/)).toBeInTheDocument()
  })

  it('试运行按旧订单号分组展示，且不写订单', async () => {
    render(<OrderImportPage />)
    await upload(makeFile())

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))

    const summary = await screen.findByTestId('import-preview-summary')
    expect(summary).toHaveTextContent('共 1 张订单')
    expect(summary).toHaveTextContent('新建 1')
    expect(within(screen.getByTestId('import-preview-rows')).getByText('SO-1')).toBeInTheDocument()
    expect(screen.getByText('2 行 · ¥225.00')).toBeInTheDocument()
    expect(screen.getAllByText(/历史归档/).length).toBeGreaterThan(0)
    expect(mockCommit).not.toHaveBeenCalled()
  })

  it('试运行前不可正式导入；确认后按张数展示结果', async () => {
    render(<OrderImportPage />)
    const file = makeFile()
    await upload(file)

    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '正式导入' })).not.toBeDisabled(),
    )

    fireEvent.click(screen.getByRole('button', { name: '正式导入' }))
    const dialog = await screen.findByRole('dialog', { name: '确认正式导入历史订单？' })
    expect(dialog).toHaveTextContent('将处理')
    fireEvent.click(screen.getByTestId('import-confirm-commit'))

    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1))
    expect(mockCommit.mock.calls[0][0]).toBe(file)
    expect(mockCommit.mock.calls[0][1]).toEqual({
      externalOrderNo: 0,
      customerName: 1,
      orderDate: 2,
      skuCode: 3,
      quantity: 4,
      unitPrice: 5,
    })

    const summary = await screen.findByTestId('import-commit-summary')
    expect(summary).toHaveTextContent('新建 1 张')
    expect(screen.getByText('已导入为历史订单')).toBeInTheDocument()
  })
})
