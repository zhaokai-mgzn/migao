'use client'

import { MigrationWizard } from '@/components/migration/MigrationWizard'
import { migrationApi } from '@/lib/migration-api'

/**
 * 历史订单导入（issue #9761）—— 迁移工作台的订单页。
 *
 * 历史归档口径：状态=已完成、来源=迁移；不扣库存、不进生产、不生成待收款。
 * 一行 = 一个订单明细（订单级字段在每行重复），由服务端按旧订单号分组并校验一致。
 * 商品本期不导入：货号必须命中已存在的 SKU。
 */
function todayYmd(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export default function OrderImportPage() {
  return (
    <MigrationWizard
      config={{
        title: '历史订单导入',
        subtitle: '把旧系统订单批量迁进来：先确认列对应关系、试运行看清结果，再正式导入（重复导入同一份文件不会重复创建）',
        backHref: '/orders',
        backLabel: '返回销售订单',
        fileInputLabel: '选择历史订单 Excel',
        uploadHint: '支持 .xlsx / .xls。上传后只读取表头与少量示例，不会写入订单。',
        targetLabel: '订单信息',
        idNote: (
          <>
            <strong className="text-neutral-800">旧订单号是唯一识别号</strong>
            ：同一份文件重跑不会重复导入。历史订单按「已完成」归档，<strong>不扣库存、不进生产、不生成待收款</strong>；
            本批只导入历史订单，不含商品主数据 —— 这些货号要先在「商品」里建好。
          </>
        ),
        previewHint: '试运行只检查文件与货号，不会写订单；确认结果无误后再正式导入。',
        commitConfirmTitle: '确认正式导入历史订单？',
        commitConfirmBody: (report) => (
          <>
            <p>
              将处理 <strong>{report.total}</strong> 张订单：新建 {report.newCount} 张、已存在跳过{' '}
              {report.skipCount} 张。
            </p>
            <p className="text-neutral-500">
              历史订单会按「已完成」归档：不扣库存、不进生产、不生成待收款。
            </p>
          </>
        ),
        unit: '张',
        failureUnit: '张',
        totalUnit: '张订单',
        rowHeaders: ['旧订单号', '客户', '金额 / 行数'],
        renderRowCells: (row) => [String(row.key ?? '-'), String(row.label ?? '-'), String(row.detail ?? '-')],
        // 导入成功后给结果入口（issue #9774，主流做法）：订单列表默认筛「近一个月」，
        // 而历史单 created_at 是旧日期 ⇒ 不放宽时间范围，商家点进去看不见会以为没导成功。
        commitLink: {
          href: `/orders?startDate=2000-01-01&endDate=${todayYmd()}`,
          label: '查看已导入订单',
          hint: '订单列表默认只显示近一个月，这里已把时间范围放宽到「全部历史」',
        },
        api: {
          analyze: migrationApi.orderAnalyze,
          preview: (file, mapping) => migrationApi.orderPreview(file, mapping),
          commit: (file, mapping) => migrationApi.orderCommit(file, mapping),
        },
      }}
    />
  )
}
