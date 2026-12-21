// case_ids: HR-001, HR-002, HR-003
import { test, expect } from '../../fixtures'

// ==================== Inline Mock Data ====================

const MOCK_EMPLOYEES = [
  { id: 1, name: '系统管理员', phone: '13800138000', position: '管理员', status: 'active', permissions: ['*'], createdAt: '2026-06-01 10:00' },
  { id: 2, name: '张美华', phone: '13957168235', position: '客服', status: 'active', permissions: ['orders:view', 'customers:view'], createdAt: '2026-06-02 14:00' },
  { id: 3, name: '李晓明', phone: '13712345678', position: '运营', status: 'disabled', permissions: ['products:view', 'products:edit'], createdAt: '2026-06-03 09:00' },
  { id: 4, name: '王芳', phone: '13687654321', position: '销售', status: 'active', permissions: ['orders:view', 'orders:create'], createdAt: '2026-06-04 16:00' },
  { id: 5, name: '陈伟', phone: '13511112222', position: '财务', status: 'active', permissions: [], createdAt: '2026-06-05 11:00' },
]

// #2969 岗位=角色体系：岗位下拉数据源（含岗位默认权限 code）
const MOCK_POSITIONS = [
  { id: 'r-admin', name: '管理员', code: 'admin', permissions: [], createdAt: '2026-06-01' },
  { id: 'r-cs', name: '客服', code: 'customer_service', permissions: [{ id: 'p1', code: 'orders:view', name: '查看订单' }, { id: 'p2', code: 'customers:view', name: '查看客户' }], createdAt: '2026-06-01' },
  { id: 'r-op', name: '运营', code: 'operator', permissions: [{ id: 'p3', code: 'dashboard:view', name: '查看数据看板' }], createdAt: '2026-06-01' },
]

const MOCK_MENUS = [
  // ⚠️ 本表是**合成 mock**（`/api/admin/roles/all` 的响应假数据），不是真实菜单源；但它承载判据
  // 「选岗位 ⇒ 默认权限预填」的**节点名 → 权限码**映射 ⇒ 节点名取**现役**菜单名，免得 spec
  // 描述一个已不存在的菜单（🔴 2026-10-17 issue #7087：`dashboard:view` 现只由**最前席位一级项**
  // 「经营看板」承载 —— 原 mock 名「工作台」是**已撤销的组名**）。
  { id: 1, code: 'dashboard', name: '经营概览', children: [{ id: 11, code: 'dashboard:view', name: '查看数据看板', label: '查看数据看板' }] },
  { id: 2, code: 'products', name: '商品管理', children: [
    { id: 21, code: 'products:view', name: '查看商品', label: '查看商品' },
    { id: 22, code: 'products:edit', name: '编辑商品', label: '编辑商品' },
    { id: 23, code: 'products:delete', name: '删除商品', label: '删除商品' },
  ]},
  { id: 3, code: 'orders', name: '订单管理', children: [
    { id: 31, code: 'orders:view', name: '查看订单', label: '查看订单' },
    { id: 32, code: 'orders:create', name: '创建订单', label: '创建订单' },
    { id: 33, code: 'orders:ship', name: '发货管理', label: '发货管理' },
  ]},
  { id: 4, code: 'customers', name: '客户管理', children: [{ id: 41, code: 'customers:view', name: '查看客户', label: '查看客户' }] },
  { id: 5, code: 'settings', name: '系统设置', children: [
    { id: 51, code: 'employees:manage', name: '员工管理', label: '员工管理' },
    { id: 52, code: 'roles:manage', name: '岗位权限', label: '岗位权限' },
  ]},
]

function buildPaginatedResponse(items: typeof MOCK_EMPLOYEES, page = 1, size = 10) {
  const start = (page - 1) * size
  return { success: true, data: { total: items.length, page, size, items: items.slice(start, start + size) } }
}

// ==================== Tests ====================

test.describe('员工管理页面', () => {
  let page

  test.beforeEach(async ({ page: p }) => {
    page = p
    // Mock employees list with filtering
    await page.route('**/api/admin/users*', (route) => {
      const method = route.request().method()
      const url = new URL(route.request().url())
      if (method === 'GET') {
        const keyword = url.searchParams.get('keyword') || ''
        const status = url.searchParams.get('status') || ''
        let filtered = [...MOCK_EMPLOYEES]
        if (keyword) filtered = filtered.filter((e) => e.name.includes(keyword) || e.phone.includes(keyword))
        if (status) filtered = filtered.filter((e) => e.status === status)
        const pageNum = parseInt(url.searchParams.get('page') || '1')
        route.fulfill({ contentType: 'application/json', body: JSON.stringify(buildPaginatedResponse(filtered, pageNum)) })
      } else if (method === 'POST') {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { id: 99 } }) })
      } else if (method === 'PUT') {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true }) })
      } else {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true }) })
      }
    })

    // Mock menus/permissions tree
    await page.route('**/api/admin/menus*', (route) => {
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: MOCK_MENUS }) })
    })

    // #2969 岗位下拉数据源（岗位=角色体系）
    await page.route('**/api/admin/roles/all*', (route) => {
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: MOCK_POSITIONS }) })
    })

    // issue #10017：操作权限目录 —— `order:update`（订单操作）不在菜单树里，只在员工弹窗的
    // 「操作权限」节出现；`products:view` 已在 MOCK_MENUS 里 ⇒ 不得在该节重复
    await page.route('**/api/admin/permissions*', (route) => {
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            { id: 'perm-order-update', code: 'order:update', name: '订单操作' },
            { id: 'perm-products-view', code: 'products:view', name: '查看商品' },
          ],
        }),
      })
    })

    await page.goto('/employees')
    await page.waitForLoadState('load')
    // issue #10227：员工筛选默认收起；既有功能用例先展开筛选入口。
    await page.getByTestId('search-panel-toggle').click()
  })

  test('页面标题正确显示', async () => {
    await expect(page.getByRole('heading', { name: /员工管理/ })).toBeVisible()
  })

  test('员工列表表格渲染', async () => {
    await expect(page.locator('table')).toBeVisible()
    await expect(page.getByText('系统管理员')).toBeVisible()
  })

  test('表格列头正确显示', async () => {
    const headers = ['姓名', '手机号', '岗位', '状态']
    for (const h of headers) {
      await expect(page.getByRole('columnheader', { name: h })).toBeVisible({ timeout: 5000 })
    }
  })

  test('添加员工按钮可打开创建弹窗', async () => {
    await page.getByRole('button', { name: /新增员工/ }).click()
    await expect(page.locator('[role="dialog"]')).toBeVisible()
    await expect(page.locator('[role="dialog"]').getByRole('heading', { name: /新增员工/ })).toBeVisible()
  })

  test('创建弹窗包含姓名、手机号、岗位字段，不含用户名字段', async () => {
    await page.getByRole('button', { name: /新增员工/ }).click()
    const modal = page.locator('[role="dialog"]')
    // 用户名字段已删除（#1830），应不存在
    await expect(modal.locator('input[placeholder*="用户名"]')).not.toBeVisible()
    // 必填字段：姓名、手机号；岗位改为下拉（#2969）
    await expect(modal.locator('input[placeholder*="姓名"]')).toBeVisible()
    await expect(modal.locator('input[placeholder*="手机号"]')).toBeVisible()
    await expect(modal.locator('select').first()).toBeVisible()
    await expect(modal.getByText('岗位 *')).toBeVisible()
  })

  test('搜索筛选栏不含角色下拉（#2946：前端去角色化，仅岗位展示）', async () => {
    // #2946：列表页移除「角色/全部角色」筛选下拉（遗留 UI）——
    // 弹窗已去角色字段（#2909）、列表无角色列，筛选口径统一为前端不暴露角色
    await expect(page.getByText('全部角色')).toHaveCount(0)
    await expect(page.locator('select').filter({ hasText: /角色/ })).toHaveCount(0)
  })

  test('搜索框可按姓名搜索', async () => {
    const searchInput = page.locator('input[placeholder*="搜索"]')
    await searchInput.fill('张美华')
    await searchInput.press('Enter')
    await expect(page.locator('table')).toBeVisible()
  })

  test.skip('状态切换按钮存在', async () => {
    // 前端渲染: button.rounded-full > span.rounded-full.bg-white (toggle dot)
    // title 属性为 "点击禁用" 或 "点击启用"
    const toggleButtons = page.getByTitle(/点击禁用|点击启用/)
    const count = await toggleButtons.count()
    if (count > 0) {
      expect(count).toBeGreaterThanOrEqual(1)
    } else {
      // fallback: find buttons containing the white dot span
      const altButtons = page.locator('button').filter({ has: page.locator('span.rounded-full') })
      expect(await altButtons.count()).toBeGreaterThanOrEqual(1)
    }
  })

  test('删除按钮可打开确认弹窗', async () => {
    const deleteBtns = page.getByRole('button', { name: /删除/ })
    const count = await deleteBtns.count()
    if (count > 0) {
      await deleteBtns.first().click()
      await expect(page.locator('[role="dialog"]').filter({ hasText: /删除|确认/ })).toBeVisible({ timeout: 5000 })
    }
  })

  test('编辑按钮可打开编辑弹窗', async () => {
    const editBtns = page.getByRole('button', { name: /编辑/ })
    const count = await editBtns.count()
    if (count > 0) {
      await editBtns.first().click()
      await expect(page.locator('[role="dialog"]')).toBeVisible()
      await expect(page.getByText(/编辑员工/)).toBeVisible()
    }
  })

  test('创建员工 - 必填字段为空时提示第一个校验错误（姓名）', async () => {
    await page.getByRole('button', { name: /新增员工/ }).click()
    const modal = page.locator('[role="dialog"]')
    // 不填任何字段直接点创建 — 应触发姓名校验，而非用户名校验（#1830）
    await modal.getByRole('button', { name: /创建|保存/ }).click()
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible({ timeout: 5000 })
    // 不应出现「请输入用户名」错误
    await expect(page.getByText(/请输入用户名/)).not.toBeVisible()
  })

  test('员工状态 Badge 正确显示', async () => {
    // Active users show "启用" or badge
    await expect(page.locator('table')).toBeVisible()
    const statusCells = page.locator('text=/启用|禁用/')
    expect(await statusCells.count()).toBeGreaterThanOrEqual(1)
  })

  test('分页组件正确显示', async () => {
    await expect(page.locator('text=/共.*条/').first()).toBeVisible({ timeout: 5000 });
  })

  test('重置按钮清空搜索条件', async () => {
    const searchInput = page.locator('input[placeholder*="搜索"]')
    await searchInput.fill('测试')
    // issue #10227：筛选展开后行内「重置密码」也会匹配 /重置/，这里限定筛选区的「重置」。
    await expect(page.getByRole('button', { name: '重置', exact: true })).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: '重置', exact: true }).click()
    await expect(searchInput).toHaveValue('')
  })
  test('创建员工 - 岗位下拉选岗位自动带默认权限，payload 提交岗位名与权限（#2969）', async ({ page: p }) => {
    const modal = p.locator('[role="dialog"]')
    let postedBody = null
    await p.route('**/api/admin/users*', async (route) => {
      if (route.request().method() === 'POST') {
        postedBody = JSON.parse(route.request().postData() || '{}')
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: { id: 99 } }) })
      } else { await route.continue() }
    })
    await p.getByRole('button', { name: /新增员工/ }).click()
    // 岗位字段为下拉（#2969），不再是自由输入框
    await expect(modal.locator('input[placeholder*="选择或输入岗位"]')).toHaveCount(0)
    const posSelect = modal.locator('select').first()
    await posSelect.selectOption('客服')
    // 选客服岗位 → 权限树自动带出客服默认权限（查看订单 + 查看客户 被勾选）
    const orderCb = modal.locator('label').filter({ hasText: '查看订单' }).locator('input[type="checkbox"]')
    const customerCb = modal.locator('label').filter({ hasText: '查看客户' }).locator('input[type="checkbox"]')
    await expect(orderCb).toBeChecked()
    await expect(customerCb).toBeChecked()
    await modal.locator('input[placeholder*="姓名"]').fill('岗位测试')
    await modal.locator('input[placeholder*="手机号"]').fill('13900001111')
    await modal.getByRole('button', { name: /创建|保存/ }).click()
    await expect(p.locator('[data-sonner-toast]').first()).toBeVisible({ timeout: 5000 })
    expect(postedBody).not.toBeNull()
    // 前端去角色化契约保持：payload 不含 role 字段（角色由后端按岗位解析）
    expect(postedBody).not.toHaveProperty('role')
    expect(postedBody.position).toBe('客服')
    expect(postedBody.permissions).toEqual(expect.arrayContaining(['orders:view', 'customers:view']))
  })

  test('编辑员工 - 「操作权限」可按人补 order:update（issue #10017）', async ({ page: p }) => {
    let putBody: any = null
    await p.route('**/api/admin/users/*', async (route) => {
      if (route.request().method() === 'PUT') {
        putBody = JSON.parse(route.request().postData() || '{}')
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true }) })
      } else {
        await route.continue()
      }
    })

    await p.getByRole('button', { name: /编辑/ }).first().click()
    const modal = p.locator('[role="dialog"]')
    await expect(modal.getByText('操作权限')).toBeVisible()

    const orderUpdate = modal.locator('[data-testid="action-perm-order:update"]')
    await expect(orderUpdate).not.toBeChecked()
    await orderUpdate.check()

    await modal.getByRole('button', { name: /保存/ }).click()
    await expect(p.locator('[data-sonner-toast]').first()).toBeVisible({ timeout: 5000 })
    // 强断言（不写 `not.toBeNull` 这类存在性断言）：请求体必须真的带上 order:update
    expect(putBody.permissions).toEqual(expect.arrayContaining(['order:update']))
  })
})
