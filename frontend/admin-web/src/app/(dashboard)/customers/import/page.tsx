'use client'

import { MigrationWizard, type MigrationWizardApi, type MigrationWizardApiResult } from '@/components/migration/MigrationWizard'
import { customerImportApi } from '@/lib/customer-import-api'
import type { CustomerImportRow } from '@/types/customer-import'
import type { MigrationAnalyzeResult, MigrationReport } from '@/types/migration'

/**
 * 客户主数据导入（issue #8295）—— 迁移工作台的客户页。
 *
 * 动线本体已抽到 `MigrationWizard`（issue #9761 起客户/库存/订单共用）；
 * 本文件只保留客户特有的文案、列与「更新已存在」选项，避免三份 600 行动线各自漂移。
 */

const asMigration = <T,>(promise: Promise<unknown>): Promise<MigrationWizardApiResult<T>> =>
  promise as unknown as Promise<MigrationWizardApiResult<T>>

const api: MigrationWizardApi = {
  analyze: (file) => asMigration<MigrationAnalyzeResult>(customerImportApi.analyzeImport(file)),
  preview: (file, mapping, updateExisting) =>
    asMigration<MigrationReport>(customerImportApi.previewImport(file, mapping, updateExisting)),
  commit: (file, mapping, updateExisting) =>
    asMigration<MigrationReport>(customerImportApi.commitImport(file, mapping, updateExisting)),
}

export default function CustomerImportPage() {
  return (
    <MigrationWizard
      config={{
        title: '客户主数据导入',
        subtitle: '把旧系统客户档案批量迁进来：先确认列对应关系、试运行看清结果，再正式导入',
        backHref: '/customers',
        backLabel: '返回客户列表',
        fileInputLabel: '选择旧系统客户 Excel',
        uploadHint: '支持 .xlsx / .xls。上传后只读取表头与少量示例，不会写入客户数据。',
        targetLabel: '客户信息',
        idNote: (
          <>
            <strong className="text-neutral-800">旧系统客户ID 是唯一识别号</strong>
            ：同一份文件重复导入不会重复创建客户；缺这一列的行会报错。请先在旧系统导出时确认这一列存在。
          </>
        ),
        previewHint: '试运行只检查文件，不会写入任何数据；确认结果无误后再正式导入。',
        commitConfirmTitle: '确认正式导入客户？',
        commitConfirmBody: (report) => (
          <>
            <p>
              将处理 <strong>{report.total}</strong> 行：新建 {report.newCount} 位，更新{' '}
              {report.updateCount} 位，跳过 {report.skipCount} 行。
            </p>
            <p className="text-neutral-500">
              已存在的客户会按旧系统客户ID 匹配；正式导入会写入客户主数据，请确认文件和列映射无误。
            </p>
          </>
        ),
        unit: '位',
        failureUnit: '行',
        totalUnit: '行',
        updateExisting: {
          label: '更新已存在的客户（按旧系统客户ID）',
          hint: '关闭时，已存在的客户会跳过；打开后会用本次文件更新这些客户的资料。',
        },
        rowHeaders: ['旧系统客户ID', '客户名称', '手机号'],
        renderRowCells: (row) => {
          const data = row as unknown as CustomerImportRow
          return [data.externalId || '-', data.displayName || '-', data.phone || '-']
        },
        api,
      }}
    />
  )
}
