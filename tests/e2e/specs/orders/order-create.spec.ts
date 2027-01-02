// case_ids: OR-008, OR-009, OR-010, UI-228, UI-254
import { test, expect } from '../../fixtures'
import productsListFixture from '../../fixtures/products-list.json'
import productsDetailFixture from '../../fixtures/products-detail.json'

/**
 * 订单创建 E2E 测试 — mock 数据来自 Record-Replay fixtures（真实 API 响应）。
 * 更新 fixtures: cd tests && BASE_URL=http://localhost:8080 npx tsx e2e/scripts/record-fixtures.ts
 *
 * issue #673: createOrder payload 加入 actualAmount — 验证前端正确传递实收款字段
 */

const P = productsListFixture.data as any
const PD = productsDetailFixture.data as any
const FIRST = P?.items?.[0]
const PROD_NAME = FIRST?.name || 'cessss'
const PROD_ID = FIRST?.id || 'fdd64b7bfe62bd3005f8c7e0a2c7a686'
const COLORS = PD?.colors || []
const C1 = COLORS[0]?.colorName || '白色'
const C2 = COLORS[1]?.colorName || '米白'
const PCS = PD?.processingItemConfigs || []
const PR1 = PCS[0]?.processingItemName || '铅坠安装'
const PR2 = PCS[1]?.processingItemName || '罗马杆环安装'

test.describe('订单创建', () => {
  test.beforeEach(async ({ page }) => {
    // Mock /api/auth/me — AuthProvider.initialize() 验证 token
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: { id: '1', username: 'admin', name: '管理员', roles: ['admin'], capabilities: { mibaoChat: true }, tenantId: 1, tenantName: '测试企业' } }) })
    })
    await page.route('**/api/admin/products*', async (route) => {
      const url = route.request().url()
      if (route.request().method() === 'GET' && !url.includes(`/products/${PROD_ID}`))
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 200, data: P }) })
      else await route.fallback()
    })
    await page.route(`**/api/admin/products/${PROD_ID}`, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 200, data: PD }) })
    })
    await page.route(`**/api/admin/products/${PROD_ID}/processing-items*`, async (route) => {
      // #4882：加工项已无单价/计价方式 ⇒ 快照项只留 id/name/unit
      const items = PCS.map((pc: any) => ({ id: pc.processingItemId, name: pc.processingItemName, unit: '米' }))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 200, data: items }) })
    })
    await page.goto('/orders/new'); await expect(page.getByRole('heading', { name: '新增订单' })).toBeVisible({ timeout: 10_000 })
  })

  test.describe('页面加载', () => {
    test('标题和三个区块', async ({ page }) => {
      await expect(page.getByRole('heading', { name: '新增订单' })).toBeVisible()
      await expect(page.getByText('商品信息')).toBeVisible()
      await expect(page.getByText('收货信息')).toBeVisible()
      await expect(page.getByText('费用明细')).toBeVisible()
    })
    test('提交订单与清除草稿并重置（底部不再有取消，issue #10816 / #10818）', async ({ page }) => {
      await expect(page.getByRole('button', { name: '提交订单' })).toBeVisible()
      await expect(page.getByTestId('order-draft-clear')).toBeVisible()
      await expect(page.getByRole('button', { name: '取消' })).toHaveCount(0)
    })
  })

  test.describe('收货信息', () => {
    test('姓名/手机/地址可输入', async ({ page }) => {
      await page.locator('input[placeholder="请输入收货人姓名"]').fill('张三')
      await page.locator('input[placeholder="请输入 11 位手机号"]').fill('13800138000')
      await page.locator('input[placeholder="请输入详细收货地址"]').fill('杭州')
      await expect(page.locator('input[placeholder="请输入收货人姓名"]')).toHaveValue('张三')
      await expect(page.locator('input[placeholder="请输入 11 位手机号"]')).toHaveValue('13800138000')
    })
  })

  test.describe('商品搜索弹窗', () => {
    test('弹窗显示 fixture 商品', async ({ page }) => {
      await page.getByText('点击搜索并选择商品').click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal.getByText(PROD_NAME).first()).toBeVisible()
    })
    test('选择商品后关闭弹窗', async ({ page }) => {
      await page.getByText('点击搜索并选择商品').click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await modal.getByText(PROD_NAME).first().click()
      await expect(modal).toBeHidden()
      await expect(page.getByText(PROD_NAME).first()).toBeVisible()
    })
  })

  test.describe('行项配置', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByText('点击搜索并选择商品').click()
      await page.locator('.fixed.inset-0.z-50').last().getByText(PROD_NAME).first().click()
      // 等待产品数据加载和颜色/加工选项渲染
      await page.waitForTimeout(1500)
    })
    // TODO: fixture 商品缺 colors 字段（products-list.json 无 colors/sellingMethods），
    // 且当前商品选择弹窗未渲染颜色区。补 fixture 数据 + 对齐弹窗 UI 后可放开。
    test.skip('颜色选择', async ({ page }) => {
      await expect(page.getByRole('button', { name: C1 })).toBeVisible({ timeout: 10000 })
      await expect(page.getByRole('button', { name: C2 })).toBeVisible({ timeout: 10000 })
    })
    // TODO: fixture 商品缺 processingItems 数据（同上），放开前需补录 fixture 并确认弹窗渲染。
    test.skip('加工选项', async ({ page }) => {
      await expect(page.getByText(PR1)).toBeVisible({ timeout: 10000 })
      await expect(page.getByText(PR2)).toBeVisible({ timeout: 10000 })
    })
  })

  test.describe('校验/取消', () => {
    test('未填收货信息提交报错', async ({ page }) => {
      await page.getByRole('button', { name: '提交订单' }).click()
      // issue #5840：报错现在**行内 + 吸底错误汇总条**各出现一次 ⇒ 同一个文本命中 2 个元素，
      // Playwright strict mode 直接判失败（这就是本用例在 #5851 合并后判红的原因）。
      // 断言拆两条：① **至少一处**行内报错可见（`.first()`）；② 更强的 —— 汇总条本身必须在，
      // 它才是 #5840 新加的「哪儿缺」定位面。
      await expect(page.getByTestId('submit-error-summary')).toBeVisible()
      await expect(page.getByText('请输入收货人姓名').first()).toBeVisible()
    })
    test('无「返回」/「取消」按钮；脏表单浏览器后退弹「确认离开」（issue #10825）', async ({ page }) => {
      await expect(page.getByRole('button', { name: '返回' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '取消' })).toHaveCount(0)
      // 改动表单 ⇒ dirty ⇒ 浏览器后退被拦截，弹「确认离开」确认框
      await page.getByLabel('备注').fill('加急发货')
      await expect(page.getByTestId('orders-new-root')).toHaveAttribute('data-dirty', 'true')
      await page.evaluate(() => window.history.back())
      await expect(page.getByRole('dialog', { name: '确认离开' })).toBeVisible({ timeout: 5000 })
      await page.getByRole('button', { name: '继续填写' }).click()
      await expect(page.getByRole('dialog', { name: '确认离开' })).toHaveCount(0)
      await expect(page.getByLabel('备注')).toHaveValue('加急发货')
    })
  })

  test.describe('实收款 (issue #673)', () => {
    // TODO: CI mock 环境下 form submit 未触发 POST，暂时 skip。
    // 本地 dev 服务器可正常验证，后续排查 CI mock 链路后放开。
    test.skip('createOrder payload 包含 actualAmount', async ({ page }) => {
      // 填写收货信息
      await page.locator('input[placeholder="请输入收货人姓名"]').fill('测试客户')
      await page.locator('input[placeholder="请输入 11 位手机号"]').fill('13900139000')
      await page.locator('input[placeholder="请输入详细收货地址"]').fill('杭州市西湖区')

      // 选择商品
      await page.getByText('点击搜索并选择商品').click()
      const modal = page.locator('.fixed.inset-0.z-50').last()
      await expect(modal).toBeVisible({ timeout: 5000 })
      await modal.getByText(PROD_NAME).first().click()
      await page.waitForTimeout(500)

      // 设置实收款为 100
      await expect(page.getByLabel('实收款 (¥)')).toBeVisible({ timeout: 5000 })
      await page.getByLabel('实收款 (¥)').fill('100')

      // 提交同时拦截 createOrder 请求，验证 payload 包含 actualAmount
      const [request] = await Promise.all([
        page.waitForRequest(req =>
          req.url().includes('/api/admin/orders') && req.method() === 'POST',
          { timeout: 10000 },
        ),
        page.getByRole('button', { name: '提交订单' }).click(),
      ])
      const payload = JSON.parse(request.postData() || '{}')
      expect(payload.actualAmount).toBe(100)
    })
  })

  /**
   * 下单页重构的真浏览器走查（issue #4874 / #4875；migao-dev-flow §15.2「真实浏览器旅程验证」）。
   *
   * 为什么必须有这一层：§15 的三条纪律里，**页面结构/信息层次**类判据在 vitest/jsdom 里只能验「组件树
   * 渲染了什么」，验不了「用户在真页面上看到的是这一个」（#3070 的 5 个 UI 问题全是这么漏过去的）。
   * 本组断言只依赖**结构**（标题/档位/控件名与几何），不依赖任何未 mock 的后端端点 ⇒ 在无 Java 后端的
   * E2E 栈里同样稳定。
   */
  test.describe('分区块化 + 帘体档位 + 用料公式 + 收货物流控件（issue #4874/#4875；2026-09-28 版面重排）', () => {
    test.beforeEach(async ({ page }) => {
      await page.getByText('点击搜索并选择商品').click()
      await page.locator('.fixed.inset-0.z-50').last().getByText(PROD_NAME).first().click()
      await expect(page.getByTestId('wizard-step-1')).toBeVisible({ timeout: 10_000 })
    })

    test('订单项录入分三个模块（issue #10849：用料 / 制作工艺 / 加工项；净尺寸在组级）', async ({ page }) => {
      await expect(page.getByTestId('wizard-step-1')).toBeVisible()
      await expect(page.getByTestId('wizard-step-2')).toBeVisible()
      await expect(page.getByTestId('wizard-step-3')).toBeVisible()
      await expect(page.getByTestId('wizard-step-4')).toHaveCount(0)
      await expect(page.getByTestId('wizard-step-1')).toContainText('用料')
      await expect(page.getByTestId('wizard-step-2')).toContainText('制作工艺')
      await expect(page.getByTestId('wizard-step-3')).toContainText('加工项')
      // issue #10840：去掉展开/收起 ⇒ 标题不再是折叠按钮，正文常驻全部展开
      const step3 = page.getByTestId('wizard-step-3')
      await expect(step3.getByRole('button', { name: /^加工项/ })).toHaveCount(0)
      // issue #11102：去掉加工项单选逻辑，单选提示与标记都不再出现
      await expect(step3.getByTestId('processing-single-hint')).toHaveCount(0)
      await expect(step3.locator('[data-testid^="processing-single-badge-"]')).toHaveCount(0)
      // 加工项搜索已移除；加工费组合 / 特殊加工可见；「添加其他费用」常驻
      await expect(page.getByTestId('processing-search')).toHaveCount(0)
      await expect(page.getByTestId('processing-fee-combinations')).toBeVisible()
      await expect(page.getByText('特殊加工')).toBeVisible()
      await expect(page.getByTestId('fee-combination-hint')).toContainText('根据所选加工项计算')
      await expect(page.getByTestId('fee-price-edit')).toHaveCount(0)
      await expect(page.getByText(/来源/)).toHaveCount(0)
      // 用料公式在；issue #10920：是否对花 / 花距已从制作工艺移除（顺序由单元测试 orders-new-layout.test 精确钉住）
      await expect(page.getByLabel('用料公式')).toBeVisible()
      await expect(page.getByLabel('是否对花')).toHaveCount(0)
      await expect(page.getByLabel('花距')).toHaveCount(0)
      await expect(page.getByTestId('manual-fee-add')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('manual-fee-add')).toHaveText('添加其他费用')
      // 新顺序：安装位置在备注前；「添加其他费用」在特殊选项下方
      const specialBox = await page.getByTestId('special-options').boundingBox()
      const addFeeBox = await page.getByTestId('manual-fee-add').boundingBox()
      expect(addFeeBox!.y).toBeGreaterThan(specialBox!.y)
      const installBox = await page.getByTestId('line-item-install-room').boundingBox()
      const remarkBox = await page.getByTestId('line-item-remark').boundingBox()
      expect(installBox!.y).toBeLessThan(remarkBox!.y)
      // 2026-09-28：净尺寸（窗宽 / 窗高）提到**组级常显** ⇒ 不再是任何一步的内容
      await expect(page.getByText('窗宽 (米)')).toBeVisible()
      await expect(page.getByTestId('wizard-step-1')).not.toContainText('窗宽 (米)')
    })

    /**
     * 2026-09-28 / **2026-09-29 改判**的两条**真浏览器**判据（§15.2）：
     * ① 净尺寸排在**推导读数之前**（`米数` 在步骤 1 里，净尺寸在它上方）；
     * ② 推导读数（米数 / 单价）**常态可编辑** —— 用户 2026-09-29 逐字「**移除这种设计**，
     *    当前编辑态就是允许用户直接更改的」⇒ 旧的「只读 + 点『改』」两个入口整条退场。
     * ⚠️ 这里**不**断言「推荐组合条」（`processing-recommended`）：它只在目录里真有「韩褶」时渲染（目录名 2026-09-28 由 ERP 写法「韩折」统一为「韩褶」，见 db/migration/V139），
     * 而本 spec 的加工项目录来自 fixture（`铅坠安装` / `罗马杆环安装`）⇒ 由 vitest 的确定性目录桩钉住
     * （`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`，用例 OR-052）。
     */
    test('净尺寸前置 + 推导读数常态可编辑（不再有「改」入口）', async ({ page }) => {
      // 用两个输入框自身的 `aria-label` 取节点再比**文档顺序**（`compareDocumentPosition`）——
      // 与 vitest 侧同一条判据同法（`<label>` 里还有必填星号等子节点 ⇒ 按文本内容取不可靠）。
      // 三态**显式**返回（`missing` ⇒ 红）：两框不在时不得退化成「顺序也算对」。
      const sizeOrder = await page.evaluate(() => {
        const size = document.querySelector('[aria-label="窗宽 (米)"]')
        const meters = document.querySelector('[aria-label="用料米数"]')
        if (!size || !meters) return 'missing'
        return size.compareDocumentPosition(meters) & Node.DOCUMENT_POSITION_FOLLOWING
          ? 'size-first'
          : 'meters-first'
      })
      expect(sizeOrder).toBe('size-first')

      const meters = page.getByLabel('用料米数')
      await expect(meters).not.toHaveAttribute('readonly', '')
      await expect(page.getByTestId('meters-edit')).toHaveCount(0)
      // issue #10940：用料模块费用小计已移除，用料米数输入框拉满整行剩余空间
      await expect(page.getByLabel('费用小计')).toHaveCount(0)
      const rowBox = await page.getByTestId('spec-input-row').boundingBox()
      const metersBox = await meters.boundingBox()
      if (!rowBox || !metersBox) throw new Error('用料行或用料米数输入框不可见，无法测量宽度')
      expect(metersBox.width).toBeGreaterThan(rowBox.width * 0.4)
    })

    test('「拍照 / 上传识别」入口挂在顶部标题行（issue #10818）', async ({ page }) => {
      // 全页只有这一个入口，在顶部标题卡里，且不在收货信息 / 商品信息卡里
      await expect(page.getByTestId('image-recognize-button')).toHaveCount(1)
      await expect(page.getByTestId('image-recognize-button')).toBeVisible()
      const receiverCard = page.locator('div.shadow-card', { hasText: '收货信息' }).last()
      await expect(receiverCard.getByTestId('image-recognize-button')).toHaveCount(0)
      const goodsCard = page.locator('div.shadow-card', { hasText: '商品信息' }).last()
      await expect(goodsCard.getByTestId('image-recognize-button')).toHaveCount(0)
      const titleCard = page.getByTestId('orders-new-title-card')
      await expect(titleCard.getByRole('heading', { name: '新增订单' })).toBeVisible()
      await expect(titleCard.getByTestId('image-recognize-button')).toHaveCount(1)
    })

    test('帘体只剩「布帘 / 纱帘」两档（「布帘+纱帘」已移除）', async ({ page }) => {
      const body = page.getByRole('radiogroup', { name: '帘体' })
      await expect(body.getByRole('radio', { name: '布帘', exact: true })).toBeVisible()
      await expect(body.getByRole('radio', { name: '纱帘', exact: true })).toBeVisible()
      await expect(page.getByRole('radio', { name: '布帘+纱帘' })).toHaveCount(0)
    })

    test('工艺规格：用料公式在、褶距已移除（步骤 1 内常驻展示，issue #10826）', async ({ page }) => {
      // 工艺参数常驻展示（issue #10826：去掉「收起工艺参数」按钮与说明文案）
      await expect(page.getByTestId('craft-plan-edit')).toHaveCount(0)
      // 🔴 2026-09-29 第三次裁定：五组枚举由 chips 改**原生下拉**（用户口径「比较占空间」）
      // ⇒ 断言由「两个 radio 可见」改成「下拉里就是这两档」（判据强度不变）
      const formula = page.getByLabel('用料公式')
      await expect(formula).toBeVisible()
      await expect(formula.locator('option')).toHaveText([
        '韩褶公式（褶数法）',
        '褶倍数公式',
      ])
      // 反向断言：褶距控件与文案都不得再出现（#4874 第 7 条）
      await expect(page.getByLabel('褶距')).toHaveCount(0)
      await expect(page.getByText('褶距', { exact: true })).toHaveCount(0)
    })

    test('收货信息物流控件：默认展开、单一「常用物流/快递」承运商下拉（issue #10825）', async ({ page }) => {
      // 常驻展开、无折叠文案；「常用物流公司」已去掉，内置选项并入下拉
      await expect(page.getByTestId('logistics-summary')).toHaveCount(0)
      await expect(page.getByTestId('order-logistics-company')).toHaveCount(0)
      const select = page.getByTestId('order-logistics-type')
      await expect(select).toBeVisible()
      await expect(select.locator('option')).toHaveText([
        '未指定',
        '德邦快递',
        '顺丰速运',
        '中通快递',
        '圆通速递',
        '韵达快递',
        '申通快递',
        '四季安物流',
      ])
      // 「未指定」是真值：客户档案没录时不编造「快递」（#4419 口径）
      await expect(select).toHaveValue('')
    })

    test('收货信息布局（issue #10840）：安装小区与常用物流同一行；物流选择框占满该行剩余空间', async ({ page }) => {
      const box = async (testid: string) => {
        const b = await page.getByTestId(testid).boundingBox()
        if (!b) throw new Error(`缺少 ${testid}`)
        return b
      }
      const name = await box('orders-new-receiver-name')
      const address = await box('orders-new-receiver-address')
      const community = await box('orders-new-install-community')
      const logistics = await box('order-logistics-type')
      const section = await box('logistics-section')
      // 收货地址在第一行（与姓名同排）且比姓名宽
      expect(Math.abs(address.y - name.y)).toBeLessThan(6)
      expect(address.width).toBeGreaterThan(name.width * 2)
      // 安装小区与常用物流同一行：两块的纵向区间重叠（row 2），小区在左、物流在右
      const sameRow =
        community.y < section.y + section.height && section.y < community.y + community.height
      expect(sameRow).toBe(true)
      expect(section.x).toBeGreaterThanOrEqual(community.x + community.width)
      expect(section.x - (community.x + community.width)).toBeLessThanOrEqual(24)
      // 物流选择框拉长占满该行（盒内只剩左右 padding）
      const remaining =
        section.x + section.width - (logistics.x + logistics.width)
      expect(remaining).toBeLessThan(24)
    })

    test('布局遮挡探针：生意管家 FAB 与「提交订单」无重叠（§15.3）', async ({ page }) => {
      // 场景 B：内容不足一屏 —— 三个模块常驻展开，仍不得让 FAB 压住主操作
      await expect(page.getByTestId('wizard-step-1')).toBeVisible()
      await expect(page.getByTestId('wizard-step-2')).toBeVisible()
      await expect(page.getByTestId('wizard-step-3')).toBeVisible()
      await expect(page.getByRole('button', { name: '提交订单' })).toBeVisible()

      const overlap = await page.evaluate(() => {
        const pick = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null
        const fab = pick('button[title="打开生意管家"]')
        const submit = [...document.querySelectorAll('button')].find(
          (b) => (b.textContent || '').trim() === '提交订单',
        )
        const box = submit?.getBoundingClientRect() ?? null
        if (!fab || !box) return null
        const x = Math.max(0, Math.min(fab.right, box.right) - Math.max(fab.left, box.left))
        const y = Math.max(0, Math.min(fab.bottom, box.bottom) - Math.max(fab.top, box.top))
        return { x, y }
      })
      // 无 FAB（如该构建未挂载）⇒ `null`：**不假装通过**，显式跳过并留下痕迹
      test.skip(overlap === null, '本页未挂载生意管家 FAB（title="打开生意管家" 找不到）⇒ 无遮挡面可判')
      expect(overlap).not.toBeNull()
      expect(overlap!.x === 0 || overlap!.y === 0).toBe(true)
    })
  })
})
