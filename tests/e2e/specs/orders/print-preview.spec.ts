// case_ids: UI-027, UI-134, UI-062, UI-135, UI-190
/**
 * 打印链路（issue #5914）—— 真实浏览器判据。
 *
 * 这层要回答的是 vitest / jsdom 答不了的四件事（`migao-dev-flow` §15.3）：
 *
 * ① **`window.print()` 触发的那一刻，DOM 里目标已置位吗** —— 旧写法（同 tick
 *    `setState` + `print`）实测 `beforeprint:TARGET_MISSING` ⇒ **首次打印一张空白纸**；
 * ② **同页四份单据时纸型是哪一张** —— 同一文档多条 `@page` ⇒ 最后声明的那条赢
 *    （旧实现点「打印发货单」出纸 240.96×140.04mm = 销售单的三联纸）；
 * ③ **非目标单据会不会一起上纸**（`visibility:hidden` 仍占版面 ⇒ 空白页）；
 * ④ **截图复制到底有没有产出真实尺寸的 PNG**（`SVG foreignObject` 这条链路只有真浏览器跑得通）。
 *
 * ⑤ issue #7891（用户 2026-10-27「把销售单左上角的扫码报工二维码迁移到加工单打印上」）：
 *    扫码报工码在**加工单**纸面的左上角（有码出图 / 缺码不画 / 短码不上纸），**销售单**纸面不再有它。
 *    ⚠️ 加工单只在「加工单生产明细」页上纸（issue #7870）⇒ 那两条用例进生产明细页，
 *    本机**未执行**（e2e 不进本地验证回路）。
 *
 * fixture 模式（`E2E_MOCK_AUTH`）：认证与订单接口全部 mock，不依赖后端与真实数据。
 */
import { test, expect } from '../../fixtures'

const ORDER_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'

/** 打开「打印设置」（技术参数/打印机登记默认收起；2026-12-16 界面简化） */
async function openPrintSettings(page: import('@playwright/test').Page) {
  const toggle = page.getByTestId('print-settings-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
}

const buildItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `item-${i + 1}`,
    productId: `p-${i + 1}`,
    productName: `布艺遮光帘${i + 1}`,
    // issue #6869：纸面身份走响应真字段（`skuCode` + `processingInfo.colorName/doorWidth`）
    skuCode: `00${i + 1}`,
    quantity: 12.5,
    unitPrice: 100,
    amount: 1250,
    subtotal: 1250,
    processingInfo: { colorName: '米白', doorWidth: '2.8米' },
  }))

const baseOrder = (itemCount = 3) => ({
  id: ORDER_ID,
  orderNo: 'ORD20261001001',
  customerName: '张三',
  customerPhone: '13800138000',
  customerAddress: '浙江省杭州市余杭区某某路 1 号',
  totalAmount: 3750,
  actualAmount: 3750,
  discountAmount: 0,
  status: 'shipped',
  hasProcessing: false,
  createdAt: '2026-10-01T10:00:00+08:00',
  remark: '客户要求工作日送达',
  items: buildItems(itemCount),
  processingItems: [],
})

/** 订单详情所需的全部旁路接口（fixture 模式无后端） */
async function mockOrderApi(
  page: any,
  order: Record<string, unknown>,
  paymentQrcodes: Record<string, unknown> = {}
) {
  await page.route('**/api/admin/orders/**/shipments', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { order_id: ORDER_ID, order_no: order.orderNo, status: 'shipped', shipments: [] },
      }),
    })
  )
  await page.route('**/api/admin/orders/**', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: order }),
    })
  )
  await page.route('**/api/admin/settings/payment-qrcodes**', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: paymentQrcodes }),
    })
  )
  await page.route('**/api/admin/notifications**', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items: [], total: 0, unreadCount: 0 } }),
    })
  )
}

test.describe('商家后台打印链路（UI-026 / issue #5914）', () => {
  test('① 点「打印」时目标已置位：beforeprint 抓到的不是空白纸（旧实现 = NONE）—— 销售单已改 PDF 通道，用报价单验 HTML 打印', async ({ page }) => {
    await mockOrderApi(page, baseOrder())
    await page.goto(`/orders/${ORDER_ID}`)

    // 在**真浏览器**里抓 print 那一刻的 DOM（`window.print()` 在无头模式会静默返回，
    // 但 `beforeprint` 照常派发 —— 这正是旧实现出空白纸的那个时刻）
    await page.evaluate(() => {
      const marks: string[] = []
      ;(window as unknown as { __printMarks: string[] }).__printMarks = marks
      window.addEventListener('beforeprint', () => {
        const targets = Array.from(document.querySelectorAll('[data-print-target]'))
          .map((el) => el.getAttribute('data-print-target'))
          .join(',')
        marks.push(targets || 'NONE')
      })
    })

    await page.getByTestId('order-print-entry').click()
    // 打印前的**纸面自检层**（先看见再上纸）
    await expect(page.getByTestId('print-preview')).toBeVisible()
    // issue #9864：销售单改走 PDF 通道（不再 window.print）⇒ 用仍在 HTML 打印通道的报价单验本条
    await page.getByTestId('print-preview-doc-quotation').click()
    await page.getByTestId('print-preview-print').click()

    // 打印可能经异步素材等待（收款码）后才调用 window.print ⇒ 等 marks 到位，别在 effect 之前读空数组
    await expect
      .poll(
        () => page.evaluate(() => (window as unknown as { __printMarks: string[] }).__printMarks),
        { message: 'beforeprint 时目标没置位 ⇒ 目标单据拿不到 visibility 防御 ⇒ 空白纸' }
      )
      .toEqual(['quotation'])
  })

  test('①-3 🔴 销售单改走 PDF 通道（issue #9864）：不触发 window.print；新标签页打开 241×140mm 单页 PDF', async ({ page }) => {
    await mockOrderApi(page, baseOrder())
    await page.goto(`/orders/${ORDER_ID}`)
    await expect(page.getByTestId('order-print-entry')).toBeVisible()

    // 观测点：window.print 是否被调 / createObjectURL 产出了什么（不依赖无头浏览器的 PDF 查看器 UI）
    await page.evaluate(() => {
      ;(window as unknown as { __printCalls: number }).__printCalls = 0
      window.print = () => {
        ;(window as unknown as { __printCalls: number }).__printCalls += 1
      }
      const original = URL.createObjectURL.bind(URL)
      ;(window as unknown as { __pdfUrls: { url: string; type: string; size: number }[] }).__pdfUrls = []
      URL.createObjectURL = (blob: Blob) => {
        const url = original(blob)
        ;(window as unknown as { __pdfUrls: { url: string; type: string; size: number }[] }).__pdfUrls.push({
          url,
          type: blob.type,
          size: blob.size,
        })
        return url
      }
    })

    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()
    // 默认选中的就是销售单（241×140）
    await expect(page.getByTestId('print-preview-doc-sales')).toHaveAttribute('aria-pressed', 'true')

    // 点击同步阶段 window.open('', '_blank') ⇒ 会有一个新页面（popup）
    const popupPromise = page.waitForEvent('popup')
    await page.getByTestId('print-preview-print').click()
    const popup = await popupPromise
    expect(popup).toBeTruthy()

    // 等异步截图 + PDF 生成完成，取到 blob URL（application/pdf）
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __pdfUrls: unknown[] }).__pdfUrls.length
          ),
        { message: 'PDF 通道应产出一个 application/pdf Blob' }
      )
      .toBe(1)

    const info = await page.evaluate(
      () => (window as unknown as { __pdfUrls: { url: string; type: string; size: number }[] }).__pdfUrls[0]
    )
    expect(info.type).toBe('application/pdf')
    // 241mm × 140mm @ 3x（96dpi 基准）≈ 2733×1587 的 JPEG ⇒ 体积远大于 10KB
    expect(info.size).toBeGreaterThan(10_000)

    // 真实浏览器里把 PDF 字节读出来验收：单页 + 241×140mm MediaBox + 内嵌 JPEG
    const pdf = await page.evaluate(async (url: string) => {
      const response = await fetch(url)
      const bytes = new Uint8Array(await response.arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i])
      return { head: text.slice(0, 8), text }
    }, info.url)
    expect(pdf.head).toContain('%PDF-1.4')
    expect(pdf.text).toContain('/MediaBox [0 0 683.15 396.85]')
    expect(pdf.text).toContain('/Count 1')
    expect(pdf.text).toContain('/Filter /DCTDecode')
    expect((pdf.text.match(/\/Type \/Page\b/g) || []).length).toBe(1)
    // 不退回 A4
    expect(pdf.text).not.toContain('595.28')
    expect(pdf.text).not.toContain('841.89')

    // 不调 window.print（销售单不再走 HTML 打印通道），并给出「点打印」指引（不是「打印成功」）
    expect(
      await page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls)
    ).toBe(0)
    await expect(page.getByText(/已在新标签页打开.*点右上角打印/).first()).toBeVisible()
  })

  test('①-4 销售单纸型可选（issue #9868）：切 A4 ⇒ 纸框 210×297mm + MediaBox 595.28×841.89；切回 241×140 ⇒ 683.15×396.85（真 Chrome）', async ({ page }) => {
    await mockOrderApi(page, baseOrder(2))
    await page.goto(`/orders/${ORDER_ID}`)
    await expect(page.getByTestId('order-print-entry')).toBeVisible()

    const installPdfProbe = async () => {
      await page.evaluate(() => {
        ;(window as unknown as { __printCalls: number }).__printCalls = 0
        window.print = () => {
          ;(window as unknown as { __printCalls: number }).__printCalls += 1
        }
        const original = URL.createObjectURL.bind(URL)
        ;(window as unknown as { __pdfUrls: string[] }).__pdfUrls = []
        URL.createObjectURL = (blob: Blob) => {
          const url = original(blob)
          ;(window as unknown as { __pdfUrls: string[] }).__pdfUrls.push(url)
          return url
        }
      })
    }

    const readPdfText = async (url: string) =>
      page.evaluate(async (blobUrl: string) => {
        const response = await fetch(blobUrl)
        const bytes = new Uint8Array(await response.arrayBuffer())
        let text = ''
        for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i])
        return text
      }, url)

    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()
    await openPrintSettings(page)
    // 默认 = 针式连续纸 241×140（选择器可见、可点、文案不露介质 id）
    const choice = page.getByTestId('print-media-choice')
    await expect(choice).toBeVisible()
    await expect(choice).toHaveAttribute('role', 'radiogroup')
    await expect(page.getByTestId('print-media-option-continuous-241x140')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /width:\s*241mm/)
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /min-height:\s*140mm/)

    // 切 A4 ⇒ 纸框真尺寸 210×297mm、可用 186×273mm、自检仍装得下（2 行明细）
    await page.getByTestId('print-media-option-a4').click()
    await expect(page.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('print-preview-media')).toContainText('210mm × 297mm')
    await expect(page.getByTestId('print-preview-media')).toContainText('可用 186mm × 273mm')
    await expect(page.getByTestId('print-preview-check')).toContainText('装得下')
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /width:\s*210mm/)
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /min-height:\s*297mm/)
    // 单据标签行的纸型读数也跟着变（不是仍显示 241×140）
    await expect(page.getByTestId('print-preview-doc-sales')).toContainText('210×297mm')

    // 刷新页面 ⇒ 切换后的 A4 已成为新的默认（localStorage 记住，真浏览器实测）
    await page.reload()
    await expect(page.getByTestId('order-print-entry')).toBeVisible()
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-media-option-a4')).toHaveAttribute('aria-checked', 'true')
    await openPrintSettings(page)
    await expect(page.getByTestId('print-preview-media')).toContainText('210mm × 297mm')

    // 点打印 ⇒ 新标签页 PDF 的 MediaBox 是 A4（595.28 × 841.89pt，/Count 1），不退回 241×140
    await installPdfProbe()
    let popupPromise = page.waitForEvent('popup')
    await page.getByTestId('print-preview-print').click()
    const a4Popup = await popupPromise
    expect(a4Popup).toBeTruthy()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __pdfUrls?: string[] }).__pdfUrls?.length ?? 0))
      .toBe(1)
    const a4Url = await page.evaluate(() => (window as unknown as { __pdfUrls: string[] }).__pdfUrls[0])
    const a4Text = await readPdfText(a4Url)
    expect(a4Text).toContain('/MediaBox [0 0 595.28 841.89]')
    expect(a4Text).toContain('/Count 1')
    expect((a4Text.match(/\/Type \/Page\b/g) || []).length).toBe(1)
    expect(a4Text).not.toContain('683.15')
    expect(a4Text).not.toContain('396.85')
    expect(await page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls)).toBe(0)

    // 切回 241×140 ⇒ 纸框 241×140，再打 ⇒ MediaBox 683.15 × 396.85
    await page.getByTestId('print-media-option-continuous-241x140').click()
    await expect(page.getByTestId('print-media-option-continuous-241x140')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /width:\s*241mm/)
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /min-height:\s*140mm/)
    popupPromise = page.waitForEvent('popup')
    await page.getByTestId('print-preview-print').click()
    const backPopup = await popupPromise
    expect(backPopup).toBeTruthy()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __pdfUrls?: string[] }).__pdfUrls?.length ?? 0))
      .toBe(2)
    const backUrl = await page.evaluate(() => (window as unknown as { __pdfUrls: string[] }).__pdfUrls[1])
    const backText = await readPdfText(backUrl)
    expect(backText).toContain('/MediaBox [0 0 683.15 396.85]')
    expect(backText).toContain('/Count 1')
    expect(backText).not.toContain('595.28')
    expect(backText).not.toContain('841.89')
    expect(await page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls)).toBe(0)
  })

  test('①-2 打印不跟状态挂钩（issue #7544）：已关闭的单子照样能打开打印层、能选单据、能出纸', async ({ page }) => {
    // 改前（#6434 的状态矩阵）`closed` / `refund` ⇒ **一张单据都打不出来**（入口被状态吃掉）
    await mockOrderApi(page, { ...baseOrder(), status: 'closed' })
    await page.goto(`/orders/${ORDER_ID}`)

    await page.evaluate(() => {
      const marks: string[] = []
      ;(window as unknown as { __printMarks: string[] }).__printMarks = marks
      window.addEventListener('beforeprint', () => {
        const targets = Array.from(document.querySelectorAll('[data-print-target]'))
          .map((el) => el.getAttribute('data-print-target'))
          .join(',')
        marks.push(targets || 'NONE')
      })
    })

    await page.getByTestId('order-print-entry').click()
    const docs = page.getByTestId('print-preview-docs')
    await expect(docs).toBeVisible()
    // 报价单 / 销售单都在选择器里（一单一签）。
    // 🔴 issue #7902：发货单**整体退场**（纸统一在销售订单详情出），加工单/水洗唛要**派单后**才出现
    // ⇒ 这张没有作业单的已关闭单子，标签行恰好两份。
    for (const target of ['sales', 'quotation']) {
      await expect(page.getByTestId(`print-preview-doc-${target}`)).toBeVisible()
    }
    await expect(page.getByTestId('print-preview-doc-shipment')).toHaveCount(0)
    await expect(page.getByTestId('print-preview-doc-processing')).toHaveCount(0)
    await expect(page.getByTestId('print-preview-doc-labels')).toHaveCount(0)
    await openPrintSettings(page)

    // 换单据 = 换预览：纸型读数跟着换（销售单三联纸 241×140 → 报价单 A4 210×297）
    await expect(page.getByTestId('print-preview-media')).toContainText('241mm × 140mm')
    await page.getByTestId('print-preview-doc-quotation').click()
    await expect(page.getByTestId('print-preview-media')).toContainText('210mm × 297mm')
    await expect(page.getByTestId('print-preview-doc-quotation')).toHaveAttribute('aria-pressed', 'true')

    // 出纸的仍是**所选**那一份
    await page.getByTestId('print-preview-print').click()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printMarks: string[] }).__printMarks))
      .toEqual(['quotation'])
  })

  test('② 同页单据只放一份上纸：文档里恰好一条 @page，且是本次那张纸（销售单改 PDF 通道，用报价单验）', async ({ page }) => {
    await mockOrderApi(page, baseOrder())
    await page.goto(`/orders/${ORDER_ID}`)
    await expect(page.getByTestId('order-print-entry')).toBeVisible()

    // 🔴 打印前：文档里**一条 @page 都没有**（没有任何单据在抢纸型）
    const before = await readPageRules(page)
    expect(before.count).toBe(0)

    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()

    // issue #9864：销售单改走 PDF 通道、不再发表 @page ⇒ 用仍在 HTML 打印通道的报价单验「一次只有一份上纸」
    await page.getByTestId('print-preview-doc-quotation').click()
    await page.getByTestId('print-preview-print').click()
    const after = await readPageRules(page)
    expect(after.count, `实测 @page 规则：${JSON.stringify(after.rules)}`).toBe(1)
    // ⚠️ 纸型读**样式文本**：Chrome 的 CSSOM **不序列化 `@page` 的 `size` 描述符**
    //    （实测 `rule.cssText` 只剩 `@page { margin: 6mm 12mm; }`），拿 cssText 判尺寸会假红
    const pageCss = await readStyleText(page)
    // ⚠️ 这行是 `frontend/admin-web/src/lib/print-media.json`（真值）的**镜像**：A4 的
    // `pageMargin` 自 issue #7309 起收口为 `0`（纸型边距 0 ⇒ 浏览器页眉页脚无处可画；
    // 版心内缩 12mm 改由单据容器 padding 承担）。漂移会被类级守卫 C2 / C10 抓住。
    expect(pageCss).toContain('@page { size: A4; margin: 0; }')

    // 打印媒体下：只有目标单据在版面上，兄弟单据既不显形也不占版面
    await page.emulateMedia({ media: 'print' })
    await page.waitForTimeout(600) // 等 transition-all 结束（见 shipment-doc.spec.ts 的同款说明）
    // ⚠️ 选择器必须精确到「**上纸那一份**」：预览层里还有一份不带 target 的副本
    await expect(page.locator('.quotation-print-area[data-print-target="quotation"]')).toBeVisible()
    // 而预览副本在打印媒体下**不上纸**（这条防的是「一次出两份」）
    await expect(page.locator('.print-preview-doc .quotation-print-area')).toBeHidden()
    // 销售单已改 PDF 通道：不再有页级 HTML 实例；它在预览层里的那份也被打印隔离隐藏
    await expect(page.locator('.sales-print-area[data-print-target="sales"]')).toHaveCount(0)
    await expect(page.locator('.print-preview-doc .sales-print-area')).toBeHidden()
    // 发货单已退场 ⇒ 整份文档里没有这个容器
    await expect(page.locator('.shipment-print-area')).toHaveCount(0)
    // 🔴 加工单（A4）要**派单后**才挂（issue #7902）：这张没有作业单的单子文档里一份都没有
    await expect(page.locator('.processing-print-area')).toHaveCount(0)
  })

  test('③ 纸面自检：明细行装得下 / 装不下都要说清楚（销售单单联 128mm）', async ({ page }) => {
    // 8 行明细：实测内容 ≈136.5mm > 单联可用 128mm ⇒ 必须报溢出（旧实现是**静默裁掉**金额与收款码）
    await mockOrderApi(page, baseOrder(8))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await openPrintSettings(page)

    const media = page.getByTestId('print-preview-media')
    await expect(media).toContainText('241mm × 140mm')
    await expect(media).toContainText('217mm × 128mm')
    await expect(page.getByTestId('print-preview-check')).toContainText('超出')
  })

  test('③ 3 行明细装得下 ⇒ 不许报溢出（判据不是「恒报警」）', async ({ page }) => {
    await mockOrderApi(page, baseOrder(3))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview-check')).toContainText('装得下')
  })

  test('⑥ 10 套报价单 A4 一页装下（issue #10475：自适应紧凑版式）', async ({ page }) => {
    await mockOrderApi(page, baseOrder(10))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await page.getByTestId('print-preview-doc-quotation').click()
    await openPrintSettings(page)
    await expect(page.locator('.print-preview-doc .quotation-print-area')).toHaveAttribute('data-density', 'compact')
    await expect(page.getByTestId('print-preview-check')).toContainText('装得下')
    await expect(page.getByTestId('print-preview-measure')).toContainText('预计 1 页')
  })

  test('⑥-2 10 套销售单切 A4 ⇒ 紧凑版式一页装下（issue #10475）', async ({ page }) => {
    await mockOrderApi(page, baseOrder(10))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await page.getByTestId('print-preview-doc-sales').click()
    await openPrintSettings(page)
    await page.getByTestId('print-media-option-a4').click()
    await expect(page.locator('.print-preview-doc .sales-print-area')).toHaveAttribute('data-density', 'compact')
    await expect(page.getByTestId('print-preview-check')).toContainText('装得下')
    await expect(page.getByTestId('print-preview-measure')).toContainText('预计 1 页')
  })

  test('④ 复制截图：剪贴板拿到**真尺寸**的 PNG（241×140 的三联纸单据）', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await mockOrderApi(page, baseOrder(2))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()

    await page.getByTestId('print-preview-capture').click()
    await expect(page.getByText(/已复制|已改为下载/)).toBeVisible()

    const shot = await page.evaluate(async () => {
      const items = await navigator.clipboard.read()
      const png = items.find((item) => item.types.includes('image/png'))
      if (!png) return { ok: false as const, types: items.flatMap((i) => i.types) }
      const blob = await png.getType('image/png')
      const bitmap = await createImageBitmap(blob)
      // 🔴 内容必须**铺满整张纸**：预览里纸框被 scale 缩放适配屏幕，若截图把那个 transform
      // 一起内联进去，画面会缩在左上角、四周留白 —— 而画布尺寸断言**看不出来**。
      // 这条按非白像素的包围盒判（真尺寸截图的边框/文字应当铺满整幅）。
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let minX = canvas.width
      let minY = canvas.height
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < canvas.height; y += 2) {
        for (let x = 0; x < canvas.width; x += 2) {
          const i = (y * canvas.width + x) * 4
          const ink = data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235
          if (!ink) continue
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
      return {
        ok: true as const,
        size: blob.size,
        width: bitmap.width,
        height: bitmap.height,
        inkWidthRatio: (maxX - minX) / canvas.width,
        inkHeightRatio: (maxY - minY) / canvas.height,
      }
    })

    expect(shot.ok, `剪贴板里没有 image/png：${JSON.stringify(shot)}`).toBe(true)
    if (!shot.ok) return
    // 3 倍放大（≈288dpi）：241mm ≈ 911px ⇒ ≈2733px；宽高比 = 241:140 ≈ 1.72
    expect(shot.size).toBeGreaterThan(10_000)
    expect(shot.width).toBeGreaterThan(2400)
    expect(shot.width / shot.height).toBeGreaterThan(1.6)
    expect(shot.width / shot.height).toBeLessThan(1.85)
    // 铺满整张纸 —— 判据是**像素覆盖率**（实测读数，见 PR body 的独立探针）：
    // 正常截图 inkW≈0.90；而把预览的 `scale(0.82)` 一起内联进截图时内容会缩在左上角
    // ⇒ inkW ≈ 0.90 × 0.82 ≈ 0.74 ⇒ 阈值 0.8 是**可归因分界**。
    expect(shot.inkWidthRatio).toBeGreaterThan(0.8)
    // 纵向**只做下界限**：销售单单联固定 128mm，明细少的单子底部本来就是空白
    // （实测 2 行 ⇒ inkH≈0.64），拿它当「铺满」判据会假红；缩在左上角的截图会同时掉到 <0.55。
    expect(shot.inkHeightRatio).toBeGreaterThan(0.5)
  })

  test('④b 复制截图：报价单只截到正文高度（不把 A4 底部留白截进去，issue #10169）', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await mockOrderApi(page, baseOrder(2))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()
    await page.getByTestId('print-preview-doc-quotation').click()
    await expect(page.getByTestId('print-preview-paper')).toHaveAttribute('style', /width:\s*210mm/)
    // 预览纸框的高度 = A4 整幅（297mm，屏幕 px，未乘截图倍数）
    const fullPaperHeight = await page
      .getByTestId('print-preview-paper')
      .evaluate((el) => (el as HTMLElement).offsetHeight)

    await page.getByTestId('print-preview-capture').click()
    await expect(page.getByText(/已复制|已改为下载/)).toBeVisible()

    const shot = await page.evaluate(async () => {
      const items = await navigator.clipboard.read()
      const png = items.find((item) => item.types.includes('image/png'))
      if (!png) return { ok: false as const }
      const blob = await png.getType('image/png')
      const bitmap = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      // 最后一行有墨的位置（白底上的正文 / 边框）；底部留白 = 它到图底的比例
      let lastInkRow = -1
      for (let y = canvas.height - 1; y >= 0 && lastInkRow < 0; y -= 1) {
        for (let x = 0; x < canvas.width; x += 2) {
          const i = (y * canvas.width + x) * 4
          if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) {
            lastInkRow = y
            break
          }
        }
      }
      return {
        ok: true as const,
        width: bitmap.width,
        height: bitmap.height,
        bottomBlankRatio: lastInkRow < 0 ? 1 : (canvas.height - 1 - lastInkRow) / canvas.height,
      }
    })

    expect(shot.ok).toBe(true)
    if (!shot.ok) return
    // 3 倍放大：整张 A4 ≈ 297mm × 96/25.4 × 3 ≈ 3368px；正文 + 上下 12mm 边距应明显更短
    // 横向宽 = 210mm × 96/25.4 × 3 ≈ 2382px（不是销售单 241mm 的 2733px）
    expect(shot.width).toBeGreaterThan(2300)
    expect(shot.height).toBeLessThan(fullPaperHeight * 3 * 0.85)
    // 正文（页脚温馨提示）接近图底：只剩 12mm 页边距，不再是大片空白
    expect(shot.bottomBlankRatio).toBeGreaterThanOrEqual(0)
    expect(shot.bottomBlankRatio).toBeLessThan(0.1)
  })

  test('④c 复制截图：收款码以 data URL 内联后截图里真的画出来（issue #10169）', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    // 8×8 纯黑 PNG：证明 data URL 的图真的进了截图（外链图在 SVG-as-image 里不会加载）
    const BLACK_PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADElEQVR4nGNgGB4AAADIAAGtQHYiAAAAAElFTkSuQmCC'
    await mockOrderApi(page, baseOrder(2), {
      wechat: {
        paymentType: 'wechat',
        imageUrl: 'https://oss.example.com/qr.png',
        imageDataUrl: BLACK_PNG,
        payeeName: '亿家纺织',
      },
    })
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()
    await page.getByTestId('print-preview-doc-quotation').click()
    const qr = page.locator('[data-testid="quotation-payment-qr"] img')
    await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/)

    await page.getByTestId('print-preview-capture').click()
    await expect(page.getByText(/已复制|已改为下载/)).toBeVisible()

    const hasQrInk = await page.evaluate(async () => {
      const items = await navigator.clipboard.read()
      const png = items.find((item) => item.types.includes('image/png'))
      if (!png) return false
      const bitmap = await createImageBitmap(await png.getType('image/png'))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      // 收款码在右上角：只看右上 1/3 × 1/4 区域有没有深色像素（纯黑小图会被放大成一块黑）
      const { data } = ctx.getImageData(
        Math.floor(canvas.width * 2 / 3),
        0,
        canvas.width - Math.floor(canvas.width * 2 / 3),
        Math.floor(canvas.height / 4)
      )
      let dark = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 80 && data[i + 1] < 80 && data[i + 2] < 80) dark += 1
      }
      return dark > 200
    })
    expect(hasQrInk).toBe(true)
  })

  // 🔴 2026-12-23（issue #10453）：加工单纸面左上角恢复**整单裁剪码**（`/s/b/<加工单短码>`）。
  //    码值是服务端下发的 scan_url；竖排「扫码裁剪」；扫描与网址的负责面不在此（真机验收另列）。
  test('⑥-3 10 套加工单 A4 一页装下（issue #10475：单表头 + 合并附加信息行）', async ({ page }) => {
    await mockProductionPrintApi(page, { scanUrl: null, shortCode: null }, 10)
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    await page.getByTestId('print-preview-doc-processing').click()
    await expect(
      page.locator('.print-preview-doc .processing-print-area')
    ).toHaveAttribute('data-density', 'compact')
    await expect(page.locator('.print-preview-doc .processing-doc-table thead')).toHaveCount(1)
    await expect(page.locator('.print-preview-doc .processing-set')).toHaveCount(10)
    await openPrintSettings(page)
    await expect(page.getByTestId('print-preview-check')).toContainText('装得下')
    await expect(page.getByTestId('print-preview-measure')).toContainText('预计 1 页')
  })

  test('⑤ 加工单左上角整单裁剪码（issue #10453：有 scan_url 就出码、竖排「扫码裁剪」）', async ({ page }) => {
    const scan: { scanUrl: string | null; shortCode: string | null } = {
      scanUrl: 'https://app.migaozn.com/s/b/7K3M9QP2',
      shortCode: '7K3M9QP2',
    }
    await mockProductionPrintApi(page, scan)
    await page.goto(`/orders/${ORDER_ID}`)
    await expect(page.getByTestId('order-print-entry')).toBeVisible()

    await page.getByTestId('order-print-entry').click()
    const preview = page.getByTestId('print-preview')
    await expect(preview).toBeVisible()
    await page.getByTestId('print-preview-doc-processing').click()
    await expect(page.getByTestId('print-preview-doc-processing')).toHaveAttribute('aria-pressed', 'true')

    // 起算点自证：加工单纸面真的渲染出来了（下面几条不是「页面上什么都没有」的空跑）
    const paper = preview.locator('.processing-print-area')
    await expect(paper).toContainText('加工单')
    await expect(paper).toContainText('张三')
    // 左上角出码（有码即出），码值逐字取服务端 `scan_url`，竖排「扫码裁剪」；短码不上纸
    await expect(preview.locator('[data-testid="processing-doc-qr"]')).toHaveCount(1)
    await expect(preview.locator('[data-testid="processing-doc-qr-svg"] title')).toHaveText(scan.scanUrl!)
    await expect(preview.locator('[data-testid="processing-doc-qr-label"]')).toHaveText('扫码裁剪')
    await expect(preview.locator('[data-testid="processing-doc-qr-placeholder"]')).toHaveCount(0)
    const paperText = await paper.evaluate((el) => {
      const clone = el.cloneNode(true) as Element
      clone.querySelectorAll('svg, style').forEach((node) => node.remove())
      return clone.textContent || ''
    })
    expect(paperText).toContain('扫码裁剪')
    expect(paperText).not.toContain(scan.shortCode!)
  })

  // 反向判据：销售单纸面不承载车间扫码入口（issue #7891 迁走后的口径仍成立；issue #10453 只在加工单印）
  test('⑤b 销售单纸面无扫码块（车间入口只在加工单）', async ({ page }) => {
    await mockOrderApi(page, baseOrder(2))
    await page.goto(`/orders/${ORDER_ID}`)
    await page.getByTestId('order-print-entry').click()
    const preview = page.getByTestId('print-preview')
    await expect(preview).toBeVisible()
    await expect(preview.locator('[data-testid="sales-work-order-qr"]')).toHaveCount(0)
    // 这张单**没有作业单**（未派单，issue #7902 的闸门）⇒ 加工单标签与纸面都不出现
    await expect(page.getByTestId('print-preview-doc-processing')).toHaveCount(0)
    await expect(page.locator('.processing-print-area')).toHaveCount(0)
    // 起算点自证：销售单纸面确实渲染出来了（上面几条不是「预览层是空的」的空跑）
    await expect(preview.locator('[data-testid="sales-sheet"]')).toBeVisible()
  })

  // issue #10239：点「开始联合打印」后自动按顺序把所选单据全部出完，不再手点「下一张」
  test('⑥ 联合打印：开始后自动连续出完（issue #10239）', async ({ page }) => {
    await mockProductionPrintApi(page, { scanUrl: null, shortCode: null })
    await page.goto(`/orders/${ORDER_ID}`)
    await expect(page.getByTestId('order-print-entry')).toBeVisible()
    await page.evaluate(() => {
      const w = window as unknown as { __printCalls: number }
      w.__printCalls = 0
      const orig = window.print.bind(window)
      window.print = () => {
        w.__printCalls += 1
        orig()
      }
    })
    await page.getByTestId('order-print-entry').click()
    await expect(page.getByTestId('print-preview')).toBeVisible()
    await page.getByTestId('print-batch-entry').click()
    await page.getByTestId('print-batch-toggle-all').click()
    // 只要 HTML 打印通道的两张：报价单 + 加工单（销售单走 PDF、水洗唛另有通道）
    await page.getByTestId('print-batch-doc-sales').click()
    await page.getByTestId('print-batch-doc-labels').click()
    await page.getByTestId('print-batch-start').click()
    await expect(page.getByTestId('print-batch-progress')).toContainText('联合打印 1/2')
    // 开始即自动连续出完两张（报价单 → 加工单）——不点「打印这一张」/「下一张」
    await page.waitForFunction(() => (window as unknown as { __printCalls: number }).__printCalls === 2)
    await expect(page.getByTestId('print-batch-next')).toHaveCount(0)
    await expect(page.getByTestId('print-batch-progress')).toHaveCount(0)
    const targets = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-print-target]')).map((el) => el.getAttribute('data-print-target')),
    )
    expect(targets).toContain('processing')
  })
})

/**
 * 「加工单生产明细」页（`/processing-orders/{id}/production`）的读面替身（fixture 模式无后端）。
 *
 * `scan` 是**可变**的：缺码那一轮直接把 `scanUrl` 置空再 reload —— 不必重复注册 route
 * （重复注册会让「哪一条先命中」变成隐式耦合）。
 *
 * ⚠️ route 一律用**精确 glob**（`*` 不跨 `/`）：订单详情的 pattern 落在 `/api/admin/orders/<id>`
 * 这一层，就不会顺带命中 `.../shipments`，免得与「更宽的 pattern 谁先命中」扯上关系。
 */
async function mockProductionPrintApi(
  page: any,
  scan: { scanUrl: string | null; shortCode: string | null },
  itemCount = 1
) {
  const body = (data: unknown) => JSON.stringify({ success: true, data })
  // 发货明细读面（订单详情页会一起取）：给 empty 成功读，避免读失败横幅抢版面
  await page.route('**/api/admin/orders/*/shipments', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({ order_id: ORDER_ID, order_no: 'ORD20261027001', status: 'shipped', shipments: [] }),
    })
  )
  // 加工单详情（`GET /api/admin/processing-orders/{id}`）：`order_kind` = 成品帘（纸面名「加工单」）
  await page.route('**/api/admin/processing-orders/*', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({
        id: 'po-1',
        orderId: ORDER_ID,
        orderNo: 'ORD20261027001',
        processingOrderNo: 'JG-20261027-0001',
        customerName: '张三',
        status: 'in_processing',
        order_kind: 'processing',
        generatedAt: '2026-10-27T09:00:00+08:00',
        short_code: scan.shortCode,
        scan_url: scan.scanUrl,
        items: Array.from({ length: itemCount }, (_, i) => ({
          itemId: `item-${i + 1}`,
          productName: `布艺遮光帘${i + 1}`,
          colorName: '米白',
          quantity: 12.5,
          unit: '米',
        })),
      }),
    })
  )
  // 加工单纸面读的是**订单详情**（#7870：与订单详情页打印**同一份** DTO，权限 order:detail）
  await page.route('**/api/admin/orders/*', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({ ...baseOrder(itemCount), id: ORDER_ID, orderNo: 'ORD20261027001' }),
    })
  )
  // 工序树 / 计件 / 卡点 / 精裁清单 / 质检：本用例只关心那张 A4，但页面会一起取
  // ⇒ 都给**成功**的空读（不让错误态抢版面，也不拿它们当判据）
  await page.route('**/api/admin/production/orders/*/operations', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({
        order_id: ORDER_ID,
        qr_token: 'qr-token-1',
        positions: [],
        progress: { total: 0, done: 0, percent: 0 },
      }),
    })
  )
  await page.route('**/api/admin/production/orders/*/piecework', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({ total: 0, per_worker: {}, per_operation: [] }),
    })
  )
  await page.route('**/api/admin/production/stuck-points*', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({
        mode: 'A',
        threshold_hours: 4,
        threshold_source: 'default',
        states: { not_started: 0, in_progress: 0, completed: 0 },
        stuck_total: 0,
        stuck: [],
      }),
    })
  )
  await page.route('**/api/admin/processing-order-sets*', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({ total: 0, page: 1, size: 100, items: [] }),
    })
  )
  await page.route('**/api/admin/quality-inspections*', (route: any) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: body([]) })
  )
  // 企业名 / 通知（与订单详情页同一批旁路；空读数 ⇒ 纸面抬头整块不渲染，不影响判据）
  await page.route('**/api/admin/settings**', (route: any) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: body({}) })
  )
  await page.route('**/api/admin/notifications**', (route: any) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body({ items: [], total: 0, unreadCount: 0 }),
    })
  )
}

/** 读出文档里所有 `<style>` 的文本（`@page` 的 `size` 描述符只有这里读得到） */
async function readStyleText(page: any): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('style'))
      .map((el) => el.textContent || '')
      .join('\n')
  )
}

/** 读出文档里所有 `@page` 规则（CSSOM；跨域表读不到就跳过，不静默当成 0） */
async function readPageRules(page: any): Promise<{ count: number; rules: string[] }> {
  return page.evaluate(() => {
    const rules: string[] = []
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList
      try {
        list = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of Array.from(list)) {
        if (rule.cssText.startsWith('@page')) rules.push(rule.cssText)
      }
    }
    return { count: rules.length, rules }
  })
}
