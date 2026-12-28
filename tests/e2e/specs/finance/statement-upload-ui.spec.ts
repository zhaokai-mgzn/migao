// case_ids: FN-008
/**
 * 账单流水：账单图片上传区对齐商品图片识别（issue #10776）
 *
 * 真实浏览器判据（fixture 模式，页面数据 mock）：
 * 1. 原生文件输入不再直接露出（`hidden`），入口是「拍照 / 上传图片」按钮；
 * 2. 未选图时「上传并识别」不可点；
 * 3. 选图后出现已选草稿预览条（缩略图 + 「已选 N 张」），识别按钮变为可点。
 */
import path from 'node:path'
import { test, expect } from '../../fixtures'
import type { Page } from '@playwright/test'

async function mockFinanceApis(page: Page) {
  const ok = (data: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, code: 200, data }),
  })
  // 顺序要紧：Playwright 后注册的 route 优先 ⇒ 兜底先注册，具体端点后注册
  // 兜底 admin 读接口（通知 / 权限 / 其它页头请求），避免未 mock 的接口弹「网络连接失败」
  await page.route('**/api/admin/**', (route) => route.fulfill(ok(null)))
  await page.route('**/api/admin/finance/**', (route) => route.fulfill(ok(null)))
  await page.route('**/api/admin/finance/statement-lines**', (route) =>
    route.fulfill(ok({ items: [], total: 0 })),
  )
}

test('账单流水：隐藏文件输入 + 拍照/上传图片按钮 + 已选草稿预览（issue #10776）', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await mockFinanceApis(page)
  await page.goto('/finance')
  await page.getByTestId('finance-tab-statement').click()
  await expect(page.getByTestId('statement-reconciliation-panel')).toBeVisible()

  // 判据 1：原生文件输入隐藏；入口是按钮；识别按钮未选图时禁用
  await expect(page.getByTestId('statement-image-input')).toBeHidden()
  await expect(page.getByTestId('statement-image-pick')).toContainText('拍照 / 上传图片')
  await expect(page.getByTestId('statement-recognize')).toBeDisabled()
  await expect(page.locator('input[type="file"]:not(.hidden)')).toHaveCount(0)

  // 判据 2 / 3：选图后出现草稿预览条，识别按钮可点
  await page
    .getByTestId('statement-image-input')
    .setInputFiles(path.join(__dirname, '../../fixtures/test-image.png'))
  await expect(page.getByTestId('statement-image-draft')).toBeVisible()
  await expect(page.getByTestId('statement-image-draft-summary')).toContainText('已选 1 张')
  await expect(page.getByTestId('statement-image-draft-thumb-0')).toBeVisible()
  await expect(page.getByTestId('statement-recognize')).toBeEnabled()

  await page.screenshot({ path: test.info().outputPath('statement-upload.png'), fullPage: true })
})
