// case_ids: MIG-017, MIG-018, MIG-019
//
// 迁移助手共用四步动线（issue #9761）的组件级判据：
// - 上传后预选 AI 建议、必填列门禁；
// - 改映射 ⇒ 上一次试运行作废（正式导入重新不可点）；
// - 试运行前正式导入不可用；确认弹窗后才调用 commit。

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MigrationWizard, type MigrationWizardConfig } from '@/components/migration/MigrationWizard'

vi.mock('next/link', () => {
  function MockLink({ href, children }: { href: string; children: React.ReactNode }) {
    return <a href={href}>{children}</a>
  }
  MockLink.displayName = 'MockLink'
  return { default: MockLink }
})

const analysis = {
  headers: ['货品编码', '库存数量'],
  samples: [['SKU-1', '12.5']],
  totalRows: 1,
  fields: [
    { key: 'skuCode', label: '货号', required: true, type: 'string', aliases: ['货品编码'] },
    { key: 'quantity', label: '剩余米数', required: true, type: 'decimal', aliases: ['库存数量'] },
  ],
  suggestions: [
    { sourceIndex: 0, sourceHeader: '货品编码', targetField: 'skuCode', confidence: 0.95, reason: '货号' },
    { sourceIndex: 1, sourceHeader: '库存数量', targetField: 'quantity', confidence: 0.9, reason: '数量' },
  ],
  aiDegraded: false,
  aiMessage: '',
}

const previewReport = {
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
  runId: 'mig-inv-x',
  message: '全部 1 行通过校验',
  rows: [{ rowNo: 2, key: 'SKU-1', label: '', detail: '12.5 米', action: 'NEW', message: '将建账' }],
}

const commitReport = {
  ...previewReport,
  mode: 'commit',
  newCount: 0,
  createdCount: 1,
  rows: [{ ...previewReport.rows[0], action: 'CREATED', message: '已建账' }],
}

function makeFile(): File {
  return new File(['x'], 'stock.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

function makeConfig(overrides: Partial<MigrationWizardConfig> = {}): MigrationWizardConfig {
  return {
    title: '测试迁移',
    subtitle: '测试',
    backHref: '/',
    backLabel: '返回',
    fileInputLabel: '选择测试 Excel',
    uploadHint: '支持 .xlsx',
    targetLabel: '库存信息',
    idNote: <>全或无</>,
    previewHint: '试运行不写库',
    commitConfirmTitle: '确认正式导入测试？',
    commitConfirmBody: (report) => <p>将处理 {report.total} 行</p>,
    unit: '行',
    rowHeaders: ['货号', '缸号', '数量'],
    renderRowCells: (row) => [String(row.key ?? '-'), String(row.label ?? '-'), String(row.detail ?? '-')],
    api: {
      analyze: vi.fn().mockResolvedValue({ data: { data: analysis } }),
      preview: vi.fn().mockResolvedValue({ data: { data: previewReport } }),
      commit: vi.fn().mockResolvedValue({ data: { data: commitReport } }),
    },
    ...overrides,
  }
}

async function upload(config: MigrationWizardConfig): Promise<void> {
  render(<MigrationWizard config={config} />)
  fireEvent.change(screen.getByLabelText('选择测试 Excel'), { target: { files: [makeFile()] } })
  await screen.findByTestId('import-mapping')
}

describe('MigrationWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('预选 AI 建议、必填列门禁，改映射后作废试运行', async () => {
    const config = makeConfig()
    await upload(config)

    expect((screen.getByTestId('import-map-0') as HTMLSelectElement).value).toBe('skuCode')
    expect((screen.getByTestId('import-map-1') as HTMLSelectElement).value).toBe('quantity')
    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')
    expect(config.api.preview).toHaveBeenCalledWith(expect.any(File), { skuCode: 0, quantity: 1 }, false)
    expect(screen.getByRole('button', { name: '正式导入' })).not.toBeDisabled()

    // 改映射 ⇒ 上一次试运行作废；没有重新试运行不许正式导入（确认弹窗读数必须与写入同源）
    fireEvent.change(screen.getByTestId('import-map-0'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()
    expect(screen.queryByTestId('import-preview-summary')).not.toBeInTheDocument()
  })

  it('置信度低于 0.7 的 AI 建议不预选（语义可疑的列交给用户显式选）', async () => {
    const config = makeConfig()
    config.api.analyze = vi.fn().mockResolvedValue({
      data: {
        data: {
          ...analysis,
          suggestions: [
            { sourceIndex: 0, sourceHeader: '色号', targetField: 'dyeLot', confidence: 0.6, reason: '语义不完全一致' },
          ],
        },
      },
    })
    await upload(config)

    expect((screen.getByTestId('import-map-0') as HTMLSelectElement).value).toBe('')
    // 建议仍然可见（含置信度与理由），只是不替用户选
    expect(screen.getByText(/置信度 60%/)).toBeInTheDocument()
  })

  it('试运行有错误行 ⇒ 正式导入不可点且说明原因（不再给「可正式导入」的假信号）', async () => {
    const config = makeConfig()
    config.api.preview = vi.fn().mockResolvedValue({
      data: {
        data: {
          ...previewReport,
          newCount: 2,
          errorCount: 1,
          failedCount: 0,
          message: '共 3 行，1 行未通过校验 ⇒ 正式导入将一行都不写',
        },
      },
    })
    await upload(config)

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')

    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()
    expect(screen.getByText(/有 1 行未通过校验，按逐行原因修正后再导入/)).toBeInTheDocument()
    expect(screen.queryByText('已试运行，可正式导入')).not.toBeInTheDocument()
  })

  it('全部已存在（新建 0 / 跳过 N）⇒ 正式导入不可点，提示无需再次导入', async () => {
    const config = makeConfig()
    config.api.preview = vi.fn().mockResolvedValue({
      data: { data: { ...previewReport, newCount: 0, skipCount: 2, errorCount: 0 } },
    })
    await upload(config)

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')

    expect(screen.getByRole('button', { name: '正式导入' })).toBeDisabled()
    expect(screen.getByText(/没有要新建的行（已全部导入过），无需再次导入/)).toBeInTheDocument()
  })

  it('配置了 commitLink ⇒ 导入成功后给出结果入口（带放宽时间范围）', async () => {
    const config = makeConfig({
      commitLink: { href: '/orders?startDate=2000-01-01&endDate=2026-12-08', label: '查看已导入订单' },
    })
    await upload(config)

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')
    fireEvent.click(screen.getByRole('button', { name: '正式导入' }))
    const dialog = await screen.findByRole('dialog', { name: '确认正式导入测试？' })
    fireEvent.click(within(dialog).getByTestId('import-confirm-commit'))
    await screen.findByTestId('import-commit-summary')

    const link = screen.getByTestId('import-commit-link')
    expect(link.querySelector('a')).toHaveAttribute('href', '/orders?startDate=2000-01-01&endDate=2026-12-08')
    expect(link).toHaveTextContent('查看已导入订单')
  })

  it('试运行后确认才调用 commit，并展示逐行结果', async () => {
    const config = makeConfig()
    await upload(config)

    fireEvent.click(screen.getByRole('button', { name: '试运行' }))
    await screen.findByTestId('import-preview-summary')
    fireEvent.click(screen.getByRole('button', { name: '正式导入' }))

    const dialog = await screen.findByRole('dialog', { name: '确认正式导入测试？' })
    expect(within(dialog).getByText(/将处理 1 行/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByTestId('import-confirm-commit'))

    await waitFor(() => expect(config.api.commit).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('import-commit-summary')).toHaveTextContent('新建 1 行')
    expect(screen.getByText('已建账')).toBeInTheDocument()
  })
})
