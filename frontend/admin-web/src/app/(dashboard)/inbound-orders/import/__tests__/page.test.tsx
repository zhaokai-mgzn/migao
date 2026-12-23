// case_ids: MIG-017
//
// 期初库存导入页（issue #9761）的页面动线判据：
// - 任意表头上传后渲染映射表，必填列有标记，AI 建议预选；
// - 试运行展示「全或无」口径与逐行结果，不调用正式导入；
// - 正式导入在试运行前不可用，确认后调用 commit（只传 file + mapping），并展示导入标识。

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mockAnalyze = vi.fn()
const mockPreview = vi.fn()
const mockCommit = vi.fn()

vi.mock('@/lib/migration-api', () => ({
  migrationApi: {
    inventoryAnalyze: (...args: unknown[]) => mockAnalyze(...args),
    inventoryPreview: (...args: unknown[]) => mockPreview(...args),
    inventoryCommit: (...args: unknown[]) => mockCommit(...args),
  },
}))

vi.mock('next/link', () => {
  function MockLink({ href, children }: { href: string; children: React.ReactNode }) {
    return <a href={href}>{children}</a>
  }
  MockLink.displayName = 'MockLink'
  return { default: MockLink }
})

import InventoryImportPage from '@/app/(dashboard)/inbound-orders/import/page'

const analyzeResult = {
  headers: ['货品编码', '库存数量', '缸号'],
  samples: [['SKU-1', '12.5', '缸A']],
  totalRows: 2,
  fields: [
    { key: 'skuCode', label: '货号', required: true, type: 'string', aliases: ['货品编码'] },
    { key: 'quantity', label: '剩余米数', required: true, type: 'decimal', aliases: ['库存数量'] },
    { key: 'dyeLot', label: '缸号', required: false, type: 'string', aliases: ['缸号'] },
  ],
  suggestions: [
    {
      sourceIndex: 0,
      sourceHeader: '货品编码',
      targetField: 'skuCode',
      confidence: 0.95,
      reason: '列名匹配货号',
    },
    {
      sourceIndex: 1,
      sourceHeader: '库存数量',
      targetField: 'quantity',
      confidence: 0.9,
      reason: '列名匹配数量',
    },
  ],
  aiDegraded: false,
  aiMessage: '',
}

const previewResult = {
  mode: 'preview',
  total: 2,
  newCount: 2,
  updateCount: 0,
  skipCount: 0,
  errorCount: 0,
  warnCount: 0,
  createdCount: 0,
  updatedCount: 0,
  skippedCount: 0,
  failedCount: 0,
  runId: 'mig-inv-abc',
  message: '全部 2 行通过校验：正式导入将建一张期初入库单并过账（全或无）',
  rows: [
    { rowNo: 2, key: 'SKU-1', label: '缸A', detail: '0.5 米', action: 'NEW', message: '将建账' },
    { rowNo: 3, key: 'SKU-2', label: '', detail: '3 米', action: 'NEW', message: '将建账' },
  ],
}

const commitResult = {
  ...previewResult,
  mode: 'commit',
  createdCount: 2,
  newCount: 0,
  message: '已建账并过账：单号 RK-20261208-001，共 2 个批次（库存已加）',
  rows: previewResult.rows.map((row) => ({ ...row, action: 'CREATED', message: '已建账' })),
}

function makeFile(): File {
  return new File(['x'], 'stock.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

async function upload(file: File): Promise<void> {
  fireEvent.change(screen.getByLabelText('选择库存 Excel'), { target: { files: [file] } })
  await screen.findByTestId('import-mapping')
}

describe('期初库存导入', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAnalyze.mockResolvedValue({ data: { data: analyzeResult } })
    mockPreview.mockResolvedValue({ data: { data: previewResult } })
    mockCommit.mockResolvedValue({ data: { data: commitResult } })
  })

  it('上传后预选 AI 建议，并强调「全或无」与必填列', async () => {
    render(<InventoryImportPage />)
    const file = makeFile()
    await upload(file)

    expect(mockAnalyze).toHaveBeenCalledWith(file)
    expect(screen.getByRole('heading', { name: '2. 确认列映射' })).toBeInTheDocument()
    expect((screen.getByTestId('import-map-0') as HTMLSelectElement).value).toBe('skuCode')
    expect((screen.getByTestId('import-map-1') as HTMLSelectElement).value).toBe('quantity')
    expect((screen.getByTestId('import-map-2') as HTMLSelectElement).value).toBe('')
    expect(screen.getByText(/全或无/)).toBeInTheDocument()
    expect(screen.getByText('置信度 95%')).toBeInTheDocument()
  })

  it('试运行展示逐行结果与批次口径，且不调用正式导入', async () => {
    render(<InventoryImportPage />)
    await upload(makeFile())

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))

    const summary = await screen.findByTestId('import-preview-summary')
    expect(summary).toHaveTextContent('共 2 行')
    expect(summary).toHaveTextContent('新建 2')
    expect(summary).toHaveTextContent('错误 0')
    expect(screen.getByText('0.5 米')).toBeInTheDocument()
    expect(within(screen.getByTestId('import-preview-rows')).getAllByText('将建账')).toHaveLength(2)
    expect(mockPreview.mock.calls[0][1]).toEqual({ skuCode: 0, quantity: 1 })
    expect(mockCommit).not.toHaveBeenCalled()
  })

  it('正式导入在试运行前不可用；确认后只传 file + mapping，并展示导入标识', async () => {
    render(<InventoryImportPage />)
    const file = makeFile()
    await upload(file)

    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '正式导入' })).not.toBeDisabled(),
    )

    fireEvent.click(screen.getByRole('button', { name: '正式导入' }))
    const dialog = await screen.findByRole('dialog', { name: '确认正式导入期初库存？' })
    expect(dialog).toHaveTextContent('将登记')
    fireEvent.click(screen.getByTestId('import-confirm-commit'))

    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1))
    expect(mockCommit.mock.calls[0][0]).toBe(file)
    expect(mockCommit.mock.calls[0][1]).toEqual({ skuCode: 0, quantity: 1 })

    const summary = await screen.findByTestId('import-commit-summary')
    expect(summary).toHaveTextContent('新建 2 行')
    expect(summary).toHaveTextContent('导入标识')
    expect(within(screen.getByTestId('import-commit-rows')).getAllByText('已建账')).toHaveLength(2)
  })
})
