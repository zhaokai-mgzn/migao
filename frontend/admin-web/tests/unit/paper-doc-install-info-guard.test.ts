// case_ids: OR-070, UI-053, UI-061, UI-062
/**
 * 类级守卫（issue #10005）：订单的安装小区 / 安装位置必须在三份正文纸面都可见 ——
 * 报价单 / 销售单 / 加工单（含面料单）都要从 `@/lib/install-info` 同一读取口取值，
 * 并各自展示「安装小区」「安装位置」两个标签。
 *
 * 病理：这两个字段自 issue #7856 起已在订单详情与水洗唛 / 入库标签上，但报价单 / 销售单 /
 * 加工单的正文纸面全部漏印，客户 / 车间拿到纸看不到安装信息。
 *
 * 判据：
 * 1. 三份单据都 import `installCommunityText` / `installRoomText`（不许各自读字段、各自 trim）；
 * 2. 三份单据源码（去注释后）都出现「安装小区」「安装位置」；
 * 3. 红证：缺字段标签 / 缺 import ⇒ 必命中；注释里的说明不顶数。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripTsComments } from '../../scripts/print-doc-zero-fallback-scan.mjs'

const ROOT = process.cwd()

export const INSTALL_INFO_DOCS = [
  'src/components/orders/QuotationDoc.tsx',
  'src/components/orders/SalesDoc.tsx',
  'src/components/orders/ProcessingDoc.tsx',
  // 加工类型销售单（issue #11086）—— 安装小区 / 安装位置同一份读取口
  'src/components/orders/ProcessingSalesDoc.tsx',
] as const

const INSTALL_HELPERS = ['installCommunityText', 'installRoomText'] as const

/** 一份单据的安装信息展示违规点；空数组 = 合规 */
export function installInfoFindings(
  source: string,
  options: { requireCommunity?: boolean } = {}
): string[] {
  const code = stripTsComments(source)
  const hits: string[] = []
  const requireCommunity = options.requireCommunity !== false
  for (const helper of INSTALL_HELPERS) {
    if (helper === 'installCommunityText' && !requireCommunity) continue
    const importRe = new RegExp(
      `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*['"]@/lib/install-info['"]`
    )
    if (!importRe.test(code)) hits.push(`未从 @/lib/install-info import ${helper}`)
  }
  // issue #10911：报价单表头固定三行（订单号/日期；客户/电话/地址；物流/备注/制单人），不再印安装小区
  if (requireCommunity && !code.includes('安装小区')) hits.push('纸面缺少「安装小区」')
  if (!code.includes('安装位置')) hits.push('纸面缺少「安装位置」')
  return hits
}

describe('纸面安装信息守卫（issue #10005）', () => {
  it('报价单 / 销售单 / 加工单都展示安装小区与安装位置，并共用 install-info 读取口', () => {
    for (const rel of INSTALL_INFO_DOCS) {
      expect(
        installInfoFindings(readFileSync(join(ROOT, rel), 'utf-8'), {
          requireCommunity: rel !== 'src/components/orders/QuotationDoc.tsx',
        }),
        rel
      ).toEqual([])
    }
  })

  it('红证：漏掉安装小区 / 安装位置 / 读取口 import ⇒ 必命中', () => {
    const bad = `
      import { installCommunityText, installRoomText } from '@/lib/install-info'
      const text = installRoomText(item.installRoom)
    `
    expect(installInfoFindings(bad)).toEqual(['纸面缺少「安装小区」', '纸面缺少「安装位置」'])
    const commentOnly = `
      // 安装小区 / 安装位置
      import { installCommunityText, installRoomText } from '@/lib/install-info'
      const text = installRoomText(item.installRoom)
    `
    expect(installInfoFindings(commentOnly)).toContain('纸面缺少「安装小区」')
    const noImport = `
      const a = '安装小区'
      const b = '安装位置'
    `
    expect(installInfoFindings(noImport)).toEqual([
      '未从 @/lib/install-info import installCommunityText',
      '未从 @/lib/install-info import installRoomText',
    ])
  })
})
