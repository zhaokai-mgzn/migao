// case_ids: PR-037, PR-046, PR-048, PR-062, UI-074, WH-004
//
// 「新增入库单」**独立整页** `/inbound-orders/new`（issue #5844，用户 2026-10-01 裁定：
//   「新增入库单的布局很怪异，应该和订单，商品设计风格对齐」）。
//
// 本文件守的是**建单动线的前端判据**（从 tests/unit/pages/inbound-orders.test.tsx /
// inbound-orders-decimal.test.tsx / inbound-orders-opening.test.tsx **迁移**过来 —— 同一批判据
// 换了个落点，**一条都没弱化**）：
//   ① 版式：是**整页**（页头返回 + Card 分区 + 吸底汇总条），**不再有建单弹窗**
//      —— 与 /orders/new、/products/new 同族（UI-074）；
//   ② 建单：勾 SKU ⇒ 一行 = 一个批次 ⇒ 提交 payload **逐字段**不变（PR-037）；
//   ③ 数值语义：数量「大于 0 且最多 1 位小数」（PR-046 / PR-048 / UI-055）；
//   ④ 期初建账单条录入：来源=opening ⇒ 旧系统批次号列 + 0.5 米尾料可提交（PR-062）；
//   ⑤ 批次号默认生成且可修改（issue #10468）：勾选 SKU 后带出服务端预生成的默认批次号，可改成旧 ERP 批次号；
//   ⑥ 「单据信息」版式收口（issue #5912）：入库日期 = **标准尺寸**的原生 date 控件且**默认当天**（本地日）、
//      备注 = **多行文本域** —— 这条**取代** #5871「日期跨 2 列」的口径（跨列正是控件被拉伸的成因）。
//   ⑦ 主区上下区块（issue #10739）：单据信息 → 入库明细单列同宽，不再使用 xl 两栏
//      （小屏 / 中等宽度下右栏被挤压、明细展示不全）。
//   ⑧ 「单据信息」字段区重新排版（issue #10748）：每字段一个栅格单元（宽屏 4 列 / 中屏 2 列 / 小屏 1 列），
//      供应商下拉铺满单元、新增供应商紧贴标签、备注并入栅格跨 3 列 ⇒ 两行排满、无空列。
//
// ⚠️ 建单契约逐字段钉住；issue #10388 起供应商选择额外带 `supplierId`（名称快照 `supplier` 仍在），其余字段不变。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockCreate = vi.fn()
// #10468：新增入库单页的默认批次号预生成（只预检不占号）
const mockNextBatchNos = vi.fn()
const mockGetProducts = vi.fn()
const mockGetProduct = vi.fn()
// #7799：仓库下拉的数据源（`warehouseApi.list()` ⇒ `Warehouse[]`）
const mockWarehouseList = vi.fn()
// #10388：供应商档案下拉 + 现场新增
const mockSupplierList = vi.fn()
const mockSupplierCreate = vi.fn()

// 用 vi.hoisted 造**稳定**的 router 对象：否则每次渲染都换一个新 push，断言取不到调用记录
const { mockPush, stableRouter } = vi.hoisted(() => {
  const mockPush = vi.fn()
  const stableRouter = {
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }
  return { mockPush, stableRouter }
})

vi.mock('next/navigation', () => ({
  useRouter: () => stableRouter,
  usePathname: () => '/inbound-orders/new',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))

vi.mock('@/lib/api', () => ({
  inboundOrderApi: {
    create: (...a: unknown[]) => mockCreate(...a),
    nextBatchNos: (...a: unknown[]) => mockNextBatchNos(...a),
  },
  productApi: {
    getProducts: (...a: unknown[]) => mockGetProducts(...a),
    getProduct: (...a: unknown[]) => mockGetProduct(...a),
  },
  warehouseApi: {
    list: (...a: unknown[]) => mockWarehouseList(...a),
  },
  supplierApi: {
    list: (...a: unknown[]) => mockSupplierList(...a),
    create: (...a: unknown[]) => mockSupplierCreate(...a),
  },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import NewInboundOrderPage from '@/app/(dashboard)/inbound-orders/new/page'

const createdOrder = {
  id: 'o-1',
  inboundNo: 'RK-20260923-0001',
  inboundDate: '2026-09-23',
  supplier: '柯桥××布行',
  status: 'draft' as const,
  totalAmount: 375,
  items: [],
}

// 仓库夹具（#7799）：默认仓 = 原料仓；一个门店仓；**一个成品仓**（必须被页面排除）
const MATERIAL_WAREHOUSE = {
  id: 501, code: 'MAIN', name: '一号原料仓', warehouseType: 'material', isDefault: true, status: 'active',
}
const STORE_WAREHOUSE = {
  id: 502, code: 'MD', name: '门店仓', warehouseType: 'store', isDefault: false, status: 'active',
}
const FINISHED_WAREHOUSE = {
  id: 601, code: 'CP', name: '成品仓', warehouseType: 'finished', isDefault: false, status: 'active',
}
// 供应商夹具：在用采购供应商 / 停用供应商 / 加工厂（加工厂不应出现在入库供应商下拉）
const ACTIVE_SUPPLIER = { id: 'sup-1', name: '柯桥××布行', status: 'active', type: 'material' }
const INACTIVE_SUPPLIER = { id: 'sup-2', name: '已停用布行', status: 'inactive', type: 'material' }
const PROCESSOR_SUPPLIER = { id: 'sup-3', name: '外发加工厂', status: 'active', type: 'processor' }

let batchNoSeq = 0

beforeEach(() => {
  vi.clearAllMocks()
  // #10468：每个用例从 0001 起按调用次数发默认批次号（与真实服务端同形）
  batchNoSeq = 0
  mockNextBatchNos.mockImplementation(() =>
    Promise.resolve({
      data: { data: [`PC-261224-${String(++batchNoSeq).padStart(3, '0')}`] },
    }),
  )
  mockWarehouseList.mockResolvedValue({
    data: { data: [MATERIAL_WAREHOUSE, STORE_WAREHOUSE, FINISHED_WAREHOUSE] },
  })
  mockSupplierList.mockResolvedValue({
    data: { data: [ACTIVE_SUPPLIER, INACTIVE_SUPPLIER, PROCESSOR_SUPPLIER] },
  })
  mockGetProducts.mockResolvedValue({
    data: { data: { items: [{ id: 'prod-1', name: '遮光窗帘布', skuCode: 'HUOHAO-01' }] } },
  })
  mockGetProduct.mockResolvedValue({
    data: {
      data: {
        id: 'prod-1',
        name: '遮光窗帘布',
        skus: [
          { id: '2097126615461462018', colorName: '米白', doorWidth: '2.8', sellingMethod: 'bulk_cut', price: 30, stock: 5 },
        ],
      },
    },
  })
})

// 时区 / 时钟类用例的还原（同 products.test.tsx 的 #4783 红证写法）：不还原会污染同进程的其它用例
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

/** 与页面 `localToday` 同源派生（只用本地 getter）—— 期望值不写死字符串 */
const localDayOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** 建单页走法：选商品 → 勾 SKU → 返回四格（卷数 / 入库米数（米） / 单价 / 卷长） */
async function openWithLine() {
  fireEvent.change(screen.getByPlaceholderText('商品名称 / 货号'), { target: { value: '遮光' } })
  fireEvent.click(await screen.findByRole('button', { name: /遮光窗帘布/ }))
  fireEvent.click(await screen.findByRole('checkbox'))
  // #10468：等服务端预生成的默认批次号落到输入框里，避免依赖微任务时序
  const batch = (await screen.findByLabelText(/批次号$/)) as HTMLInputElement
  await waitFor(() => expect(batch.value).toMatch(/^PC-\d{6}-\d{3,4}$/))
  return {
    rolls: (await screen.findByLabelText(/卷数$/)) as HTMLInputElement,
    qty: (await screen.findByLabelText(/入库米数（米）$/)) as HTMLInputElement,
    cost: screen.getByLabelText(/单价$/) as HTMLInputElement,
    roll: screen.getByLabelText(/卷长$/) as HTMLInputElement,
    batch,
  }
}

describe('建单页版式：整页（不是弹窗），与 /orders/new、/products/new 同族（UI-074）', () => {
  it('页头（返回 + 标题 + 一句口径）+ 两个分区卡片 + 吸底汇总条都在；页面里**没有**弹窗', async () => {
    render(<NewInboundOrderPage />)

    // 页头：h1 标题 + 返回按钮（点它回列表）
    expect(screen.getByRole('heading', { level: 1, name: '新增入库单' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    // 分区卡片：单据信息 / 入库明细 两个 h2
    expect(screen.getByRole('heading', { level: 2, name: '单据信息' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '入库明细' })).toBeInTheDocument()
    // 吸底汇总条（与 /orders/new 的 fee-summary-bar 同族）
    const bar = screen.getByTestId('inbound-create-summary-bar')
    expect(bar).toBeInTheDocument()
    expect(screen.getByTestId('inbound-create-total')).toHaveTextContent('¥0.00')
    // 🔴 本页**不是弹窗**：改造前建单是 `Modal`（role=dialog），「版式怪异」就出在那个弹窗里
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('主区是上下区块：单据信息 → 入库明细单列同宽，不再有 xl 两栏（issue #10739）', async () => {
    render(<NewInboundOrderPage />)

    const layout = screen.getByTestId('inbound-new-layout')
    expect(layout).toHaveClass('grid-cols-1')
    expect(layout.className, '主区仍按视口断点分左右两栏').not.toMatch(/xl:grid-cols-/)
    const titles = Array.from(layout.querySelectorAll('h2')).map((el) => el.textContent?.trim())
    expect(titles).toEqual(['单据信息', '入库明细'])
  })

  it('字段区重新排版：供应商下拉铺满、新增供应商紧贴标签、备注并入栅格且宽屏跨 3 列（issue #10748）', async () => {
    render(<NewInboundOrderPage />)

    const supplier = (await screen.findByLabelText('供应商')) as HTMLSelectElement
    expect(supplier, '供应商原生 select 缺 w-full（列宽被撑开、控件只有自然宽度）').toHaveClass('w-full')

    const createBtn = screen.getByTestId('inbound-supplier-create')
    const labelRow = createBtn.parentElement as HTMLElement
    expect(labelRow).toHaveClass('gap-2')
    expect(labelRow.className, '新增供应商仍被 justify-between 推到列的右端').not.toContain('justify-between')

    const grid = screen.getByTestId('inbound-fields')
    expect(grid).toHaveClass('md:grid-cols-2')
    expect(grid, '宽屏应为 4 列栅格（单据来源 / 供应商 / 送货单号 / 入库日期）').toHaveClass(
      'min-[1400px]:grid-cols-4',
    )
    expect(grid.children.length, '字段栅格应有 6 个单元（5 个字段 + 备注）').toBe(6)

    const remark = screen.getByLabelText('备注')
    expect(grid.contains(remark), '备注应并入字段栅格（不再单独一块）').toBe(true)
    expect(remark.parentElement).toHaveClass('min-[1400px]:col-span-3')
  })

  it('「返回」与「取消」都回列表页（同一落点，不留在半截表单上）', async () => {
    render(<NewInboundOrderPage />)

    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(mockPush).toHaveBeenCalledWith('/inbound-orders')

    mockPush.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(mockPush).toHaveBeenCalledWith('/inbound-orders')
  })

  it('入库日期是**标准尺寸**的原生 date 控件：不再跨列、也不再吃满整格（改前是 md:col-span-2 + w-full）', async () => {
    render(<NewInboundOrderPage />)

    const dateField = screen.getByTestId('inbound-date-field')
    // 日期控件还在，且仍是原生 date 输入（钉「恰好 1 个」，不是 not.toBeNull —— 后者是弱断言）
    const dateInputs = dateField.querySelectorAll('input[type="date"]')
    expect(dateInputs.length).toBe(1)
    const dateInput = dateInputs[0] as HTMLInputElement
    expect(dateInput.type).toBe('date')

    const grid = dateField.parentElement as HTMLElement
    expect(grid).toHaveClass('md:grid-cols-2')
    expect(grid).toHaveClass('min-[1400px]:grid-cols-4')

    // 🔴 靶心①：**没有任何字段跨列** —— 跨列正是「控件被拉伸到整行宽」的成因。
    //    改前（#5871 的口径）：日期字段恰好跨 2 列 ⇒ 数量 1；
    //    若有人顺手把别的字段也拉宽 ⇒ 数量 > 0 ⇒ 红（防静默扩大改动）。
    const spanning = Array.from(grid.children).filter((el) => el.className.includes('md:col-span-2'))
    expect(spanning.length).toBe(0)
    // #10748 起备注并入栅格（宽屏跨 3 列），不再是 5 个单元
    expect(grid.children.length).toBe(6)
  })

  it('入库日期**默认当天** = **本地日**（写 `toISOString().slice(0, 10)` 的实现在这里必红）', async () => {
    // 判别力前置（与同仓 products.test.tsx 的 #4783 红证同款、同因）：CI runner 是 **UTC**
    // ⇒ 不钉进程时区时「本地日 == UTC 日」，旧实现也会绿（那是空断言，不是判据）。
    // `vi.stubEnv('TZ', …)` 在 Node 上会真的改掉进程时区（stub 后本地 getter 走 UTC+8）。
    vi.stubEnv('TZ', 'Asia/Shanghai')
    // 时刻用**显式 +08:00 偏移**（绝对时刻，与机器时区无关）= CST 2026-10-02 01:00，
    // 其 UTC 表示 = 2026-10-01T17:00Z ⇒ 落在缺陷窗口（CST 00:00~08:00）**正中**。
    const instant = new Date('2026-10-02T01:00:00+08:00')
    vi.setSystemTime(instant)

    render(<NewInboundOrderPage />)
    const dateInput = screen
      .getByTestId('inbound-date-field')
      .querySelector('input[type="date"]') as HTMLInputElement

    const localDay = localDayOf(instant)
    // 判别力自断言：此刻 UTC 日 ≠ 本地日（否则本用例没有判别力）
    expect(instant.toISOString().slice(0, 10)).toBe('2026-10-01')
    expect(localDay).toBe('2026-10-02')
    // 改前（空值）此断言实测红：expected '2026-10-02' / received ''
    expect(dateInput.value).toBe(localDay)
  })

  it('备注是**多行文本域**（textarea / rows≥3 / 整行宽）—— 改前是单行 input', async () => {
    render(<NewInboundOrderPage />)

    // label 与控件真关联（`htmlFor` + `id`）⇒ 这里能用 getByLabelText 取到它
    const remark = screen.getByLabelText('备注')
    expect(remark.tagName).toBe('TEXTAREA')
    expect(Number((remark as HTMLTextAreaElement).rows)).toBeGreaterThanOrEqual(3)
    expect(remark.className).toMatch(/(^|\s)w-full(\s|$)/)
    // F9（issue #10602）：placeholder 显式 neutral-600（缺省会落默认 neutral-400，对比度不足）
    expect(remark.className).toContain('placeholder:text-neutral-600')
    expect(remark.className).not.toContain('placeholder:text-neutral-400')
  })
})

describe('建单：一行 = 一个批次，payload 逐字段（PR-037）', () => {
  it('勾选 SKU 后提交：数量/单价/缸号随行提交，采购收货不带旧系统批次号', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText(/单价$/), { target: { value: '12.5' } })
    fireEvent.change(screen.getByLabelText(/缸号$/), { target: { value: 'G-2026-0912' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    // 采购收货（缺省来源）不得带旧系统批次号（V118 / issue #5153：两列两义，填了后端会拒）
    expect(payload.source).toBe('purchase')
    expect(payload.items).toEqual([
      {
        productId: 'prod-1',
        skuId: '2097126615461462018',
        quantity: 30,
        unitCost: 12.5,
        dyeLot: 'G-2026-0912',
        batchNo: 'PC-261224-001',
        legacyBatchNo: null,
        rollLengthM: null,
        rollCount: null,
      },
    ])
    // 建完回列表（V194 起建单即过账，列表里已是 posted）
    expect(mockPush).toHaveBeenCalledWith('/inbound-orders')
  })

  // ══ #5904 靶心：id 是**雪花号**（> 2^53），必须原样字符串提交 ══
  // 线上实测（2026-10-01）：真实 skuId `2097126615461462018`（2699-01 米白色 / 3.2 米）经
  // `Number()` 变成 `2097126615461462000`（末位被吞）⇒ 服务端查不到该 SKU ⇒ 保存恒失败：
  // 「商品明细第 1 项的 SKU 不属于该商品（或不存在），请重新选择」。
  // 本判据用**真实量级**的 id，玩具 id（如 `11`）永远测不出这个洞 —— 这正是它当初溜过去的原因。
  it('#5904: SKU id 是雪花号字符串 ⇒ 提交体里逐字原样（不得被 Number() 截断）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const sent = mockCreate.mock.calls[0][0].items[0].skuId
    expect(typeof sent).toBe('string')
    expect(sent).toBe('2097126615461462018')
    // 反面钉法：Number() 之后的值（末位被吞）**不得**出现在提交体里
    expect(sent).not.toBe(String(Number('2097126615461462018')))
  })

  it('🔴 建单契约字段逐字段钉住：payload 键集合 + `inboundDate` 提交**控件里的值**（含默认当天）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.change(
      screen.getByTestId('inbound-date-field').querySelector('input[type="date"]') as HTMLInputElement,
      { target: { value: '2026-09-30' } },
    )
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    // 顶层键集合 —— 版式改动**不得**顺手增删字段。
    // 改前逐字 7 个；#7799 起**只多** warehouseId（仓库由自由文本改选真仓，
    // 文本快照 `warehouse` 仍保留给列表/详情显示 ⇒ 是「加一个」而不是「换一个」）。
    expect(Object.keys(payload).sort()).toEqual([
      'inboundDate', 'items', 'remark', 'source', 'supplier', 'supplierDocNo', 'supplierId', 'warehouse', 'warehouseId',
    ])
    // 未选择供应商 ⇒ 档案引用与名称快照都为空（保持既有「供应商可空」口径）
    expect(payload.supplierId).toBeNull()
    expect(payload.supplier).toBeNull()
    // 用户改过日期 ⇒ 提交改后的值（默认当天只影响初始值，不锁死用户输入）
    expect(payload.inboundDate).toBe('2026-09-30')
  })

  it('一行都没有 ⇒ 拦住（不调建单接口）', async () => {
    render(<NewInboundOrderPage />)
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('至少勾选一个 SKU')),
    )
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

describe('批次号默认生成且可修改（issue #10468；UI-074 / PR-037 改判）', () => {
  it('明细表「批次号」列是输入框：勾选 SKU 后带出服务端预生成的默认号，并随行提交', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { batch } = await openWithLine()

    expect(screen.getByText('批次号')).toBeInTheDocument()
    expect(batch.value).toBe('PC-261224-001')
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0].batchNo).toBe('PC-261224-001')
  })

  it('批次号可改成旧 ERP 批次号（非 PC 号段）并随行提交', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { batch } = await openWithLine()

    fireEvent.change(batch, { target: { value: 'OLD-ERP-2024-0001' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0].batchNo).toBe('OLD-ERP-2024-0001')
  })
})

describe('入库数量：1 位小数（PR-046，issue #5063）', () => {
  it('60.5 米通过提交前校验，并按**原值** 60.5 提交（改前 Number.isInteger 必红）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '60.5' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    // 原值提交：不得被取整成 61、也不得被截断成 60。
    // ⚠️ 断言挂在**整个 items 数组**上（不是 `items[0]`）—— 数组长度也是判据的一部分
    //    （迁移前如此，迁移不许降级）。
    expect(mockCreate.mock.calls[0][0].items).toEqual([{
      productId: 'prod-1',
      skuId: '2097126615461462018',
      quantity: 60.5,
      unitCost: null,
      dyeLot: null,
      batchNo: 'PC-261224-001',
      legacyBatchNo: null,
      rollLengthM: null,
      rollCount: null,
    }])
    const { toast } = await import('sonner')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('整数 10 逐值不变地通过（本单只放开小数位，不改整数场景）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0].quantity).toBe(10)
  })
})

describe('入库数量：超 1 位小数显式拒绝（PR-048，issue #5063）', () => {
  it.each(['2.755', '1.05'])(
    '%s ⇒ 提交前拦下（不静默取整），文案含「1 位小数」，且不调建单接口',
    async (value) => {
      render(<NewInboundOrderPage />)
      const { qty } = await openWithLine()
      fireEvent.change(qty, { target: { value } })
      fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

      const { toast } = await import('sonner')
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('1 位小数')),
      )
      // 没有把 2.755 变成 2.8 / 2.7 发出去 —— fail-closed。
      expect(mockCreate).not.toHaveBeenCalled()
    },
  )

  // 下限自 issue #5153（GAP-12）起由「≥1 米」放宽为「**大于 0** 米」：
  //   0.5 米的实物尾料**必须能提交**（用户逐字：「剩余了大量的 0.5 米左右的批次布料」）；
  //   0 / 负数仍逐条被拒（放宽下限不等于取消下限）。判据本体见 lib/stock-quantity.test.ts。
  it('0.5 ⇒ **通过**（实物尾料可登记；改前被 ≥1 挡在提交前）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '0.5' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0].quantity).toBe(0.5)
  })

  it.each(['0', '-1'])('%s ⇒ 仍按「大于 0」下限拒绝（下限仍存在）', async (value) => {
    render(<NewInboundOrderPage />)
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    const { toast } = await import('sonner')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('大于 0')))
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

describe('期初建账单条录入（PR-062，V118 / issue #5153）', () => {
  it('来源选「期初建账」⇒ 出现旧系统批次号列，**0.5 米能提交**且旧号随行提交', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    // ① 先按**采购收货**（缺省来源）加一行 ⇒ **没有**「旧系统批次号」列
    //    （那一列对采购入库没有意义：旧系统批次号与系统批次号两列两义，填了后端会拒）
    const { qty } = await openWithLine()
    expect(screen.queryByLabelText(/旧系统批次号/)).toBeNull()

    // ② 切到「期初建账」⇒ 明细表多出该列（可填）
    fireEvent.change(screen.getByLabelText('单据来源'), { target: { value: 'opening' } })
    expect(screen.getByText('旧系统批次号')).toBeInTheDocument()
    expect(await screen.findByLabelText(/旧系统批次号/)).toBeInTheDocument()

    fireEvent.change(qty, { target: { value: '0.5' } })
    fireEvent.change(screen.getByLabelText(/旧系统批次号/), { target: { value: 'OLD-2024-0001' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload.source).toBe('opening')
    // 🔴 **八字段逐值 + 数组长度**（`toEqual`，不是 `toMatchObject`）——迁移**不许降级**：
    //    只钉两个字段会漏掉「少一个键」「多一行」「unitCost/dyeLot/rollLengthM/rollCount 写错」这类回归。
    expect(payload.items).toEqual([
      {
        productId: 'prod-1',
        skuId: '2097126615461462018',
        quantity: 0.5,
        unitCost: null,
        dyeLot: null,
        batchNo: 'PC-261224-001',
        legacyBatchNo: 'OLD-2024-0001',
        rollLengthM: null,
        rollCount: null,
      },
    ])
    const { toast } = await import('sonner')
    expect(toast.error).not.toHaveBeenCalled()
  })
})

// ========== 建单三格（数量 / 单价 / 卷长）的数值语义（issue #5228 缺口 2 / UI-055）==========
//
// ⚠️ 判据**不建在「`0.` 中间态」上**：jsdom 把 `type="number"` 的 `"0."` 归一成 `""`，
// 真 Chromium 归一成 `"0"`（#5228 主会话真浏览器实测，两套读数**相反**）。这里一律用
// `fireEvent.change` **一次给完整串**，钉的是与引擎无关的语义：
// 完整串 ⇒ 原值提交；空 ⇒ `null`（**不是 0**）；`0` ⇒ **不被当空**。
describe('入库三格（数量 / 单价 / 卷长）的数值语义 —— 与引擎无关（UI-055）', () => {
  it('三格各给完整串 `0.5` ⇒ 原值提交 0.5（不取整、不当空）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty, cost, roll } = await openWithLine()
    fireEvent.change(qty, { target: { value: '0.5' } })
    fireEvent.change(cost, { target: { value: '0.5' } })
    fireEvent.change(roll, { target: { value: '0.5' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0]).toMatchObject({
      quantity: 0.5,
      unitCost: 0.5,
      rollLengthM: 0.5,
    })
  })

  it('单价 / 卷长 留空 ⇒ `null`（**不是 0**）—— 「没填」与「填了 0」是两回事', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { cost, roll } = await openWithLine()
    // 空态先在自己这一层确认（不依赖 DOM 对非法数字的归一化，故也与引擎无关）
    expect(cost.value).toBe('')
    expect(roll.value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const item = mockCreate.mock.calls[0][0].items[0]
    expect(item.unitCost).toBeNull()
    expect(item.rollLengthM).toBeNull()
  })

  it('卷长 `0` 不被当空：输入 0 ⇒ 提交 rollLengthM: 0（不是 null）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { roll } = await openWithLine()
    fireEvent.change(roll, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0].rollLengthM).toBe(0)
  })

  it('单价 `0` ⇒ 显式拒绝并说清口径（既不静默当 0 提交、也不静默当空）', async () => {
    render(<NewInboundOrderPage />)
    const { cost } = await openWithLine()
    fireEvent.change(cost, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('入库单价必须大于 0')),
    )
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

// ========== 按卷录入（issue #7644 / #7709）：卷数 × 卷长 ⇒ 入库米数 ==========
//
// 用户 2026-10-24 报障：按「1 卷 × 70 米」登记，系统只 +1 米（当时明细表只有「数量」一格，
// 单位是米，而旁边的「卷长」只是留档）。同日选择的口径：采购入库也按「卷数 × 卷长」算米数
// **＋** 把表单的单位写清楚。
// 🔴 2026-10-25（issue #7709）改判：换算的**权威在服务端** —— 本页把「卷数」原样提交
// （`rollCount`），服务端算 `inbound_order_items.quantity`（恒为米）；格下那行只是**预览**。
// 改前换算在前端（#7646），客户端不乘（旧 bundle / 直接填数量）= 少记 70 倍。
// 卷数留空 = 按米手填（散剪 / 尾料走这条路，payload 里 `rollCount: null`）。
describe('按卷录入：卷数 × 卷长 ⇒ 入库米数（issue #7644 / #7709）', () => {
  /**
   * 判据 1（**本包红证**）：卷数 1 + 卷长 70 ⇒ payload 带 `rollCount: 1`，数量格显示 70（只读）。
   *
   * 改前（#7709 之前）服务端不认卷数、只认随行的 quantity ⇒ 旧 bundle 送 1 就记 1 米；
   * 现在换算归服务端，前端即使送错也不影响库存 —— 这条钉的是「卷数确实到了服务端」。
   */
  it('卷数 1 + 卷长 70 ⇒ payload 带 rollCount=1，数量格预览 70（只读）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { rolls, qty, roll } = await openWithLine()

    fireEvent.change(rolls, { target: { value: '1' } })
    fireEvent.change(roll, { target: { value: '70' } })

    expect(qty.value).toBe('70')
    expect(qty.readOnly).toBe(true)
    // 换算式摆在格下（商家提交前能核对「这是 1 卷 × 70 米」）
    expect(screen.getByText('1 卷 × 70 米')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0]).toMatchObject({
      quantity: 70,
      rollLengthM: 70,
      rollCount: 1,
    })
  })

  it('卷数 3 + 卷长 60 ⇒ 180 米（多卷同样按乘积）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { rolls, qty, roll } = await openWithLine()
    fireEvent.change(rolls, { target: { value: '3' } })
    fireEvent.change(roll, { target: { value: '60' } })
    expect(qty.value).toBe('180')
  })

  it('卷数留空 + 只填每卷米数 70 ⇒ 入库米数自动填 70，按 1 卷提交（issue #10171）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty, roll } = await openWithLine()

    // 用户原话：输入每卷米数后自动填充到数量那一栏（卷数留空时按 1 卷理解）
    fireEvent.change(roll, { target: { value: '70' } })

    expect(qty.value).toBe('70')
    // 卷数留空仍可手填（散剪 / 尾料按米录入的出口不堵）
    expect(qty.readOnly).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0]).toMatchObject({
      quantity: 70,
      rollLengthM: 70,
      rollCount: null,
    })
  })

  it('卷数留空 ⇒ 入库米数（米）可手填，payload 与改前逐字一致（负控）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)
    const { qty } = await openWithLine()
    expect(qty.readOnly).toBe(false)
    fireEvent.change(qty, { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0].items[0]).toMatchObject({
      quantity: 30,
      rollLengthM: null,
      rollCount: null,
    })
  })

  it('卷数 0.5 ⇒ 显式拒绝（半卷按米入库：卷数留空、数量填米）', async () => {
    render(<NewInboundOrderPage />)
    const { rolls, roll } = await openWithLine()
    fireEvent.change(rolls, { target: { value: '0.5' } })
    fireEvent.change(roll, { target: { value: '70' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('卷数必须是正整数')),
    )
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('卷数 × 卷长 不是 0.1 米粒度（1 × 67.25）⇒ 显式拒绝，不静默取整', async () => {
    render(<NewInboundOrderPage />)
    const { rolls, roll } = await openWithLine()
    fireEvent.change(rolls, { target: { value: '1' } })
    fireEvent.change(roll, { target: { value: '67.25' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    const { toast } = await import('sonner')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('1 位小数')),
    )
    expect(mockCreate).not.toHaveBeenCalled()
  })

  // 类级守卫（issue #7644 / #10171）：本页的米数输入**必须写明是入库米数** ——
  // 裸「数量」正是这次踩坑的形态（商家会读成卷数）。将来谁再把它改回「数量」⇒ 红。
  it('类级守卫：明细表头写明「入库米数（米）」，页面里不存在裸的「数量」表头/输入', async () => {
    render(<NewInboundOrderPage />)
    await openWithLine()
    const headers = Array.from(screen.getByRole('table').querySelectorAll('thead th')).map(
      (th) => th.textContent,
    )
    expect(headers).toContain('入库米数（米）*')
    expect(headers).toContain('卷长(米/卷)')
    expect(headers.some((h) => h?.includes('数量'))).toBe(false)
    expect(screen.queryByLabelText(/ 数量$/)).toBeNull()
    expect(screen.queryByLabelText(/ 数量（米）$/)).toBeNull()
  })
})

// ============================================================ #10388 供应商改选档案 + 现场新增

describe('建单页「供应商」改选档案并支持现场新增（#10388）', () => {
  it('只拉采购供应商：请求带 type=material；加工厂不进下拉，停用档案不可选', async () => {
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('供应商')) as HTMLSelectElement
    expect(mockSupplierList).toHaveBeenCalledWith(undefined, 'material')
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).toContain('柯桥××布行')
    expect(labels).toContain('已停用布行（已停用）')
    expect(labels.join('|')).not.toContain('外发加工厂')
    const inactive = Array.from(select.options).find((o) => o.value === 'sup-2')!
    expect(inactive.disabled).toBe(true)
    expect(Array.from(select.options).find((o) => o.value === 'sup-1')!.disabled).toBe(false)
  })

  it('选已有供应商 ⇒ 提交带 supplierId（档案引用）与 supplier（名称快照）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('供应商')) as HTMLSelectElement
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1))
    fireEvent.change(select, { target: { value: 'sup-1' } })
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload.supplierId).toBe('sup-1')
    expect(payload.supplier).toBe('柯桥××布行')
  })

  it('现场新增供应商 ⇒ 建档后自动选中，提交带新档案 id + 名称', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    mockSupplierCreate.mockResolvedValue({
      data: { data: { id: 'sup-new', name: '新染整厂', status: 'active', type: 'material' } },
    })
    render(<NewInboundOrderPage />)

    await screen.findByLabelText('供应商')
    fireEvent.click(screen.getByTestId('inbound-supplier-create'))
    expect(screen.getByRole('dialog', { name: '新增供应商' })).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('inbound-new-supplier-name'), { target: { value: '  新染整厂  ' } })
    fireEvent.click(screen.getByTestId('inbound-new-supplier-save'))

    await waitFor(() =>
      expect(mockSupplierCreate).toHaveBeenCalledWith({ name: '新染整厂', type: 'material', status: 'active' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新增供应商' })).toBeNull())
    expect((screen.getByLabelText('供应商') as HTMLSelectElement).value).toBe('sup-new')

    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload.supplierId).toBe('sup-new')
    expect(payload.supplier).toBe('新染整厂')
  })

  it('新增名称为空 ⇒ 本地拦住、不调建档接口', async () => {
    render(<NewInboundOrderPage />)
    await screen.findByLabelText('供应商')
    fireEvent.click(screen.getByTestId('inbound-supplier-create'))
    fireEvent.click(screen.getByTestId('inbound-new-supplier-save'))

    expect(await screen.findByText('请填写供应商名称')).toBeInTheDocument()
    expect(mockSupplierCreate).not.toHaveBeenCalled()
  })

  it('供应商清单读取失败 ⇒ 可见失败态 + 重试真重发；不显示成「还没有供应商档案」', async () => {
    let rejectFirst!: (e: Error) => void
    mockSupplierList.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { rejectFirst = reject }),
    )
    render(<NewInboundOrderPage />)
    await waitFor(() => expect(rejectFirst).toBeTypeOf('function'))
    rejectFirst(new Error('network down'))

    const error = await screen.findByTestId('inbound-supplier-error')
    expect(error.textContent).toContain('供应商清单读取失败')
    expect(screen.queryByTestId('inbound-supplier-empty')).toBeNull()

    const callsBeforeRetry = mockSupplierList.mock.calls.length
    fireEvent.click(screen.getByTestId('inbound-supplier-error-retry'))
    await waitFor(() => expect(mockSupplierList.mock.calls.length).toBe(callsBeforeRetry + 1))
    await waitFor(() =>
      expect((screen.getByLabelText('供应商') as HTMLSelectElement).options.length).toBeGreaterThan(1),
    )
  })

  it('清单为空 ⇒ 给出新增入口提示（不是空白下拉）', async () => {
    mockSupplierList.mockResolvedValue({ data: { data: [] } })
    render(<NewInboundOrderPage />)

    expect(await screen.findByTestId('inbound-supplier-empty')).toHaveTextContent('还没有供应商档案')
    expect(screen.getByTestId('inbound-supplier-create')).toBeInTheDocument()
  })
})

// ============================================================ #7799 仓库改选真实原料仓

/**
 * #7799 / WH-004：建单页的「仓库 / 仓位」由**自由文本**改为**选真实仓库**（原料仓）。
 *
 * 改前商家写「一号仓」「1号仓」「一号仓库」是三个不同字符串 —— 库存对不到任何一个仓。
 * 四条判据：① 下拉只列非成品仓（成品仓不能收布料）；② 预选默认仓（无默认选第一个，不空白）；
 * ③ 提交体带 `warehouseId` + 仓名快照；④ 读不到仓列表时给可行动提示，**不退回自由文本**。
 */
describe('建单页「仓库 / 仓位」改选真实原料仓（#7799 / WH-004）', () => {
  it('仓库下拉只列非成品仓：夹具给了原料仓 + 门店仓 + 成品仓 ⇒ 成品仓选项不存在', async () => {
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('仓库 / 仓位')) as HTMLSelectElement
    // 选项文案 = 「名称（类型中文）」；值 = 仓 id（提交体再转数字）
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      '一号原料仓（原料仓）',
      '门店仓（门店仓）',
    ])
    // 靶心：成品仓**不得**出现在候选里（它只装打包后的成品帘）
    expect(Array.from(select.options).map((o) => o.textContent).join('|')).not.toContain('成品仓')
    expect(Array.from(select.options).map((o) => o.value)).not.toContain('601')
  })

  it('预选**默认仓**（服务端已把默认仓排最前）⇒ 首屏就有仓，不需要商家先点一下', async () => {
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('仓库 / 仓位')) as HTMLSelectElement
    expect(select.value).toBe('501')
  })

  it('没有默认仓 ⇒ 选第一个可选的仓（留空 = 一张不落仓的单，比选错更糟）', async () => {
    mockWarehouseList.mockResolvedValue({
      data: { data: [{ ...STORE_WAREHOUSE }, FINISHED_WAREHOUSE] },
    })
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('仓库 / 仓位')) as HTMLSelectElement
    expect(select.value).toBe('502')
  })

  it('提交体带 `warehouseId`（数字）与**仓名**文本快照（列表 / 详情仍按文本显示）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload.warehouseId).toBe(501)
    expect(payload.warehouse).toBe('一号原料仓')
  })

  it('换一个仓 ⇒ 提交体跟着变（不是把默认仓写死）', async () => {
    mockCreate.mockResolvedValue({ data: { data: createdOrder } })
    render(<NewInboundOrderPage />)

    const select = (await screen.findByLabelText('仓库 / 仓位')) as HTMLSelectElement
    fireEvent.change(select, { target: { value: '502' } })
    const { qty } = await openWithLine()
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '确认入库' }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload.warehouseId).toBe(502)
    expect(payload.warehouse).toBe('门店仓')
  })

  it('仓库读取失败 ⇒ 一行可行动提示（不静默空白、也**不**退回自由文本输入框）', async () => {
    mockWarehouseList.mockRejectedValue(new Error('network down'))
    render(<NewInboundOrderPage />)

    const hint = await screen.findByTestId('inbound-warehouse-error')
    expect(hint.textContent).toContain('仓库读取失败，请刷新重试')
    // 第二套口径不许回来：仓库位不再有自由文本输入，也没有空的下拉（空下拉 = 静默空白）
    expect(screen.queryByLabelText('仓库 / 仓位')).toBeNull()
  })
})
