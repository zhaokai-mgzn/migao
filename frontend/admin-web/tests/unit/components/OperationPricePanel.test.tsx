// case_ids: UI-054, UI-177
/**
 * `OperationPricePanel` 的**两种挂载形态**判据（issue #6585 P1）。
 *
 * ① **自包含**：单独 `render(<OperationPricePanel />)` 即发起它自己的读面 —— 面板不依赖父组件传数据
 *    （这是「域可独立挂载」的机制本身）。
 * ② **embedded 形态**：本层区块标题不渲染，但关键功能面（**用 testid 判**，不靠文案）仍在。
 *
 * ⚠️ mock 一律**显式具名导出**（不用 Proxy 兜底）：vitest 的 ESM mock 兜不住 Proxy，
 * 兜不住会让组件在「一切报错」的状态下渲染，那种断言是弱断言。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const ok = (data: unknown) => Promise.resolve({ data: { success: true, data } })

vi.mock('@/lib/api', () => {
  const f = () => vi.fn(() => ok([]))
  return {
    productionApi: {
      getRoutings: vi.fn(() =>
        ok({ total: 1, routings: [{ id: 7, name: '窗帘工序路线（默认）', is_default: true, mainline: ['精裁'] }] }),
      ),
      getOperationsCatalog: vi.fn(() =>
        ok({
          total: 1,
          groups: [
            {
              group: '裁剪',
              operations: [{ id: 'op-1', name: '精裁', group: '裁剪', unit: '米', qty_rule_missing: false }],
            },
          ],
        }),
      ),
      getOperationPositions: vi.fn(() =>
        ok([
          { id: 'cell-1', operation: '精裁', position: '通用', unit_price: 2.5, variant_operation_id: 'op-1' },
        ]),
      ),
      getRouteRules: f(),
      getRouteRuleOptions: vi.fn(() => ok({ crafts: [], processing_items: [], positions: [] })),
      updateOperationPosition: f(),
      updateOperation: f(),
      deleteOperation: f(),
      createOperation: f(),
      createOptionRule: f(),
      deleteRouteRule: f(),
      updateRuleCustomerUnitPrice: f(),
    },
    cuttingHeightApi: { get: f(), update: f(), preview: f() },
  }
})
vi.mock('@/lib/api-operation-positions', () => ({
  deleteOperationPosition: vi.fn(() => ok({ id: 'x', deleted: true })),
  createOperationPosition: vi.fn(() => ok({ id: 'cell-new', operation: '配料', position: '通用', unit_price: null })),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { OperationPricePanel } from '@/components/production-config/OperationPricePanel'
import { productionApi } from '@/lib/api'
import { createOperationPosition, deleteOperationPosition } from '@/lib/api-operation-positions'

describe('OperationPricePanel（工序单价域，issue #6585）', () => {
  // #10251：新增的「适用条件」列让这些用例会改写 getRouteRules 的返回值 —— 用例之间必须还原
  // （本文件其余 mock 一度依赖「每个用例自己重设」的惯例；条件列是跨用例可见的共享状态，不能沿用它）。
  afterEach(() => {
    vi.mocked(productionApi.getRouteRules).mockResolvedValue(ok([]) as never)
  })

  it('① 自包含：单独挂载即发起自己的读面，并渲染价目矩阵', async () => {
    render(<OperationPricePanel />)
    // 它自己发起的读面（**不靠父组件传数据**）
    await waitFor(() => expect(productionApi.getOperationsCatalog).toHaveBeenCalled())
    expect(productionApi.getOperationPositions).toHaveBeenCalled()
    expect(productionApi.getRouteRules).toHaveBeenCalled()
    // 关键功能面在（用 testid 判）
    expect(await screen.findByTestId('operation-price-matrix')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('matrix-row-精裁')).toBeInTheDocument())
    expect(screen.getByTestId('operation-price-matrix-total')).toHaveTextContent('1')
    expect(screen.getByTestId('operations-search')).toBeInTheDocument()
    expect(screen.getByTestId('routings-new-operation')).toBeInTheDocument()
  })

  it('② embedded：区块标题不渲染，但矩阵 / 搜索 / 新增入口仍在', async () => {
    render(<OperationPricePanel embedded />)
    await waitFor(() => expect(screen.getByTestId('operation-price-matrix')).toBeInTheDocument())
    // 本层面板标题不渲染（域标题由指挥台给）
    expect(screen.queryByText('工序库 · 计件单价')).toBeNull()
    // 关键功能面仍在
    expect(screen.getByTestId('operations-search')).toBeInTheDocument()
    expect(screen.getByTestId('routings-new-operation')).toBeInTheDocument()
    expect(screen.getByTestId('matrix-row-精裁')).toBeInTheDocument()
  })

  it('③ 新增工序与同屏「新建」动作同级：primary（描边 secondary ⇒ 红，issue #7217）', async () => {
    render(<OperationPricePanel />)
    const btn = await screen.findByTestId('routings-new-operation')
    expect(btn.className).toContain('bg-primary-600')
    expect(btn.className).not.toContain('bg-white')
  })

  it('③-2 新增工序：单位提供「米 / 幅 / 卷」，默认选中米（issue #10347 / #10402）', async () => {
    render(<OperationPricePanel />)
    await userEvent.click(await screen.findByTestId('routings-new-operation'))
    const unit = (await screen.findByTestId('routings-create-op-unit')) as HTMLSelectElement
    expect(Array.from(unit.options).map((o) => o.value)).toEqual(['米', '幅', '卷'])
    expect(unit.value).toBe('米')
  })

  it('④ 停用工序：表格显式标「已停用」，抽屉不再说「查不到」且可启用/删除（issue #9825）', async () => {
    // 读面带回停用行（`include_disabled=true` 的目录）—— 没有这行数据，界面就无法分辨停用
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 1,
        groups: [
          {
            group: '裁剪',
            operations: [
              { id: 'op-1', name: '精裁', group: '裁剪', unit: '米', status: 'disabled', qty_rule_missing: false },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([
        {
          id: 'cell-1',
          operation: '精裁',
          position: '通用',
          unit_price: 2.5,
          variant_operation_id: 'op-1',
          group: '裁剪',
          unit: '米',
        },
      ]) as never,
    )

    render(<OperationPricePanel />)

    // ① 表格行上必须显式标出「已停用」（改前：与活跃工序长得一模一样）
    const row = await screen.findByTestId('matrix-row-精裁')
    expect(within(row).getByTestId('matrix-disabled-精裁')).toHaveTextContent('已停用')

    await userEvent.click(screen.getByTestId('matrix-manage-精裁'))

    // ② 抽屉认出这道工序已停用：状态可见、动作是「启用」而不是再次「停用」
    expect(await screen.findByTestId('operations-manage-status')).toHaveTextContent('已停用')
    expect(screen.getByTestId('operations-manage-enable')).toBeInTheDocument()
    expect(screen.queryByTestId('operations-manage-disable')).toBeNull()

    // ③ 不再出现「在工序库里查不到对应的工序行，无法删除」这个错误提示；删除入口可用
    expect(screen.queryByTestId('operations-manage-op-reasons')).toBeNull()
    const del = screen.getByTestId('operations-manage-delete')
    expect(del).not.toBeDisabled()
    await userEvent.click(del)
    expect(await screen.findByTestId('operations-manage-delete-modal')).toBeInTheDocument()
    // 删除确认里也不得出现「查不到」等红字拦阻（停用行的目标行已能正确解析）
    expect(screen.queryByTestId('operations-manage-delete-reasons')).toBeNull()

    // ④ 启用走既有写面 `PUT /operations/{id}` 的 status=active
    await userEvent.click(screen.getByTestId('operations-manage-delete-cancel'))
    await userEvent.click(screen.getByTestId('operations-manage-enable'))
    await waitFor(() => expect(productionApi.updateOperation).toHaveBeenCalledWith('op-1', { status: 'active' }))
  })

  it('⑥ 停用且没有价目行的工序仍在表里（不会停用后就从页面消失，issue #9825）', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 1,
        groups: [
          {
            group: '车位',
            operations: [
              { id: 'op-2', name: '验收停用9825', group: '车位', unit: '件', status: 'disabled' },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(ok([]) as never)

    render(<OperationPricePanel />)

    const row = await screen.findByTestId('matrix-row-验收停用9825')
    expect(within(row).getByTestId('matrix-disabled-验收停用9825')).toHaveTextContent('已停用')
    expect(within(row).getByTestId('operation-price-验收停用9825')).toHaveTextContent('不可用')

    await userEvent.click(screen.getByTestId('matrix-manage-验收停用9825'))
    expect(await screen.findByTestId('operations-manage-status')).toHaveTextContent('已停用')
    expect(screen.getByTestId('operations-manage-delete')).not.toBeDisabled()
  })

  it('⑤ 目录读面必须显式请求停用行（include_disabled=true，issue #9825）', async () => {
    render(<OperationPricePanel />)
    await waitFor(() => expect(productionApi.getOperationsCatalog).toHaveBeenCalledWith(true))
  })

  /**
   * issue #9837（用户 2026-12-14：「极其难用…逻辑混乱」，要求「保留有用的，移除无用的」）：
   * 一屏只讲一件事 —— **一道工序一个价**。下面是这次重构的四条形态判据。
   */
  it('⑦ 可扫读：工序 / 单价 / 单位 / 适用条件 / 操作（不再把「分组 · 单位 · 操作」挤成一列）', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 1,
        groups: [
          { group: '车位', operations: [{ id: 'op-1', name: '三边', group: '车位', unit: '米', qty_rule_missing: false }] },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([
        {
          id: 'cell-1',
          operation: '三边',
          position: '通用',
          unit_price: 0.4,
          variant_operation_id: 'op-1',
          group: '车位',
          unit: '米',
        },
      ]) as never,
    )

    render(<OperationPricePanel />)

    const row = await screen.findByTestId('matrix-row-三边')
    const heads = [...screen.getByTestId('operation-workshop-table').querySelectorAll('th')].map((th) => th.textContent)
    expect(heads).toEqual(['工序', '单价', '单位', '适用条件', '操作'])
    // 单位是单价的量纲，必须**行内可见**（改前要进抽屉才看得到）
    expect(within(row).getByTestId('matrix-meta-三边')).toHaveTextContent('米')
  })

  it('⑦-2 #10251 适用条件直接在工序列表里展示（与抽屉同一人话）；无附加条件显式说「无附加条件」', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 3,
        groups: [
          {
            group: '车位',
            operations: [
              { id: 'op-1', name: '接高', group: '车位', unit: '幅' },
              { id: 'op-2', name: '三边', group: '车位', unit: '米' },
              { id: 'op-3', name: '打孔', group: '车位', unit: '孔' },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([
        { id: 'c1', operation: '接高', position: '通用', unit_price: 1, variant_operation_id: 'op-1' },
        { id: 'c2', operation: '三边', position: '通用', unit_price: 0.4, variant_operation_id: 'op-2' },
        { id: 'c3', operation: '打孔', position: '通用', unit_price: 0.3, variant_operation_id: 'op-3' },
      ]) as never,
    )
    vi.mocked(productionApi.getRouteRules).mockResolvedValue(
      ok([
        {
          id: 1,
          trigger_kind: 'processing_item',
          trigger_value: '接高',
          action: 'insert',
          operation: '接高',
          position: null,
        },
        {
          id: 2,
          trigger_kind: 'option',
          trigger_value: '加花边',
          action: 'remove',
          operation: '三边',
          position: '布帘',
        },
      ]) as never,
    )

    render(<OperationPricePanel />)

    const joinRow = await screen.findByTestId('matrix-row-接高')
    expect(within(joinRow).getByTestId('matrix-conditions-接高')).toHaveTextContent('加工项 = 接高 时做')
    expect(within(joinRow).getByTestId('matrix-condition-接高-1')).toHaveTextContent('加工项 = 接高 时做')
    // 部位限定 + 不做 ⇒ 同一份 conditionText 人话（与抽屉一致）
    expect(within(screen.getByTestId('matrix-row-三边')).getByTestId('matrix-conditions-三边'))
      .toHaveTextContent('部位 = 布帘、特殊选项 = 加花边 时不做')
    // 没条件也要有个明确说法（不能空着让人以为是没加载）
    expect(within(screen.getByTestId('matrix-row-打孔')).getByTestId('matrix-conditions-打孔'))
      .toHaveTextContent('无附加条件')

    // 与抽屉是同一份人话（不是列表另写一套文案）
    await userEvent.click(screen.getByTestId('matrix-manage-接高'))
    await screen.findByTestId('operation-conditions')
    expect(screen.getByTestId('operation-condition-text-1')).toHaveTextContent('加工项 = 接高 时做')
  })

  it('⑦-3 #10251 适用条件读不到 ⇒ 列表不谎称「无附加条件」，显式报读取失败', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({ total: 1, groups: [{ group: '车位', operations: [{ id: 'op-1', name: '三边', group: '车位', unit: '米' }] }] }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([{ id: 'c1', operation: '三边', position: '通用', unit_price: 0.4, variant_operation_id: 'op-1' }]) as never,
    )
    vi.mocked(productionApi.getRouteRules).mockRejectedValue(new Error('boom'))

    render(<OperationPricePanel />)

    const row = await screen.findByTestId('matrix-row-三边')
    await waitFor(() =>
      expect(within(row).getByTestId('matrix-conditions-三边')).toHaveTextContent('适用条件读取失败'),
    )
    expect(within(row).getByTestId('matrix-conditions-三边')).not.toHaveTextContent('无附加条件')
  })

  it('⑧ 「未定价」从死数字变成可点筛选：点它只留没定价的那几道（issue #9837）', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 2,
        groups: [
          {
            group: '车位',
            operations: [
              { id: 'op-1', name: '三边', group: '车位', unit: '米', qty_rule_missing: false },
              { id: 'op-2', name: '打孔', group: '车位', unit: '孔', qty_rule_missing: false },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([
        { id: 'cell-1', operation: '三边', position: '通用', unit_price: 0.4, variant_operation_id: 'op-1' },
        { id: 'cell-2', operation: '打孔', position: '通用', unit_price: null, variant_operation_id: 'op-2' },
      ]) as never,
    )

    render(<OperationPricePanel />)

    await screen.findByTestId('matrix-row-三边')
    expect(screen.getByTestId('matrix-unpriced-count')).toHaveTextContent('未定价 1')

    await userEvent.click(screen.getByTestId('matrix-unpriced-count'))
    expect(screen.getByTestId('matrix-row-打孔')).toBeInTheDocument()
    expect(screen.queryByTestId('matrix-row-三边')).toBeNull()

    await userEvent.click(screen.getByTestId('matrix-filter-all'))
    expect(screen.getByTestId('matrix-row-三边')).toBeInTheDocument()
  })

  it('⑨ 工序已删、只剩单价行：行上标「工序已删除」，抽屉说实话且给得出清理出口（issue #9830）', async () => {    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 1,
        groups: [{ group: '车位', operations: [{ id: 'op-1', name: '三边', group: '车位', unit: '米' }] }],
      }) as never,
    )
    // 价目行还在，但它挂的工序已经不在目录里（`variant_operation_id` 解析不到）
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([{ id: 'cell-old', operation: '已删工序', position: '通用', unit_price: 0.5, variant_operation_id: null }]) as never,
    )

    render(<OperationPricePanel />)

    const row = await screen.findByTestId('matrix-row-已删工序')
    expect(within(row).getByTestId('matrix-residual-已删工序')).toHaveTextContent('工序已删除')

    await userEvent.click(screen.getByTestId('matrix-manage-已删工序'))

    // ① 不说假话（改前原文：「在工序库里有这一行」—— 而它已被删除）
    const residual = await screen.findByTestId('operations-manage-residual')
    expect(residual).toHaveTextContent('已不在工序库里')
    expect(screen.queryByText(/在工序库里有这一行/)).toBeNull()

    // ② 有出口：清理这条残留单价行（后端自带护栏，仍在库里的工序一律 422）
    await userEvent.click(screen.getByTestId('operations-manage-clean-orphan'))
    await waitFor(() => expect(deleteOperationPosition).toHaveBeenCalledWith('cell-old'))
  })

  it('⑨-2 残留状态下底部「删除」不再禁用：直接清理残留单价行，不打开删除工序弹窗（issue #10161）', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 1,
        groups: [{ group: '车位', operations: [{ id: 'op-1', name: '三边', group: '车位', unit: '米' }] }],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([{ id: 'cell-old', operation: '已删工序', position: '通用', unit_price: 0.5, variant_operation_id: null }]) as never,
    )
    vi.mocked(deleteOperationPosition).mockClear()
    vi.mocked(productionApi.deleteOperation).mockClear()

    render(<OperationPricePanel />)
    await screen.findByTestId('matrix-row-已删工序')
    await userEvent.click(screen.getByTestId('matrix-manage-已删工序'))
    await screen.findByTestId('operations-manage-residual')

    const del = screen.getByTestId('operations-manage-delete')
    expect(del).not.toBeDisabled()
    await userEvent.click(del)

    await waitFor(() => expect(deleteOperationPosition).toHaveBeenCalledWith('cell-old'))
    expect(productionApi.deleteOperation).not.toHaveBeenCalled()
    expect(screen.queryByTestId('operations-manage-delete-modal')).toBeNull()
  })

  /**
   * **类级判据**（issue #9837）：「内部模型词当界面语言」这一类缺陷的元守卫。
   *
   * 今天的三张线上单（#9825 停用看不出 / #9826 删了还留着 / #9830 残留行没出口）各自只落在一种行状态上，
   * 所以这里**四种状态同时上屏**（已定价 / 未定价 / 已停用 / 工序已删）—— 只测一态等于没测。
   * 禁词表 = 这一屏改前真实泄漏过的词（价目行 / 变体 / 关联 / 矩阵）：文案再回退成内部语言 ⇒ 本用例红。
   */
  it('⑩ 类级：上屏文案不出现内部模型词（价目行 / 变体 / 关联 / 矩阵），四种行状态同时覆盖', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 3,
        groups: [
          {
            group: '车位',
            operations: [
              { id: 'op-1', name: '三边', group: '车位', unit: '米' },
              { id: 'op-2', name: '打孔', group: '车位', unit: '孔' },
              { id: 'op-3', name: '停用工序', group: '车位', unit: '件', status: 'disabled' },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([
        { id: 'c1', operation: '三边', position: '通用', unit_price: 0.4, variant_operation_id: 'op-1', group: '车位', unit: '米' },
        { id: 'c2', operation: '打孔', position: '通用', unit_price: null, variant_operation_id: 'op-2', group: '车位', unit: '孔' },
        { id: 'c3', operation: '停用工序', position: '通用', unit_price: 0.2, variant_operation_id: 'op-3', group: '车位', unit: '件' },
        { id: 'c4', operation: '已删工序', position: '通用', unit_price: 0.5, variant_operation_id: null, group: '车位', unit: '件' },
      ]) as never,
    )

    render(<OperationPricePanel />)
    await screen.findByTestId('matrix-row-已删工序')

    // 抽屉里也扫（改前那些词主要在抽屉：价目行 / 变体 / 关联）—— 两态各开一次
    await userEvent.click(screen.getByTestId('matrix-manage-三边'))
    await screen.findByTestId('operations-manage-drawer')
    await userEvent.click(screen.getByTestId('operations-manage-close'))
    await userEvent.click(screen.getByTestId('matrix-manage-已删工序'))
    await screen.findByTestId('operations-manage-residual')

    const text = document.body.textContent ?? ''
    for (const word of ['价目行', '变体', '关联', '矩阵']) {
      expect(text).not.toContain(word)
    }
  })

  it('⑪ #9845 工序在库、没有任何单价格 ⇒ 抽屉给「补上单价行」，点它调创建接口（不删工序）；已有单价的工序不出现该入口', async () => {
    vi.mocked(productionApi.getOperationsCatalog).mockResolvedValue(
      ok({
        total: 2,
        groups: [
          {
            group: '车位',
            operations: [
              { id: 'op-1', name: '精裁', group: '车位', unit: '米' },
              { id: 'op-2', name: '配料', group: '车位', unit: '米' },
            ],
          },
        ],
      }) as never,
    )
    vi.mocked(productionApi.getOperationPositions).mockResolvedValue(
      ok([{ id: 'cell-1', operation: '精裁', position: '通用', unit_price: 2.5, variant_operation_id: 'op-1' }]) as never,
    )
    vi.mocked(createOperationPosition).mockClear()

    render(<OperationPricePanel />)
    const row = await screen.findByTestId('matrix-row-配料')
    expect(within(row).getByTestId('operation-price-配料')).toHaveTextContent('不可用')

    // 没有单价的工序：抽屉里出现「补上单价行」
    await userEvent.click(screen.getByTestId('matrix-manage-配料'))
    const addBtn = await screen.findByTestId('operations-manage-add-price-row')
    await userEvent.click(addBtn)
    await waitFor(() =>
      expect(createOperationPosition).toHaveBeenCalledWith({ logical_name: '配料' }),
    )

    // 负向：已有单价的工序 ⇒ 该入口不出现
    await userEvent.click(screen.getByTestId('operations-manage-close'))
    await userEvent.click(screen.getByTestId('matrix-manage-精裁'))
    await screen.findByTestId('operations-manage-drawer')
    expect(screen.queryByTestId('operations-manage-add-price-row')).toBeNull()
  })
})
