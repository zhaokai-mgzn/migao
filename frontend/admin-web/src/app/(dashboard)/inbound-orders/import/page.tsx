'use client'

import { MigrationWizard } from '@/components/migration/MigrationWizard'
import { migrationApi } from '@/lib/migration-api'

/**
 * 期初库存导入（issue #9761）—— 迁移工作台的库存页。
 *
 * 与「期初建账导入」（固定模板，`InboundOrderController`）的差别只有一个：**表头不固定**。
 * 写入语义完全相同：全或无、一张 source=opening 的期初入库单、同一份文件重跑幂等。
 */
export default function InventoryImportPage() {
  return (
    <MigrationWizard
      config={{
        title: '期初库存导入',
        subtitle: '把旧系统库存批量迁进来：先确认列对应关系、试运行看清结果，再一次性建账',
        backHref: '/inbound-orders',
        backLabel: '返回入库单',
        fileInputLabel: '选择库存 Excel',
        uploadHint: '支持 .xlsx / .xls。上传后只读取表头与少量示例，不会写入库存。',
        targetLabel: '库存信息',
        idNote: (
          <>
            <strong className="text-neutral-800">库存是资金级数据，整批全或无</strong>
            ：任意一行不通过就一行都不写、库存一分未动；同一份文件重跑不会重复建账。
          </>
        ),
        previewHint: '试运行只检查文件，不会建账、不会动库存；确认结果无误后再正式导入。',
        commitConfirmTitle: '确认正式导入期初库存？',
        commitConfirmBody: (report) => (
          <>
            <p>
              将登记 <strong>{report.total}</strong> 个批次（{report.newCount} 行通过校验）。
            </p>
            <p className="text-neutral-500">
              正式导入会建一张期初入库单并<strong>直接过账</strong>：库存按登记的剩余米数增加。请确认文件和列映射无误。
            </p>
          </>
        ),
        unit: '行',
        failureUnit: '行',
        totalUnit: '行',
        rowHeaders: ['货号', '缸号', '剩余米数'],
        renderRowCells: (row) => [String(row.key ?? '-'), String(row.label ?? '-'), String(row.detail ?? '-')],
        api: {
          analyze: migrationApi.inventoryAnalyze,
          preview: (file, mapping) => migrationApi.inventoryPreview(file, mapping),
          commit: (file, mapping) => migrationApi.inventoryCommit(file, mapping),
        },
      }}
    />
  )
}
