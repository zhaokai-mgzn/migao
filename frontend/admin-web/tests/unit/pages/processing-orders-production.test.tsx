// case_ids: PP-011, PG-019, PP-014, OR-072, PP-024
// PP-011（issue #4000，M4-H 按需单据渲染）：加工单生产明细页 /processing-orders/{id}/production
// —— 头部（加工单号/订单号/状态/进度/交期）+ 工序进度表 + 计件汇总 + 打印任务卡入口，
// 接口失败要有友好错误提示与重试（不白屏）。
// PG-019（issue #4202，前端半边）：存量加工单（positions 为空且非 cancelled）显示「补生成工序」
// → 调 POST /production/orders/{orderId}/instantiate（空 body）→ 刷新出工序表与二维码；
// 有数据 / 已取消时按钮不出现；任务卡占位文案不得误导（不得再指向「请先在订单详情生成加工单」）。
// PG-019（issue #4240，前端半边）：真值源 §1「二维码 token 化、可撤销」的 UI 发射点 ——
// 生产明细页「撤销二维码」入口（二次确认后才发 POST .../qr-token/revoke，按 processing:manage 显隐）
// → 撤销后刷新回占位态 + 可见「已撤销」反馈。
// PG-019（issue #4287，前端半边）：撤销的**恢复半边** —— 撤销成功后出现「重新生成二维码」入口
// → POST .../qr-token/regenerate（同 processing:manage 口径）→ 刷新出新码。
// 🔴 不得复用 instantiate（改价后软删实例 ⇒ done_qty 归零 ⇒ 计件工资被清）。
// PP-014（issue #4307 交付物 2，契约所有者 = 后端 4308）：`route_source` **四态**的用户侧可观测面
// —— derived 不提示 / partial 提示另一半取默认 / missing_route 提示「识别的是 X（route_requested_key）
// 但库里没这条路线」/ default 高亮提示核对工序与计件单价；字段缺失 = 未知 ⇒ 不得显示成「已派生」。
// PP-011（issue #4726；**2026-10-27 由 issue #7882 退场**）：页头的「生成二维码（测试用）」联调入口
// 及其逐部位出码弹层已删除（正式发码路径 = 洗水唛部位码 + 撤销 / 重新生成）⇒ 本文件改为**反向**判据：
// 有 processing:manage 也再取不到入口按钮 / 同名对话框（防回归）。
// PP-011（issue #7891，用户 2026-10-27 逐字「面料单不能打印水洗唛，应该打印加工单」）：面料单
// （`order_kind='outbound'`）**隐藏洗水唛入口** —— 任务卡整块不挂（不是 display:none，否则 Ctrl+P
// 仍会打出去）、打印层里只剩那张「面料单」（A4，纸面标题按作业单两型给名）；成品帘加工单照旧
// （反向判据，防「一刀切藏掉」把成品帘的洗水唛也藏了）。
// PP-011（issue #4946，用户裁定 2026-09-21）：**洗水码取代 A4 任务卡** —— 生产页传
// `positions` 给任务卡（每部位一张，码 = 该部位自己的 `scan_url`/`part_token`；
// **纸型后经 issue #5646 改判为 50mm×60mm**，见 `frontend/admin-web/src/components/production/TaskCardPrint.tsx`），
// 撤销语义（`qr_token` 为空 ⇒ 占位文案）逐字保留；纸面张数另按开数（issue #7816）。
// PP-011（issue #4960 第 3 条 / #4961，2026-09-21）：① 实例显示名 `逻辑名 · 部位` 的**口径唯一性**
// —— 本页「待开工」原先手拼了一份，与同页进度表两套口径 ⇒ 改判为同走 `operationDisplayName`
// （正/负态各一条：`精裁 · 布帘` / 部位无关只显示逻辑名）；② 工序进度表那枚「必完」badge 退场。
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mockDetail = vi.fn()
// issue #7870：加工单（A4）纸面读的是**订单详情**（与订单详情页打印同一份 DTO）
const mockGetOrder = vi.fn()
const mockGetOrderOperations = vi.fn()
const mockGetPiecework = vi.fn()
const mockInstantiate = vi.fn()
const mockRecordPrint = vi.fn()
const mockRevokeQrToken = vi.fn()
// issue #4287：撤销后的**恢复半边**（重新生成二维码）—— 必须是**窄**接口，不得复用 instantiate
// （instantiate 的签名幂等判据在改价后会软删实例、清掉 done_qty ⇒ 连带清掉计件工资）。
const mockRegenerateQrToken = vi.fn()
const mockRepriceUnpricedInstances = vi.fn()
// issue #4949 起「待开工」（`StuckPointsReport`）也走替身：缺省给空报表，
// 单条用例可覆盖出「卡点行」—— 那是**实例显示口径**（`逻辑名 · 部位`）的第三个消费面。
const mockGetStuckPoints = vi.fn()
// 精裁输出清单（issue #5693）：本页经**套件只读端点**取该单各套的清单（行粒度 = 套 × 部位）——
// 服务端唯一实现，与工人端扫码详情同一份。缺省给空清单，单条用例可覆盖出清单行。
const mockListSets = vi.fn()

vi.mock('@/lib/api', () => ({
  processingOrderApi: {
    detail: (...args: unknown[]) => mockDetail(...args),
  },
  // issue #7870：加工单（A4）纸面的数据源 = `GET /api/admin/orders/{id}`（权限 order:detail）
  orderApi: {
    getOrder: (...args: unknown[]) => mockGetOrder(...args),
  },
  // issue #5693：精裁输出清单的取数入口（后端 `GET /api/admin/processing-order-sets`）。
  processingOrderSetApi: {
    list: (...args: unknown[]) => mockListSets(...args),
  },
  productionApi: {
    getOrderOperations: (...args: unknown[]) => mockGetOrderOperations(...args),
    getPiecework: (...args: unknown[]) => mockGetPiecework(...args),
    instantiate: (...args: unknown[]) => mockInstantiate(...args),
    recordPrint: (...args: unknown[]) => mockRecordPrint(...args),
    revokeQrToken: (...args: unknown[]) => mockRevokeQrToken(...args),
    regenerateQrToken: (...args: unknown[]) => mockRegenerateQrToken(...args),
    repriceUnpricedInstances: (...args: unknown[]) => mockRepriceUnpricedInstances(...args),
    // issue #4949：本 mock 此前**缺** `getStuckPoints` ⇒ 页面调用时抛 TypeError 被 try/catch 吞掉
    // （测试仍 PASS，但 stderr 一直有噪音，且「待开工」面板恒走错误分支 —— 假覆盖）。
    // ⇒ 恒给**成功**值（缺省 = 空报表，见 `beforeEach`），让页面走真实渲染路径。
    getStuckPoints: (...args: unknown[]) => mockGetStuckPoints(...args),
  },
}))

// 权限显隐用例需要切换当前用户（usePermission → useAuthStore(selector)）
const mockUseAuthStore = vi.fn()
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector: any) => (selector ? selector(mockUseAuthStore()) : mockUseAuthStore()),
}))

vi.mock('@/lib/use-route-id', () => ({
  useRouteId: () => 'JG-20260917-0001',
}))

import ProductionDetailPage from '@/app/(dashboard)/processing-orders/[id]/production/page'
// 份数口径的**唯一实现**（issue #7816）：纸面张数 = Σ 开数 —— 判据从同一个函数取期望值，不写死数字
import { washLabelCopies } from '@/lib/wash-label-content'

const PROCESSING_ORDER = {
  id: 'po-1',
  orderId: 'order-uuid-1',
  orderNo: 'MG20260917001',
  processingOrderNo: 'JG-20260917-0001',
  customerName: '李四',
  expectedDeliveryDate: '2026-09-25',
  status: 'in_processing' as const,
  generatedAt: '2026-09-17 10:00:00',
}

/** 加工单（A4）纸面读的订单详情（issue #7870）：字段与订单详情页打印**同源**（不另拼一套映射） */
const ORDER_FOR_PRINT = {
  id: 'order-uuid-1',
  orderNo: 'MG20260917001',
  customerName: '李四',
  customerPhone: '13456789000',
  customerAddress: 'hangzhou',
  createdAt: '2026-09-17T10:00:00+08:00',
  requiredDeliveryDate: '2026-09-25',
  items: [
    {
      id: 'item-1',
      productName: '布艺遮光帘A',
      skuCode: '2659',
      quantity: 10.1,
      unit: '米',
      processingInfo: { colorName: '桂月白露', doorWidth: '3.2米' },
    },
  ],
}

/** issue #4946：纸面/弹层的码 = **该部位自己的** `scan_url`（不是加工单号，也不是单张 qr_token） */
const PART_SCAN_URL = 'https://app.migaozn.com/s/7K3M9QP2'
const PART_SHORT_CODE = '7K3M9QP2'
/** issue #4287：重新发码后该部位拿到的是**新**码（旧纸不作废就成了假话） */
const PART_SCAN_URL_REISSUED = 'https://app.migaozn.com/s/9Z2X4WQ7'
const PART_SHORT_CODE_REISSUED = '9Z2X4WQ7'

const OPERATIONS = {
  order_id: 'order-uuid-1',
  qr_token: 'qr-token-abc123',
  positions: [
    {
      position_name: '布帘',
      // issue #4946：粒度 = 商品行 = 部位，码 = 该部位自己的 `scan_url`（人可读短码 = part_short_code）
      order_item_id: 'item-1',
      position_kind: '布帘',
      set_no: 'JG-20260917-0001-001',
      product_name: '布艺遮光帘A',
      part_token: 'part-token-1',
      part_short_code: PART_SHORT_CODE,
      scan_url: PART_SCAN_URL,
      operations: [
        {
          id: 'op-1',
          seq: 1,
          operation: '精裁-布',
          group: '裁剪',
          unit: '套',
          qty: 2,
          unit_price: 8.5,
          is_must_finish: false,
          status: 'done',
          done_qty: 2,
        },
        {
          id: 'op-2',
          seq: 2,
          operation: '外帘装袋',
          group: '后道',
          unit: '件',
          qty: 2,
          unit_price: 3,
          is_must_finish: true,
          status: 'pending',
          done_qty: 0,
        },
      ],
    },
  ],
  progress: { total: 2, done: 1, percent: 50 },
}

const PIECEWORK = {
  total: 17,
  per_worker: { 蒋雪云: 17 },
  per_operation: [{ operation: '精裁-布', amount: 17 }],
}

const ok = (data: unknown) => ({ data: { success: true, data } })

/**
 * 撤销后后端语义：`qr_token` 置空（工序实例仍在），见 PG-019 data_checks「二维码撤销」。
 *
 * issue #4946：任务卡印的是**部位自己的码**（`scan_url`/`part_token`）⇒ 撤销必须覆盖它们
 * （码失效 ⇒ 读面不再给码），否则页面上仍挂着已作废的码、纸面占位文案也不会出现。
 */
const OPERATIONS_REVOKED = {
  ...OPERATIONS,
  qr_token: null,
  positions: OPERATIONS.positions.map((position) => ({
    ...position,
    part_token: null,
    part_short_code: null,
    scan_url: null,
  })),
}

/**
 * issue #4287 重新发码后的读面：`qr_token` 与每张部位码都换成**新的**
 * （撤销 = 旧纸作废 ⇒ 重新发码**绝不能**把旧码搬回来，否则「已失效」是假话）。
 */
const OPERATIONS_REISSUED = {
  ...OPERATIONS,
  qr_token: 'qr-token-new',
  positions: OPERATIONS.positions.map((position) => ({
    ...position,
    part_token: 'part-token-2',
    part_short_code: PART_SHORT_CODE_REISSUED,
    scan_url: PART_SCAN_URL_REISSUED,
  })),
}

describe('加工单生产明细页', () => {
  beforeEach(() => {
    // 默认 operator（持有 processing:manage ⇒ 撤销入口可见）
    mockUseAuthStore.mockReset().mockReturnValue({
      user: { id: 'u-1', name: '运营', roles: ['operator'], permissions: ['processing:manage'] },
    })
    mockDetail.mockReset().mockResolvedValue(ok(PROCESSING_ORDER))
    mockGetOrder.mockReset().mockResolvedValue(ok(ORDER_FOR_PRINT))
    mockGetOrderOperations.mockReset().mockResolvedValue(ok(OPERATIONS))
    mockGetPiecework.mockReset().mockResolvedValue(ok(PIECEWORK))
    mockInstantiate.mockReset().mockResolvedValue(ok({ qr_token: 'qr-token-abc123', operation_count: 2 }))
    mockRecordPrint.mockReset().mockResolvedValue(ok({ print_count: 1 }))
    mockRevokeQrToken.mockReset().mockResolvedValue(ok({ order_id: 'order-uuid-1', qr_token: null, revoked: true }))
    mockRegenerateQrToken.mockReset().mockResolvedValue(
      ok({ order_id: 'order-uuid-1', qr_token: 'qr-token-new', part_codes: 1 }),
    )
    mockRepriceUnpricedInstances.mockReset().mockResolvedValue(
      ok({ filled: 1, already_priced: 1, still_unpriced: 0, batch_id: 'batch-1' }),
    )
    // 「待开工」缺省 = 空报表（issue #4949：不抛错、走真实渲染路径）
    mockGetStuckPoints.mockReset().mockResolvedValue(
      ok({
        mode: 'A',
        threshold_hours: 4,
        threshold_source: 'default',
        states: { not_started: 0, in_progress: 0, completed: 0 },
        stuck_total: 0,
        stuck: [],
      }),
    )
    // 精裁输出清单缺省 = 空（issue #5693：不抛错、走真实渲染路径）
    mockListSets.mockReset().mockResolvedValue(ok({ total: 0, page: 1, size: 100, items: [] }))
  })

  it('🔴 精裁输出清单（issue #5693）：按加工单号取该单各套的清单并渲染「裁多长 × 几片」；缺值留空', async () => {
    mockListSets.mockResolvedValue(
      ok({
        total: 1,
        page: 1,
        size: 100,
        items: [
          {
            set_id: 'set-14',
            set_no: 'CSO260915-02615-014',
            cut_plan: [
              {
                order_item_id: 'oi-cloth',
                position_kind: '布帘',
                position_name: '布艺遮光帘A',
                component: '主布',
                fabric_meters: 12.3,
                panel_count: 2,
                panel_length_m: 6.15,
                remark: null,
                missing_reason: null,
              },
              {
                order_item_id: 'oi-gauze',
                position_kind: '纱帘',
                position_name: '纱帘-白',
                component: '纱',
                fabric_meters: null,
                panel_count: null,
                panel_length_m: null,
                remark: null,
                missing_reason: '缺幅数（panels）',
              },
            ],
          },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-cut-plan')).toBeInTheDocument())
    // 🔴 取数入口必须点名**加工单号**（行粒度 = 套 × 部位；不按订单号猜）
    expect(mockListSets).toHaveBeenCalledWith(
      expect.objectContaining({ processingOrderNo: 'JG-20260917-0001' }),
    )

    const cloth = screen.getByTestId('cut-plan-row-CSO260915-02615-014-oi-cloth')
    expect(within(cloth).getByText('6.15 米 × 2 片')).toBeInTheDocument()
    expect(within(cloth).getByText('12.30 米')).toBeInTheDocument()

    // 缺值不渲染假数据：留空 + 原因可见，**不**折 0 / 1
    const gauzeRow = screen.getByTestId('cut-plan-row-CSO260915-02615-014-oi-gauze')
    const size = within(gauzeRow).getByTestId('cut-plan-size-CSO260915-02615-014-oi-gauze')
    expect(size).toHaveTextContent('—')
    expect(size).toHaveTextContent('缺幅数')
    expect(size.textContent).not.toContain('× 1 片')
  })

  it('🔴 精裁输出清单接口失败 ⇒ 只该块降级（其余面板照常，页面不白屏）', async () => {
    mockListSets.mockRejectedValue(new Error('boom'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-cut-plan-error')).toBeInTheDocument())
    // 其余面板不受影响（清单失败不吞掉工序/计件）
    expect(screen.getByTestId('production-header')).toBeInTheDocument()
    expect(mockGetOrderOperations).toHaveBeenCalled()
  })

  it('渲染头部信息：加工单号/订单号/状态/交期 + 进度百分比', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())

    expect(screen.getByTestId('production-processing-order-no')).toHaveTextContent('JG-20260917-0001')
    expect(screen.getByTestId('production-order-no')).toHaveTextContent('MG20260917001')
    expect(screen.getByTestId('production-status')).toHaveTextContent('加工中')
    expect(screen.getByTestId('production-delivery-date')).toHaveTextContent('2026-09-25')
    expect(screen.getByTestId('production-progress-text')).toHaveTextContent('50%')
    expect(screen.getByTestId('production-progress-text')).toHaveTextContent('1/2')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  })

  it('用加工单上的 orderId 拉工序与计件，并渲染工序表 + 计件合计（「必完」badge 已退场，issue #4961）', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument())

    expect(mockGetOrderOperations).toHaveBeenCalledWith('order-uuid-1')
    expect(mockGetPiecework).toHaveBeenCalledWith('order-uuid-1')
    // ⚠️ issue #4961 改判（本行原断言 `operation-row-op-2` 里有「必完」badge，夹具 op-2 的
    // `is_must_finish: true` 就是它的红证）：完工口径改为「全部工序实例全绿」后这枚 badge 退场
    // ⇒ 判据换成**反向断言**；删的是门槛标记，**不是**这一行 —— 工序显示名与计件合计照旧。
    expect(screen.queryByText('必完')).toBeNull()
    expect(within(screen.getByTestId('operation-row-op-2')).getByText('外帘装袋')).toBeInTheDocument()
    expect(screen.getByTestId('piecework-total')).toHaveTextContent('¥17.00')
  })

  // ── 实例显示口径（issue #4960 第 3 条核查）：`逻辑名 · 部位` 全站**只有一份**拼装 ──
  // 「待开工」这一行此前在本页**手拼**了 `${logical_name} · ${position}`，与同页进度表
  // （`ProductionProgressTable` → `operationDisplayName`）**两套口径** ⇒ 现在两处都走同一份。
  // ⚠️ 夹具**刻意造出两套实现会分歧的输入**（否则这条判据是空断言）：
  //   ③ 键值带空白（helper 冻结口径会 trim）④ 缺 `logical_name`（helper 不发明名字）。
  it('待开工面板（issue #9851）：标题「待开工」、空态新文案、不再出现「卡在哪」/「上道」', async () => {
    render(<ProductionDetailPage />)

    const panel = await screen.findByTestId('production-stuck-points')
    expect(within(panel).getByRole('heading', { name: '待开工' })).toBeInTheDocument()
    expect(within(panel).getByTestId('production-stuck-points-empty')).toHaveTextContent(
      '没有「等待超过阈值、还没开工」的工序',
    )
    expect(panel.textContent ?? '').not.toContain('卡在哪')
    expect(panel.textContent ?? '').not.toContain('上道')
  })

  it('「待开工」的工序名走唯一口径（`逻辑名 · 部位`）：有部位 ⇒ `精裁 · 布帘`；部位无关 ⇒ 只显示逻辑名、不拼空部位', async () => {
    mockGetStuckPoints.mockResolvedValue(
      ok({
        mode: 'A',
        threshold_hours: 4,
        threshold_source: 'default',
        states: { not_started: 4, in_progress: 0, completed: 0 },
        stuck_total: 4,
        stuck: [
          // ① 正：有部位 ⇒ `逻辑名 · 部位`
          {
            set_id: 'set-1',
            set_no: 'JG-20260917-0001-001',
            // 老服务端残留字段（类型已无 predecessor / seq）：页面不得再渲染「上道完成」/ 道号
            predecessor: { done_at: '2026-09-17 08:00:00', seq: 1 },
            operation: { operation_id: 'op-1', logical_name: '精裁', position: '布帘' },
            stalled_hours: 5.5,
          },
          // ② 负：部位无关工序（`position` 为 null）⇒ 只显示逻辑名，**不拼空部位**
          {
            set_id: 'set-2',
            set_no: 'JG-20260917-0001-002',
            operation: { operation_id: 'op-9', logical_name: '外帘装袋', position: null },
            stalled_hours: 7,
          },
          // ③ 红证：键值带空白 ⇒ helper 的冻结口径会 trim（改前的手拼形态渲染成 ` 韩褶  ·  纱帘 `）
          {
            set_id: 'set-3',
            set_no: 'JG-20260917-0001-003',
            operation: { operation_id: 'op-3', logical_name: ' 韩褶 ', position: ' 纱帘 ' },
            stalled_hours: 2,
          },
          // ④ 红证：缺 `logical_name`（老数据 / 自建工序）⇒ **不发明名字**，落既有空态符 `—`
          //    （改前的手拼形态按 `position` 有值走前半支 ⇒ 渲染成 ` · 布帘`，名是空的）
          {
            set_id: 'set-4',
            set_no: 'JG-20260917-0001-004',
            operation: { operation_id: 'op-4', logical_name: null, position: '布帘' },
            stalled_hours: 3,
          },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getAllByTestId('production-stuck-points-row')).toHaveLength(4))
    const rows = screen.getAllByTestId('production-stuck-points-row')

    // ① 正：逐字 `精裁 · 布帘`（分隔符两侧各一个空格 —— 与 helper 的冻结口径一致）
    expect(rows[0]).toHaveTextContent('精裁 · 布帘')
    // issue #9851：行文案改为「已等待 X 小时未开工」，老服务端的 predecessor 不得再上屏
    expect(rows[0]).toHaveTextContent('已等待 5.5 小时未开工')
    expect(rows[0].textContent ?? '').not.toContain('上道')
    expect(rows[0].textContent ?? '').not.toContain('完成')
    expect(rows[0].textContent ?? '').not.toContain('1. 精裁')
    // ② 负：只显示逻辑名；**不得**出现空部位拖尾（`外帘装袋 ·`）或空态符（`—`）
    expect(rows[1]).toHaveTextContent('外帘装袋')
    expect(rows[1]).not.toHaveTextContent('外帘装袋 ·')
    expect(rows[1]).not.toHaveTextContent('—')
    // ③ 红证：空白被 trim 掉（手拼形态在这里判红）
    expect(rows[2]).toHaveTextContent('韩褶 · 纱帘')
    // ④ 红证：读面没给逻辑名 ⇒ 落空态符，**不得**把「部位」冒充成工序名
    expect(rows[3]).toHaveTextContent('—')
    expect(rows[3]).not.toHaveTextContent('· 布帘')
  })

  // ── 套口径（issue #4686，用户裁定 2026-09-20「一樘窗 = 一套」）──
  // 「工序进度」区块的分组**不是**「部位」（部位 = 布帘/纱帘/帘头，读面键 = `position_kind`），
  // 而是**套**（一樘窗 = 一套）；组头按行业口径显示「第 N 套 / 共 M 套」
  // （真值源 `docs/curtain-production-rules.md` 的「第 N 套/共 M 套」口径 —— 按该文本检索，不写行号）。
  it('工序进度按「套」分组：组头显示「第 1 套 / 共 1 套」，不再把一樘窗称作「部位」', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument())

    // 本夹具 = 单窗订单 ⇒ 逐字「第 1 套 / 共 1 套」
    // ⚠️ 必须**限定在进度表内**（issue #4949）：洗水码纸面（屏幕上 `display:none`）此后也印同一句话，
    // 全页 `getByText` 会命中 2 个元素 ⇒ 误报「multiple elements found」。这里要钉的是**进度表组头**。
    expect(within(screen.getByTestId('position-group-布帘')).getByText('第 1 套 / 共 1 套')).toBeInTheDocument()

    // 红证（改前实测）：组头逐字为「部位：布帘」⇒ 下面两条改前必红
    const group = screen.getByTestId('position-group-布帘')
    expect(within(group).queryByText(/部位/)).toBeNull()
    // 保留可识别信息：这一套是**哪一樘窗**（position_name 作副标题，不再当「部位」标签）
    expect(within(group).getByText('布帘')).toBeInTheDocument()
  })

  it('工序接口失败：给出提示且不白屏（计件仍展示）', async () => {
    mockGetOrderOperations.mockRejectedValue(new Error('boom'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-operations-error')).toBeInTheDocument())

    expect(screen.getByTestId('production-operations-error')).toHaveTextContent('工序进度加载失败')
    expect(screen.getByTestId('production-header')).toBeInTheDocument()
    expect(screen.getByTestId('piecework-total')).toHaveTextContent('¥17.00')
  })

  it('加工单详情失败：显示错误提示 + 重试按钮（可重新拉取）', async () => {
    mockDetail.mockRejectedValueOnce(new Error('network'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-error')).toBeInTheDocument())
    expect(screen.getByTestId('production-error')).toHaveTextContent('加载加工单失败')

    await userEvent.click(screen.getByTestId('production-retry-button'))

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(mockDetail).toHaveBeenCalledTimes(2)
  })

  it('加工单无工序实例：空态提示，不报错', async () => {
    mockGetOrderOperations.mockResolvedValue(ok({ order_id: 'order-uuid-1', qr_token: null, positions: [], progress: { total: 0, done: 0, percent: 0 } }))
    mockGetPiecework.mockResolvedValue(ok({ total: 0, per_worker: {}, per_operation: [] }))
    render(<ProductionDetailPage />)

    // issue #4414：页面有**两个独立请求**（工序 + 计件）；waitFor 只等了其中一个，
    // 后两条**同步断言**依赖另一个已 resolve ⇒ 间歇性红（部署关键路径）。
    // ⇒ 一次 waitFor 同时断言三者。
    await waitFor(() => {
      expect(screen.getByText('暂无工序数据')).toBeInTheDocument()
      expect(screen.getByText('暂无计件数据')).toBeInTheDocument()
      expect(screen.getByTestId('production-header')).toBeInTheDocument()
    })
  })

  // ── PG-019：存量加工单补生成工序（issue #4202 前端半边）──

  it('存量加工单（positions 空 + 非 cancelled）：显示「补生成工序」按钮', async () => {
    mockGetOrderOperations.mockResolvedValue(ok({ order_id: 'order-uuid-1', qr_token: null, positions: [], progress: { total: 0, done: 0, percent: 0 } }))
    mockGetPiecework.mockResolvedValue(ok({ total: 0, per_worker: {}, per_operation: [] }))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-instantiate-button')).toBeInTheDocument())
    expect(screen.getByTestId('production-instantiate-button')).toHaveTextContent('补生成工序')
  })

  it('点击「补生成工序」：调 instantiate（空 body）→ 刷新出工序表与二维码', async () => {
    mockGetOrderOperations
      .mockResolvedValueOnce(ok({ order_id: 'order-uuid-1', qr_token: null, positions: [], progress: { total: 0, done: 0, percent: 0 } }))
      .mockResolvedValue(ok(OPERATIONS))
    mockGetPiecework.mockResolvedValue(ok(PIECEWORK))
    mockInstantiate.mockResolvedValue(ok({ qr_token: 'qr-token-abc123', operation_count: 2 }))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-instantiate-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-instantiate-button'))

    // 空 body = 服务端按订单自动派生工序（冻结契约：positions 可选）
    await waitFor(() => expect(mockInstantiate).toHaveBeenCalledWith('order-uuid-1'))
    // 刷新后出真实工序行 + 二维码；按钮消失（已有工序）
    await waitFor(() => expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument())
    expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument()
    expect(screen.queryByTestId('production-instantiate-button')).not.toBeInTheDocument()
  })

  it('补生成失败：错误提示可见，且按钮保留（可重试）', async () => {
    mockGetOrderOperations.mockResolvedValue(ok({ order_id: 'order-uuid-1', qr_token: null, positions: [], progress: { total: 0, done: 0, percent: 0 } }))
    mockGetPiecework.mockResolvedValue(ok({ total: 0 }))
    mockInstantiate.mockRejectedValueOnce(new Error('422 positions 不能为空'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-instantiate-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-instantiate-button'))

    await waitFor(() => expect(screen.getByTestId('production-instantiate-error')).toBeInTheDocument())
    expect(screen.getByTestId('production-instantiate-button')).toBeInTheDocument()
  })

  it('已有工序实例：不显示「补生成工序」（避免误重插行）', async () => {
    render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument())

    expect(screen.queryByTestId('production-instantiate-button')).not.toBeInTheDocument()
  })

  it('已取消加工单：不显示「补生成工序」（终态不可重生成）', async () => {
    mockDetail.mockResolvedValue(ok({ ...PROCESSING_ORDER, status: 'cancelled' }))
    mockGetOrderOperations.mockResolvedValue(ok({ order_id: 'order-uuid-1', qr_token: null, positions: [], progress: { total: 0, done: 0, percent: 0 } }))
    mockGetPiecework.mockResolvedValue(ok({ total: 0 }))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-instantiate-button')).not.toBeInTheDocument()
  })

  it('🔴 页头「加工费组合」（issue #7833）：整单并集一眼可见（超高/倒幅），缺值如实「—」', async () => {
    // 逐行组合项不同：第 1 行 韩褶+超高、第 2 行 倒幅 ⇒ 页头取并集（去重保序）
    mockDetail.mockResolvedValue(
      ok({
        ...PROCESSING_ORDER,
        items: [
          {
            itemId: 'item-1',
            processingItems: [
              { id: 'pi-1', name: '韩褶', quantity: 1 },
              { id: 'pi-14', name: '超高', quantity: 1 },
            ],
          },
          { itemId: 'item-2', processingItems: [{ id: 'pi-16', name: '倒幅', quantity: 1 }] },
        ],
      }),
    )
    render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getByTestId('production-processing-combo')).toBeInTheDocument())
    // 这正是用户那句「加工单有超高倒幅，但是加工单的各个环节都没有体现出来」的落点
    expect(screen.getByTestId('production-processing-combo')).toHaveTextContent('韩褶、超高、倒幅')

    // 反面对照：加工单没有组合项（存量单）⇒ 如实 `—`（不印空、不编造）
    mockDetail.mockResolvedValue(ok(PROCESSING_ORDER))
    render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getAllByTestId('production-processing-combo').length).toBeGreaterThan(0))
    expect(screen.getAllByTestId('production-processing-combo').at(-1)).toHaveTextContent('—')
  })

  // ── PG-019（#4240 前端半边）：撤销二维码入口（真值源 §1「token 化、可撤销」）──

  it('#4240 有二维码 + 有 processing:manage：入口可达，点开只弹二次确认（未确认不发请求）', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    const entry = screen.getByTestId('production-revoke-button')
    expect(entry).toHaveTextContent('撤销二维码')

    await userEvent.click(entry)

    // 二次确认弹窗出现（口径：真值源 §1 撤销是安全相关写操作，避免误触作废已打印纸件）
    expect(await screen.findByRole('dialog', { name: '撤销二维码' })).toBeInTheDocument()
    // **未确认 ⇒ 一个请求都不许发**（红证：去掉确认直接调端点 ⇒ 本条必红）
    expect(mockRevokeQrToken).not.toHaveBeenCalled()
  })

  it('#4240 弹窗点「取消」：关窗且不发请求', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-revoke-button'))
    await screen.findByRole('dialog', { name: '撤销二维码' })

    await userEvent.click(screen.getByTestId('production-revoke-cancel'))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '撤销二维码' })).not.toBeInTheDocument())
    expect(mockRevokeQrToken).not.toHaveBeenCalled()
    // 入口保留（可再次发起）
    expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument()
  })

  it('#4240 确认撤销：按 orderId 调 revoke → 刷新回占位态 + 可见「已撤销」反馈 + 入口消失', async () => {
    mockGetOrderOperations
      .mockResolvedValueOnce(ok(OPERATIONS))
      .mockResolvedValue(ok(OPERATIONS_REVOKED))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-revoke-button'))
    await screen.findByRole('dialog', { name: '撤销二维码' })
    // issue #4287：入口已落地 ⇒ 弹层不再需要「本页无法重新发码」的免责声明（那是 #4949 的临时措辞），
    // 改为如实指向撤销成功后可用的入口。
    expect(screen.getByTestId('production-revoke-reissue-hint')).toHaveTextContent('重新生成二维码')
    await userEvent.click(screen.getByTestId('production-revoke-confirm'))

    // 生产端点一律走**订单 id**（不是加工单号），与既有 instantiate/print 同口径
    await waitFor(() => expect(mockRevokeQrToken).toHaveBeenCalledWith('order-uuid-1'))

    // 撤销后刷新数据 ⇒ 可撤销入口收起（旧码在页面上不再出现）；纸面那颗码由
    // TaskCardPrint 的组件判据与订单详情页判据覆盖（issue #7902 起本页不再挂纸面）。
    await waitFor(() => expect(screen.queryByTestId('production-revoke-button')).not.toBeInTheDocument())

    // 可见反馈（屏幕上的「已撤销」提示，不是仅 toast）
    const notice = screen.getByTestId('production-revoke-success')
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent('已撤销')
    expect(notice).toHaveTextContent('旧码')
    // 已无可撤销对象 ⇒ 入口收起（防对空 token 重复撤销）
    expect(screen.queryByTestId('production-revoke-button')).not.toBeInTheDocument()
  })

  it('#4240 权限显隐：无 processing:manage（客服）时入口不渲染（有二维码也不渲染）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: 'u-2', name: '客服小王', roles: ['customer_service'], permissions: ['order:list'] },
    })
    render(<ProductionDetailPage />)

    // 页面数据照常加载（工序/二维码都在；issue #7902 起本页**没有打印入口**）
    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    // 红证：去掉显隐判断（无条件渲染按钮）⇒ 本条必红
    expect(screen.queryByTestId('production-revoke-button')).not.toBeInTheDocument()
    // 读面不受影响：工序表照常渲染
    expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument()
  })

  it('#4240 无二维码（qr_token 为空）：不渲染撤销入口（无可撤销对象）', async () => {
    mockGetOrderOperations.mockResolvedValue(ok({ ...OPERATIONS_REVOKED, positions: [] }))
    mockGetPiecework.mockResolvedValue(ok({ total: 0 }))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-revoke-button')).not.toBeInTheDocument()
  })

  it('#4240 撤销失败：弹窗内可见错误提示，不误报成功，入口保留（可重试）', async () => {
    mockRevokeQrToken.mockRejectedValueOnce(new Error('403 Forbidden'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-revoke-button'))
    await screen.findByRole('dialog', { name: '撤销二维码' })
    await userEvent.click(screen.getByTestId('production-revoke-confirm'))

    await waitFor(() => expect(screen.getByTestId('production-revoke-error')).toBeInTheDocument())
    expect(screen.getByTestId('production-revoke-error')).toHaveTextContent('撤销二维码失败')
    // 失败不得走到「已撤销」反馈，也不得把可撤销入口收起来（可重试）
    expect(screen.queryByTestId('production-revoke-success')).not.toBeInTheDocument()
    expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument()
  })

  // ── #4287：撤销后的「重新生成二维码」入口（缺口闭合；**不得**复用 instantiate）──
  // 病根（改前实测）：撤销把 `qr_token` 与**每张部位码**都置空，而页面上没有任何入口能重新发码
  // （「补生成工序」只在 0 部位时渲染）⇒ 商家撤销后印不出可扫的任务卡（#4949 只能写免责声明）。
  // 🔴 硬约束：**不得**把「重新生成」接到 instantiate —— 它的签名幂等判据在工序库改价后会
  // 软删旧实例并重插 ⇒ `done_qty` 归零 ⇒ 连带清掉该单的计件工资。

  it('#4287 撤销成功后：出现「重新生成二维码」入口；点击按 orderId 调 regenerate → 刷新出新码', async () => {
    mockGetOrderOperations
      .mockResolvedValueOnce(ok(OPERATIONS)) // 首屏：有码（可撤销）
      .mockResolvedValueOnce(ok(OPERATIONS_REVOKED)) // 撤销后：占位（此时才该出现重新生成入口）
      .mockResolvedValue(ok(OPERATIONS_REISSUED)) // 重新发码后：新码上屏
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    // 有码时**没有**可重发的对象（对一张有效的码重发 = 静默作废已打印的纸）
    expect(screen.queryByTestId('production-regenerate-button')).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId('production-revoke-button'))
    await screen.findByRole('dialog', { name: '撤销二维码' })
    await userEvent.click(screen.getByTestId('production-revoke-confirm'))

    // 红证（改前实测）：撤销后页面上**没有任何**重新发码入口 ⇒ findByTestId 超时必红
    const entry = await screen.findByTestId('production-regenerate-button')
    expect(entry).toHaveTextContent('重新生成二维码')
    expect(entry).toBeVisible()

    await userEvent.click(entry)

    // 生产端点一律走**订单 id**（与 revoke/instantiate/print 同口径）
    await waitFor(() => expect(mockRegenerateQrToken).toHaveBeenCalledWith('order-uuid-1'))
    // 红证：把入口接到 instantiate ⇒ 下面两条必红（那会清掉报工 ⇒ 计件工资没了）
    expect(mockInstantiate).not.toHaveBeenCalled()
    expect(mockRevokeQrToken).toHaveBeenCalledTimes(1)
    // 新码来自**服务端刷新**（不是本地编造）：屏幕读数回到「可撤销」（= 服务端确有新码），
    // 纸面那颗新码由 TaskCardPrint 的组件判据覆盖（issue #7902 起本页不再挂纸面）。
    await waitFor(() => expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument())
    expect(screen.getByTestId('production-regenerate-success')).toBeVisible()
  })

  it('#4287 重新生成失败：可见错误提示、不误报成功、入口保留（可重试）', async () => {
    mockGetOrderOperations.mockResolvedValue(ok(OPERATIONS_REVOKED))
    mockRegenerateQrToken.mockRejectedValueOnce(new Error('403 Forbidden'))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-regenerate-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-regenerate-button'))

    await waitFor(() => expect(screen.getByTestId('production-regenerate-error')).toBeInTheDocument())
    expect(screen.getByTestId('production-regenerate-error')).toHaveTextContent('重新生成二维码失败')
    // 失败不得留下「已重新生成」的假反馈
    expect(screen.queryByTestId('production-regenerate-success')).not.toBeInTheDocument()
    expect(screen.getByTestId('production-regenerate-button')).toBeInTheDocument()
  })

  it('#4287 权限显隐：无 processing:manage（客服）时不渲染「重新生成二维码」', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: 'u-2', name: '客服小王', roles: ['customer_service'], permissions: ['order:list'] },
    })
    mockGetOrderOperations.mockResolvedValue(ok(OPERATIONS_REVOKED))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    // 缺口态（qr_token 为空）也不渲染 —— 与 revoke 同码（方法级 processing:manage），避免可见却 403
    expect(screen.queryByTestId('production-regenerate-button')).not.toBeInTheDocument()
    // 读面不受影响（工序表照常渲染；打印入口已整体退场 issue #7902）
    expect(screen.getByTestId('operation-row-op-1')).toBeInTheDocument()
  })

  // ── 一部位一码的夹具（issue #4946）；纸面张数按开数另测（issue #7816）──
  // 用户裁定（2026-09-21）：「一个加工单里有 3 个商品，就要出 3 张，每张二维码对应自己的工序」。
  const OPERATIONS_THREE_PARTS = {
    ...OPERATIONS,
    positions: [
      { ...OPERATIONS.positions[0] },
      {
        position_name: '纱帘',
        order_item_id: 'item-2',
        position_kind: '纱帘',
        set_no: 'JG-20260917-0001-001',
        product_name: '纱帘B',
        part_token: 'part-token-2',
        part_short_code: 'QW8Z2N4B',
        scan_url: 'https://app.migaozn.com/s/QW8Z2N4B',
        operations: [
          { id: 'op-3', seq: 1, operation: '韩褶-纱', logical_name: '韩褶', position: '纱帘', group: '车位', unit: '折', qty: 24, status: 'pending', done_qty: 0 },
        ],
      },
      // 第 3 个部位还没有码（未生成 / 已撤销）⇒ 逐张如实说明，不画假码
      {
        position_name: '帘头',
        order_item_id: 'item-3',
        position_kind: '帘头',
        set_no: 'JG-20260917-0001-002',
        product_name: '帘头C',
        part_token: null,
        part_short_code: null,
        scan_url: null,
        operations: [],
      },
    ],
  }

  it('🔴 #7882 测试用出码入口已退场：有 processing:manage 也不再渲染按钮与弹层（正式发码路径不变）', async () => {
    render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())

    // 改前红证：入口在 #4726 时期对 manage 角色**恒渲染** ⇒ 本条改前必红（getByTestId 能取到）
    expect(screen.queryByTestId('production-test-qr-button')).toBeNull()
    // 弹层也不得从别处可达（只删按钮、留弹层 = 死代码）
    expect(screen.queryByRole('dialog', { name: '生成二维码（测试用）' })).toBeNull()
    // 正式入口不受影响：撤销入口按同码显隐（本夹具 qr_token 非空 ⇒ 可撤销）；
    // 打印入口已整体退场（issue #7902）
    expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument()
    expect(screen.getByTestId('production-revoke-button')).toBeInTheDocument()
  })

  // ── 特殊选项（issue #7851）────────────────────────────────────────────────
  // 缺陷：页头只有 订单号 / 状态 / 交付日期 / 加工费组合 —— 而服务端按
  // `processingInfo.specialOptions` **插工序 + 计件**（`拼1次-布` / `接高-布`）⇒
  // 车间在「工序进度」里看到这几道活，却**看不出它们从哪来**。
  // 🔴 断言一律 `within` 新块：洗水唛纸面层（`TaskCardPrint`，portal + 屏幕隐藏）**本来就印**
  //    「特殊选项：拼1次、接高」⇒ 全页 `getByText('拼1次')` 是**改前就绿的空断言**。
  it('🔴 特殊选项（issue #7851）：按**商品行**展示该行特殊选项（`拼1次、接高`），落在页头同一块', async () => {
    mockDetail.mockResolvedValue(
      ok({
        ...PROCESSING_ORDER,
        items: [
          {
            itemId: 'item-1',
            productName: '布艺遮光帘A',
            colorName: '米白',
            specialOptions: ['拼1次', '接高'],
          },
          // 存量单：该行**未携带** `specialOptions` 键（≠ 空数组、≠ 错值）
          { itemId: 'item-2', productName: '纱帘-白', colorName: '雪白' },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    // 与「加工费组合」**同一个页头块**（不是另起一块视觉）
    const header = await screen.findByTestId('production-header')
    const block = within(header).getByTestId('production-special-options')
    // 判据 ①（正）：这一行的两项特殊选项读得到，`、` 连接 = 与纸面/订单同源口径
    expect(within(block).getByText('拼1次、接高')).toBeInTheDocument()
    // 逐行可归属：说的是哪一行（`商品名（颜色）` = 既有身份形态）
    expect(within(block).getByText('布艺遮光帘A（米白）')).toBeInTheDocument()

    // 判据 ②（负控）：缺键那一行**不出现**那一块 —— 既不写 `—`，也不留空块
    expect(within(block).queryByText('纱帘-白（雪白）')).not.toBeInTheDocument()
    expect(within(block).getAllByTestId('production-special-options-row')).toHaveLength(1)
    expect(within(block).queryByText('—')).not.toBeInTheDocument()
  })

  it('特殊选项缺值不渲染（issue #7851）：整单都没携带（缺键 / 空数组）⇒ 整块不出现，不留占位', async () => {
    mockDetail.mockResolvedValue(
      ok({
        ...PROCESSING_ORDER,
        items: [
          { itemId: 'item-1', productName: '布艺遮光帘A', colorName: '米白' },
          { itemId: 'item-2', productName: '纱帘-白', colorName: '雪白', specialOptions: [] },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    const header = await screen.findByTestId('production-header')
    expect(within(header).queryByTestId('production-special-options')).not.toBeInTheDocument()
    // 连标签都不出现（不是「特殊选项 —」）
    expect(within(header).queryByText('特殊选项')).not.toBeInTheDocument()
  })
})

// ── 路线来源提示（issue #4307 交付物 2 / #4308 P1「静默回落」的用户侧可观测面）──
// 四态：derived 不提示；partial 提示「另一半取默认值」；missing_route 提示「识别的是 X，
// 但库里没有这条路线」；default 高亮提示「本单没有填部位/做法，请核对工序与计件单价」。
// 红证（实现前）：三态全部静默 ⇒ 罗马帘订单拿到布帘 11 道工序而用户面零提示。
describe('加工单生产明细页 — 路线来源提示（PP-014）', () => {
  const withRoute = (routeSource: string, routeKey: string, routeRequestedKey?: string) => ({
    ...PROCESSING_ORDER,
    routeSource,
    routeKey,
    ...(routeRequestedKey ? { routeRequestedKey } : {}),
  })

  beforeEach(() => {
    mockUseAuthStore.mockReset().mockReturnValue({
      user: { id: 'u-1', name: '运营', roles: ['operator'], permissions: ['processing:manage'] },
    })
    mockGetOrderOperations.mockReset().mockResolvedValue(ok(OPERATIONS))
    mockGetPiecework.mockReset().mockResolvedValue(ok(PIECEWORK))
    mockRecordPrint.mockReset().mockResolvedValue(ok({ print_count: 1 }))
  })

  it('default（两维全不命中）：高亮提示 + 报出实际使用的路线键', async () => {
    mockDetail.mockReset().mockResolvedValue(ok(withRoute('default', '布帘×韩褶')))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-route-default')).toBeInTheDocument())
    expect(screen.getByTestId('production-route-default')).toHaveTextContent('没有填部位/做法')
    expect(screen.getByTestId('production-route-default')).toHaveTextContent('请核对工序与计件单价')
    expect(screen.getByTestId('production-route-default-detail')).toHaveTextContent('布帘×韩褶')
    expect(screen.queryByTestId('production-route-partial')).not.toBeInTheDocument()
  })

  it('partial（只命中一维）：提示另一半取默认值，且不显示成 default', async () => {
    mockDetail.mockReset().mockResolvedValue(ok(withRoute('partial', '纱帘×韩褶')))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-route-partial')).toBeInTheDocument())
    expect(screen.getByTestId('production-route-partial')).toHaveTextContent('只填了一半')
    expect(screen.queryByTestId('production-route-default')).not.toBeInTheDocument()
  })

  it('missing_route（两维都命中但库里没这条路线）：报出识别到的键 route_requested_key', async () => {
    mockDetail.mockReset().mockResolvedValue(ok(withRoute('missing_route', '布帘×韩褶', '罗马帘×韩褶')))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-route-missing_route')).toBeInTheDocument())
    expect(screen.getByTestId('production-route-missing_route')).toHaveTextContent('工序库里没有这条路线')
    expect(screen.getByTestId('production-route-missing_route-detail')).toHaveTextContent('本单识别的是 罗马帘×韩褶')
    expect(screen.getByTestId('production-route-missing_route-detail')).toHaveTextContent('本单实际使用：布帘×韩褶')
  })

  it('derived（正常派生）/ 字段缺失：不提示，且不得把「未知」显示成「已派生」', async () => {
    mockDetail.mockReset().mockResolvedValue(ok(withRoute('derived', '布帘×韩褶')))
    const { unmount } = render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-route-default')).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-route-partial')).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-route-missing_route')).not.toBeInTheDocument()
    unmount()

    // 存量实例（字段缺失）⇒ 静默 = 未知，不提示任何来源
    mockDetail.mockReset().mockResolvedValue(ok(PROCESSING_ORDER))
    render(<ProductionDetailPage />)
    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-route-default')).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-route-partial')).not.toBeInTheDocument()
    expect(screen.queryByTestId('production-route-missing_route')).not.toBeInTheDocument()
  })

  // ── 未定价实例的显式补价入口（issue #4709 C）──
  // 红证（改前）：页面上**没有任何入口**能补价 —— 商家在部位价目矩阵里补了价，而**已实例化**的
  // 旧单快照仍是 `null`（未定价）⇒ 工人那批活的钱算不出来；重新实例化不是可用路径
  // （`null` 与 `0` 同签名 ⇒ 不触发；`null → 非 0` 触发但会软删重插 + 报工进度清零）。
  const OPERATIONS_UNPRICED = {
    ...OPERATIONS,
    positions: [
      {
        position_name: '遮光布料X',
        operations: [
          {
            id: 'op-u1',
            seq: 1,
            operation: '打包',
            position: '布料',
            group: '后道',
            unit: '米',
            qty: 10,
            unit_price: null,
            price_state: 'unpriced',
            status: 'pending',
            done_qty: 0,
          },
          {
            id: 'op-p1',
            seq: 2,
            operation: '精裁-布',
            group: '裁剪',
            unit: '套',
            qty: 2,
            unit_price: 8.5,
            price_state: 'priced',
            status: 'done',
            done_qty: 2,
          },
        ],
      },
    ],
  }

  it('有未定价工序实例 ⇒ 出现「按当前价重算」入口，点击调端点并给出可见反馈', async () => {
    mockGetOrderOperations.mockReset().mockResolvedValue(ok(OPERATIONS_UNPRICED))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-reprice-button')).toBeInTheDocument())
    // 只数**未定价**那道（价 0 / 有价都不算未定价）
    expect(screen.getByTestId('production-reprice-button')).toHaveTextContent('1 道')

    await userEvent.click(screen.getByTestId('production-reprice-button'))

    await waitFor(() => expect(mockRepriceUnpricedInstances).toHaveBeenCalledWith('order-uuid-1'))
    await waitFor(() =>
      expect(screen.getByTestId('production-reprice-notice')).toHaveTextContent('已按当前价补齐 1 道'),
    )
  })

  it('矩阵格仍为空（still_unpriced > 0）⇒ 反馈说清「还有几道没定价」，不只报成功', async () => {
    mockGetOrderOperations.mockReset().mockResolvedValue(ok(OPERATIONS_UNPRICED))
    mockRepriceUnpricedInstances.mockResolvedValue(
      ok({ filled: 0, already_priced: 1, still_unpriced: 1, batch_id: null }),
    )
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-reprice-button')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('production-reprice-button'))

    await waitFor(() =>
      expect(screen.getByTestId('production-reprice-notice')).toHaveTextContent('仍有 1 道未定价'),
    )
  })

  it('边界：无未定价实例 ⇒ 入口不出现（不制造噪音）', async () => {
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-reprice-button')).not.toBeInTheDocument()
  })

  it('边界：无 processing:manage ⇒ 入口不出现（写面端点方法级权限，避免按钮可见却 403）', async () => {
    mockUseAuthStore.mockReturnValue({
      user: { id: 'u-2', name: '客服小王', roles: ['customer_service'], permissions: ['order:list'] },
    })
    mockGetOrderOperations.mockReset().mockResolvedValue(ok(OPERATIONS_UNPRICED))
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('production-reprice-button')).not.toBeInTheDocument()
  })

  // issue #10385：工人换批后，报工流水的分配批/实际批要让商家在加工单上看得见
  it('裁剪批次已变更（issue #10385）：分配批 ≠ 实际批 ⇒ 页头提示两个批次号', async () => {
    mockGetOrderOperations.mockReset().mockResolvedValue(
      ok({
        ...OPERATIONS,
        work_logs: [
          {
            operation_name: '裁剪',
            logical_name: '裁剪',
            position: '布帘',
            worker_name: '验收裁剪',
            qualified_qty: 1,
            work_type: 'normal',
            assigned_batch_no: 'PC-20261220-0001',
            actual_batch_no: 'PC-20261222-0001',
            created_at: '2026-12-22T00:08:25+08:00',
          },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    const notice = await screen.findByTestId('batch-change-notice')
    expect(notice).toHaveTextContent('PC-20261220-0001')
    expect(notice).toHaveTextContent('PC-20261222-0001')
  })

  it('无批次变更（分配批 = 实际批）⇒ 不渲染批次变更提示', async () => {
    mockGetOrderOperations.mockReset().mockResolvedValue(
      ok({
        ...OPERATIONS,
        work_logs: [
          {
            operation_name: '裁剪',
            logical_name: '裁剪',
            position: '布帘',
            worker_name: '验收裁剪',
            qualified_qty: 1,
            work_type: 'normal',
            assigned_batch_no: 'PC-20261220-0001',
            actual_batch_no: 'PC-20261220-0001',
            created_at: '2026-12-22T00:08:25+08:00',
          },
        ],
      }),
    )
    render(<ProductionDetailPage />)

    await waitFor(() => expect(screen.getByTestId('production-header')).toBeInTheDocument())
    expect(screen.queryByTestId('batch-change-notice')).not.toBeInTheDocument()
  })
})
