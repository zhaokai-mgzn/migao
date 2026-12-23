// case_ids: PR-001, PR-002
import { test, expect } from '../../fixtures'

// ========== Mock Data ==========

const MOCK_PRODUCTS = [
  {
    id: 'p001',
    name: '北欧简约遮光窗帘 灰色系列',
    skuCode: 'CL-GY-001',
    images: [],
    colorCount: 3,
    stock: 500,
    salesCount: 120,
    salesAmount: 36000,
    status: 'on_sale',
    createdAt: '2026-05-20T10:00:00Z',
    price: 299,
    unit: '米',
    categoryId: 'c1',
  },
  {
    id: 'p002',
    name: '法式蕾丝纱帘 白色浪漫',
    skuCode: 'CL-WH-002',
    images: [],
    colorCount: 2,
    stock: 80,
    salesCount: 45,
    salesAmount: 13500,
    status: 'on_sale',
    createdAt: '2026-05-18T14:00:00Z',
    price: 199,
    unit: '米',
    categoryId: 'c1',
  },
  {
    id: 'p003',
    name: '日式棉麻窗帘 原木色',
    skuCode: 'CL-BG-003',
    images: [],
    colorCount: 4,
    stock: 0,
    salesCount: 200,
    salesAmount: 60000,
    status: 'off_sale',
    createdAt: '2026-05-15T08:00:00Z',
    price: 350,
    unit: '米',
    categoryId: 'c1',
  },
  {
    id: 'p004',
    name: '儿童房卡通窗帘 星空系列',
    skuCode: 'CL-KD-004',
    images: [],
    colorCount: 5,
    stock: 300,
    salesCount: 0,
    salesAmount: 0,
    status: 'draft',
    createdAt: '2026-05-10T16:00:00Z',
    price: 259,
    unit: '米',
    categoryId: 'c2',
  },
  {
    id: 'p005',
    name: '酒店工程窗帘 提花面料',
    skuCode: 'CL-HT-005',
    images: [],
    colorCount: 1,
    stock: 1000,
    salesCount: 50,
    salesAmount: 50000,
    status: 'under_review',
    createdAt: '2026-05-25T12:00:00Z',
    price: 480,
    unit: '米',
    categoryId: 'c2',
  },
]

async function mockProductApis(page: import('@playwright/test').Page) {
  // GET /api/products (list)
  await page.route('**/api/admin/products*', async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return }
    const url = new URL(route.request().url())
    // Filter logic based on query params
    let filtered = [...MOCK_PRODUCTS]
    const nameParam = url.searchParams.get('name')
    if (nameParam) {
      filtered = filtered.filter((p) => p.name.includes(nameParam))
    }
    const productIdParam = url.searchParams.get('productId')
    if (productIdParam) {
      filtered = filtered.filter((p) => p.id.includes(productIdParam))
    }
    const skuCodeParam = url.searchParams.get('skuCode')
    if (skuCodeParam) {
      filtered = filtered.filter((p) => p.skuCode.includes(skuCodeParam))
    }
    const statusParam = url.searchParams.get('status')
    if (statusParam) {
      filtered = filtered.filter((p) => p.status === statusParam)
    }
    const createdFrom = url.searchParams.get('createdFrom')
    if (createdFrom) {
      filtered = filtered.filter((p) => new Date(p.createdAt) >= new Date(createdFrom))
    }
    const createdTo = url.searchParams.get('createdTo')
    if (createdTo) {
      filtered = filtered.filter((p) => new Date(p.createdAt) <= new Date(createdTo + 'T23:59:59Z'))
    }
    const sortBy = url.searchParams.get('sortBy') || 'createdAt'
    const sortOrder = url.searchParams.get('sortOrder') || 'desc'
    filtered.sort((a, b) => {
      const va = (a as any)[sortBy] ?? 0
      const vb = (b as any)[sortBy] ?? 0
      return sortOrder === 'asc' ? va - vb : vb - va
    })
    const pg = Number(url.searchParams.get('page')) || 1
    const size = Number(url.searchParams.get('size')) || 10
    const start = (pg - 1) * size
    const items = filtered.slice(start, start + size)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        data: { items, total: filtered.length, page: pg, size },
      }),
    })
  })

  // POST /api/products/*/status (single update)
  await page.route('**/api/admin/products/*/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 200, data: null }),
    })
  })

  // DELETE /api/products/*
  await page.route('**/api/admin/products/p*', async (route) => {
    if (route.request().method() === 'DELETE') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: null }),
      })
    }
  })

  // POST /api/products/batch/*
  await page.route('**/api/admin/products/batch/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 200, data: null }),
    })
  })

  // GET /api/products/export
  await page.route('**/api/admin/products/export*', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: 'mock-excel-data',
    })
  })
}

test.describe('商品列表页面', () => {
  test.beforeEach(async ({ page }) => {
    await mockProductApis(page)
    await page.goto('/products')
    // 等待表格数据加载完成
    await expect(page.locator('.animate-spin')).toHaveCount(0, { timeout: 10_000 })
    await expect(page.locator('table')).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(300)
    // issue #10225：商品列表筛选默认收起；既有功能用例先展开筛选入口。
    await page.getByTestId('search-panel-toggle').click()
  })

  // ========== 搜索 (1-10) ==========

  // ⚠️ 原「按商品ID搜索」用例已**删除**（#5877 用户 2026-10-01 追加裁定：商品ID 列与筛选**整条移除**）
  // —— 能力不存在了 ⇒ 不是「改断言」，而是没有这条用例。

  test('列表与搜索区都不再有「商品ID」（#5877：列 + 筛选整条移除）', async ({ page }) => {
    const thead = page.locator('thead')
    await expect(thead).toContainText('商品标题')
    await expect(thead).toContainText('商品货号')
    await expect(thead).not.toContainText('商品ID')
    // 行内不再渲染 id 文本
    await expect(page.getByText('p001')).toHaveCount(0)
    // 搜索区那一格也**不在 DOM 里**（整条移除，不是隐藏）
    await expect(page.locator('input[placeholder="请输入商品ID"]')).toHaveCount(0)
    // 判据不能靠「搜索区整个没了」蒙对：同区其余筛选项照旧
    await expect(page.locator('input[placeholder="请输入商品标题"]')).toBeVisible()
    await expect(page.locator('input[placeholder="请输入商品货号"]')).toBeVisible()
  })

  test('按商品标题搜索', async ({ page }) => {
    await page.fill('input[placeholder="请输入商品标题"]', '遮光')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    await expect(page.getByText('北欧简约遮光窗帘 灰色系列')).toBeVisible()
    await expect(page.getByText('法式蕾丝纱帘 白色浪漫')).not.toBeVisible()
  })

  test('按商品货号搜索', async ({ page }) => {
    // #5877：商品货号输入框的 placeholder 已修正为「请输入商品货号」（原为从商品ID复制粘贴的
    // 「请输入商品ID」）⇒ 两格**各自按自己的 placeholder 精确定位**，不再靠「同名 placeholder 取第 2 个」
    //（那是**把一个缺陷当成真理**：placeholder 一改，那种定位就静默指到别的输入框）。
    await page.locator('input[placeholder="请输入商品货号"]').fill('CL-WH')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    await expect(page.getByText('CL-WH-002')).toBeVisible()
  })

  test('按状态筛选', async ({ page }) => {
    await page.locator('select').first().selectOption('on_sale')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    // 🔴 #5877：断言改用**商品名**（商品ID 列已移除）
    await expect(page.getByText('北欧简约遮光窗帘 灰色系列')).toBeVisible()
    await expect(page.getByText('法式蕾丝纱帘 白色浪漫')).toBeVisible()
    await expect(page.getByText('日式棉麻窗帘 原木色')).not.toBeVisible() // off_sale（已下架）
  })

  test('按创建日期范围搜索 — 应筛选出日期范围内的商品', async ({ page }) => {
    const dateInputs = page.locator('input[type="date"]')
    await dateInputs.first().fill('2026-05-18')
    await dateInputs.last().fill('2026-05-20')

    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    // 日期范围内的商品应出现（🔴 #5877：改用商品名断言）
    await expect(page.getByText('法式蕾丝纱帘 白色浪漫')).toBeVisible()
    // 日期范围外的商品不应出现
    await expect(page.getByText('儿童房卡通窗帘 星空系列')).not.toBeVisible()
  })

  test('重置按钮清空所有搜索条件', async ({ page }) => {
    // 填入搜索条件（#5877：商品ID 筛选已移除 ⇒ 用 商品标题 + 商品货号 + 状态 三种条件覆盖「全部清空」）
    await page.fill('input[placeholder="请输入商品标题"]', '遮光')
    await page.fill('input[placeholder="请输入商品货号"]', 'CL-GY')
    await page.locator('select').first().selectOption('on_sale')

    // 点击重置
    await page.getByRole('button', { name: /重置/ }).click()
    await page.waitForTimeout(500)

    // 搜索条件应被清空
    await expect(page.locator('input[placeholder="请输入商品标题"]')).toHaveValue('')
    await expect(page.locator('input[placeholder="请输入商品货号"]')).toHaveValue('')
    await expect(page.locator('select').first()).toHaveValue('')
  })

  test('回车键触发搜索', async ({ page }) => {
    const nameInput = page.locator('input[placeholder="请输入商品标题"]')
    await nameInput.fill('法式')
    await nameInput.press('Enter')
    await page.waitForTimeout(500)

    await expect(page.getByText('法式蕾丝纱帘 白色浪漫')).toBeVisible()
  })

  test('搜索后 URL 同步查询参数', async ({ page }) => {
    await page.fill('input[placeholder="请输入商品标题"]', '遮光')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    // URL 应包含 name 参数
    expect(page.url()).toContain('name=')
  })

  test('搜索 API 调用验证参数传递', async ({ page }) => {
    let capturedUrl = ''
    await page.route('**/api/admin/products*', async (route) => {
      if (route.request().method() === 'GET') {
        capturedUrl = route.request().url()
      }
      const url = new URL(route.request().url())
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          data: { items: MOCK_PRODUCTS, total: MOCK_PRODUCTS.length },
        }),
      })
    })

    await page.fill('input[placeholder="请输入商品标题"]', '窗帘')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(500)

    expect(capturedUrl).toContain('name=')
  })

  test('重置后 URL 恢复为 /products', async ({ page }) => {
    await page.fill('input[placeholder="请输入商品标题"]', '遮光')
    await page.getByRole('button', { name: '查询' }).click()
    await page.waitForTimeout(300)

    await page.getByRole('button', { name: /重置/ }).click()
    await page.waitForTimeout(500)

    // URL 应恢复为 /products 无查询参数
    expect(page.url()).toMatch(/\/products\/?$/)
  })

  // ========== 排序 (11-14) ==========

  test('按创建时间排序', async ({ page }) => {
    const createdAtHeader = page.getByRole('columnheader', { name: '创建时间' })
    await createdAtHeader.click()
    await page.waitForTimeout(500)

    // 验证 URL 包含 sortBy=createdAt
    expect(page.url()).toContain('sortBy=createdAt')
  })

  test('按库存排序 - 升序', async ({ page }) => {
    const stockHeader = page.getByText('库存').first()

    // 第一次点击 → 升序 (asc)
    await stockHeader.click()
    await page.waitForTimeout(500)
    expect(page.url()).toContain('sortBy=stock')
    expect(page.url()).toContain('sortOrder=asc')

    // 验证库存列值严格非递减（#1201: 排序键与显示值必须同源）
    // 🔴 取**库存列**（第 5 列）：`tbody tr td` + 纯数字过滤会同时命中「销量」列，
    //    两组数字交错后对任何排序都不可能单调（本文件此前的断言就是这么假红的）。
    const stockCells = page.locator('tbody tr td:nth-child(5)')
    const stockValues = await stockCells.allTextContents()
    // 库存用千分位展示（`1,000`）⇒ 先去掉逗号再 parse，否则 `parseInt('1,000')` = 1（假红）
    const numericValues = stockValues
      .map(t => parseInt(t.replace(/,/g, '').trim(), 10))
      .filter(n => !isNaN(n))
    expect(numericValues.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < numericValues.length; i++) {
      expect(numericValues[i],
        `库存升序失败: 索引 ${i} 的值 ${numericValues[i]} < 索引 ${i - 1} 的值 ${numericValues[i - 1]}`
      ).toBeGreaterThanOrEqual(numericValues[i - 1])
    }
  })

  test('按库存排序 - 降序后切换', async ({ page }) => {
    const stockHeader = page.getByText('库存').first()

    // 第一次点击 → 升序
    await stockHeader.click()
    await page.waitForTimeout(300)

    // 第二次点击 → 降序
    await stockHeader.click()
    await page.waitForTimeout(500)
    expect(page.url()).toContain('sortBy=stock')
    expect(page.url()).toContain('sortOrder=desc')

    // 验证库存列值严格非递增（同上：只取库存列，不与销量列混读）
    const stockCells = page.locator('tbody tr td:nth-child(5)')
    const stockValues = await stockCells.allTextContents()
    // 库存用千分位展示（`1,000`）⇒ 先去掉逗号再 parse，否则 `parseInt('1,000')` = 1（假红）
    const numericValues = stockValues
      .map(t => parseInt(t.replace(/,/g, '').trim(), 10))
      .filter(n => !isNaN(n))
    expect(numericValues.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < numericValues.length; i++) {
      expect(numericValues[i],
        `库存降序失败: 索引 ${i} 的值 ${numericValues[i]} > 索引 ${i - 1} 的值 ${numericValues[i - 1]}`
      ).toBeLessThanOrEqual(numericValues[i - 1])
    }
  })

  test('按销量排序', async ({ page }) => {
    const salesHeader = page.getByText('销量').first()
    await salesHeader.click()
    await page.waitForTimeout(500)

    expect(page.url()).toContain('sortBy=salesCount')
  })

  test('按销售额排序', async ({ page }) => {
    const salesAmountHeader = page.getByText('销售额').first()
    await salesAmountHeader.click()
    await page.waitForTimeout(500)

    expect(page.url()).toContain('sortBy=salesAmount')
  })

  // ========== 分页 (15-16) ==========

  test('翻页操作', async ({ page }) => {
    // Mock 更多数据以展示分页
    await page.route('**/api/admin/products*', async (route) => {
      if (route.request().method() !== 'GET') return
      const url = new URL(route.request().url())
      const pg = Number(url.searchParams.get('page')) || 1
      const size = Number(url.searchParams.get('size')) || 10
      // 生成 25 条数据以触发分页
      const allItems = Array.from({ length: 25 }, (_, i) => ({
        ...MOCK_PRODUCTS[i % MOCK_PRODUCTS.length],
        id: `p${String(i + 1).padStart(3, '0')}`,
        name: `商品 ${i + 1}`,
      }))
      const start = (pg - 1) * size
      const items = allItems.slice(start, start + size)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          data: { items, total: 25, page: pg, size },
        }),
      })
    })

    // 刷新页面以获取新 mock 数据
    await page.reload()
    await page.waitForTimeout(500)

    // 应展示分页器
    await expect(page.getByText('共 25 条记录')).toBeVisible()

    // 点击第 2 页
    await page.getByRole('button', { name: '2' }).click()
    await page.waitForTimeout(500)

    // 应显示第二页数据
    await expect(page.getByText('商品 11')).toBeVisible()
  })

  test('每页条数切换', async ({ page }) => {
    // Mock 大量数据
    await page.route('**/api/admin/products*', async (route) => {
      if (route.request().method() !== 'GET') return
      const url = new URL(route.request().url())
      const pg = Number(url.searchParams.get('page')) || 1
      const size = Number(url.searchParams.get('size')) || 10
      const allItems = Array.from({ length: 50 }, (_, i) => ({
        ...MOCK_PRODUCTS[i % MOCK_PRODUCTS.length],
        id: `p${String(i + 1).padStart(3, '0')}`,
        name: `商品 ${i + 1}`,
      }))
      const start = (pg - 1) * size
      const items = allItems.slice(start, start + size)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          data: { items, total: 50, page: pg, size },
        }),
      })
    })

    await page.reload()
    await page.waitForTimeout(500)

    // 修改每页条数为 20
    const sizeSelect = page.locator('select').filter({ hasText: '' }).last()
    // Pagination 的 pageSize select 在分页区域
    const paginationSelect = page.locator('.flex.items-center.justify-between select')
    await expect(paginationSelect).toBeVisible({ timeout: 5000 });
    await paginationSelect.selectOption('20')
    await page.waitForTimeout(500)

    // 验证 URL 更新
    expect(page.url()).toContain('size=20')
  })

  // ========== 多选 (17-18) ==========

  test('单选行', async ({ page }) => {
    // 点击第一行的 checkbox
    const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
    await firstCheckbox.click()

    // 应显示"已选 1 项"
    await expect(page.getByText('已选 1 项')).toBeVisible()
  })

  test('全选当页', async ({ page }) => {
    // 点击表头的全选 checkbox
    // ProductTable 中全选 checkbox 在绝对定位的容器中
    const headerCheckbox = page.locator('thead input[type="checkbox"]').first()
    // 如果 thead 中没有，使用浮动定位的 checkbox
    const floatingCheckbox = page.locator('.absolute.top-0.left-0 input[type="checkbox"]')

    const targetCheckbox = await headerCheckbox.isVisible() ? headerCheckbox : floatingCheckbox
    await targetCheckbox.click()

    // 应选中全部 5 行
    await expect(page.getByText('已选 5 项')).toBeVisible()
  })

  // ========== 批量操作 (19-23) ==========

  test('批量上架/下架按钮在**未选中任何行**时根本不渲染（#5877）', async ({ page }) => {
    // #5877：改前是两枚常驻 `disabled` 按钮（纯视觉噪音）⇒ 现在未选中时**不在 DOM 里**
    await expect(page.getByRole('button', { name: '批量上架' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '批量下架' })).toHaveCount(0)
    // 常驻按钮仍在（判据不能靠「按钮都没了」蒙对）
    await expect(page.getByRole('button', { name: '批量导出' })).toBeVisible()
    // 选中一行 ⇒ 两枚按钮出现（不是「永远不渲染」）
    await page.locator('tbody input[type="checkbox"]').first().click()
    await expect(page.getByRole('button', { name: '批量上架' })).toBeVisible()
    await expect(page.getByRole('button', { name: '批量下架' })).toBeVisible()
  })

  test('批量上架操作', async ({ page }) => {
    // 选中一行
    await page.locator('tbody input[type="checkbox"]').first().click()

    // #5877：按钮在选中后才出现 ⇒ 这里直接可见即用（不再有 disabled→enabled 的过渡）
    const btn = page.getByRole('button', { name: '批量上架' })
    await expect(btn).toBeVisible()
    await btn.click()

    // 应弹出确认弹窗
    await expect(page.getByText('立即上架')).toBeVisible()
    await expect(page.getByText(/是否确认上架/)).toBeVisible()

    // 点击确定
    await page.getByRole('button', { name: '确定' }).click()
    await page.waitForTimeout(500)

    // 应显示成功提示
    await expect(page.getByText(/已上架/)).toBeVisible({ timeout: 5_000 })
  })

  test('批量下架操作', async ({ page }) => {
    await page.locator('tbody input[type="checkbox"]').first().click()

    const btn = page.getByRole('button', { name: '批量下架' })
    await btn.click()

    await expect(page.getByText('立即下架')).toBeVisible()
    await page.getByRole('button', { name: '确定' }).click()
    await page.waitForTimeout(500)

    // toast "已下架 N 个商品"（避免 strict mode: filter 中 <option>已下架</option> 不可见 + badge + toast）
    await expect(page.getByText(/已下架 \d+ 个商品/)).toBeVisible({ timeout: 5_000 })
  })

  test('批量删除操作', async ({ page }) => {
    // 选中行后，行操作列出现删除按钮
    await page.locator('tbody input[type="checkbox"]').first().click()

    // 找到行内的删除按钮（红色）
    const deleteBtn = page.locator('tbody button').filter({ hasText: '删除' }).first()
    await deleteBtn.click()

    // 弹出删除确认
    await expect(page.getByText('删除商品')).toBeVisible()
    await expect(page.getByText('确认删除后数据将无法恢复')).toBeVisible()
  })

  test('批量导出', async ({ page }) => {
    const exportBtn = page.getByRole('button', { name: '批量导出' })
    await exportBtn.click()
    await page.waitForTimeout(500)

    // 验证导出 API 被调用（通过 mock 验证）
    await expect(page.getByText('导出成功')).toBeVisible({ timeout: 5_000 })
  })

  // ========== 行操作 (24-29) ==========

  test('查看按钮跳转商品详情', async ({ page }) => {
    // on_sale 商品有"查看"按钮
    const viewBtn = page.locator('tbody button').filter({ hasText: '查看' }).first()
    await viewBtn.click()

    // 应跳转到 /products/{id}
    await page.waitForURL(/\/products\/p/, { timeout: 5_000 })
    expect(page.url()).toContain('/products/p')
  })

  test('编辑按钮跳转商品编辑页', async ({ page }) => {
    const editBtn = page.locator('tbody button').filter({ hasText: '编辑' }).first()
    await editBtn.click()

    await page.waitForURL(/\/products\/.*\/edit/, { timeout: 5_000 })
    expect(page.url()).toContain('/edit')
  })

  test('上架按钮（已下架商品）', async ({ page }) => {
    // p003（日式棉麻窗帘 原木色）是 off_sale 状态，有"上架"按钮
    //（#5877：注释里不再用「商品ID」指代行 —— 该列已移除）
    await expect(page.locator('tbody button').filter({ hasText: /^上架$/ }).first()).toBeVisible({ timeout: 5000 });
    await page.locator('tbody button').filter({ hasText: /^上架$/ }).first().click()

    // 弹出确认
    await expect(page.getByText('立即上架')).toBeVisible()
    await page.getByRole('button', { name: '取消' }).click()
  })

  test('下架按钮（出售中商品）', async ({ page }) => {
    // on_sale 商品有"下架"按钮
    await expect(page.locator('tbody button').filter({ hasText: /^下架$/ }).first()).toBeVisible({ timeout: 5000 });
    await page.locator('tbody button').filter({ hasText: /^下架$/ }).first().click()

    await expect(page.getByText('立即下架')).toBeVisible()
    await page.getByRole('button', { name: '取消' }).click()
  })

  test('删除按钮弹出确认', async ({ page }) => {
    const deleteBtn = page.locator('tbody button').filter({ hasText: '删除' }).first()
    if (await deleteBtn.isVisible()) {
      await deleteBtn.click()

      await expect(page.getByText('删除商品')).toBeVisible()
      await expect(page.getByText('确认删除后数据将无法恢复，是否继续？')).toBeVisible()
    }
  })

  test('新增商品按钮跳转', async ({ page }) => {
    const newBtn = page.getByRole('button', { name: /新增商品/ })
    await newBtn.click()

    await page.waitForURL(/\/products\/new/, { timeout: 5_000 })
    expect(page.url()).toContain('/products/new')
  })

  // ========== 整行点击 + 操作按钮平铺（2026-11-09 用户裁定，issue #8849） ==========
  //
  // 用户逐字：「一、商品管理列表页：1、需要支持商品非操作区域整行可点击，点击跳转至对应商品的商品详情页；
  // 2、操作一列：把商品对应的可操作按钮直接展示出来，不要收在“...”里面」。
  // 本组判据走真浏览器：整行点击是**导航**（jsdom 里只有 `onView` 被调用，验不到地址栏），
  // 操作按钮平铺是**同屏可见**（验「没有 ⋯ 才看得到」与真机观感）。
  test('操作按钮平铺：没有「更多操作」，在架行直接露出 编辑/查看/推荐/下架/删除', async ({ page }) => {
    // 每行都不再有 ⋯ 触发器（旧形态的机器读数）
    await expect(page.getByRole('button', { name: '更多操作' })).toHaveCount(0)

    const row = page.locator('tbody tr').filter({ hasText: '北欧简约遮光窗帘 灰色系列' })
    for (const label of ['编辑', '查看', '推荐', '下架', '删除']) {
      await expect(row.getByRole('button', { name: label, exact: true })).toBeVisible()
    }

    // 已下架行：上架 / 查看 / 编辑 / 删除 同屏，且不再出现「下架」
    const offSaleRow = page.locator('tbody tr').filter({ hasText: '日式棉麻窗帘 原木色' })
    for (const label of ['上架', '查看', '编辑', '删除']) {
      await expect(offSaleRow.getByRole('button', { name: label, exact: true })).toBeVisible()
    }
    await expect(offSaleRow.getByRole('button', { name: '下架', exact: true })).toHaveCount(0)
  })

  test('点非操作区域（商品标题）⇒ 整行跳对应商品详情', async ({ page }) => {
    // 详情页会打若干非本判据接口：认证夹具直接按 fixture 回（不依赖 `fallback` 的路由顺序），
    // 其余返回空成功体 —— 避免 401 把整页踢到登录页 / 通知中心（那样「行点击 → /products/p001」
    // 会变成与被测行为无关的假红）。
    await page.route('**/api/**', (route) => {
      const url = route.request().url()
      if (url.includes('/api/auth/me')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              id: '1',
              username: '13800138000',
              name: '管理员',
              roles: ['admin'],
              capabilities: { mibaoChat: true },
              tenantId: 1,
              tenantName: '测试企业',
            },
          }),
        })
      }
      if (url.includes('/api/auth/')) return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: null }),
      })
    })

    await page.getByText('北欧简约遮光窗帘 灰色系列').click()
    await expect(page).toHaveURL(/\/products\/p001$/, { timeout: 10_000 })
  })

  test('点行复选框只勾选、不跳详情', async ({ page }) => {
    const row = page.locator('tbody tr').filter({ hasText: '北欧简约遮光窗帘 灰色系列' })
    await row.getByRole('checkbox').check()
    await expect(row.getByRole('checkbox')).toBeChecked()
    // 仍停在列表页（行点击不得被复选框冒泡触发）
    await expect(page).toHaveURL(/\/products(\?.*)?$/)
  })
})
