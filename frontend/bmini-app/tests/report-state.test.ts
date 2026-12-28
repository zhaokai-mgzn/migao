// case_ids: BM-014, BM-015, BM-025, BM-078, BM-081, BM-084
/**
 * 扫码报工的**状态机判据**（issue #7812 P2a；实现 = `src/utils/reportState.ts`）。
 *
 * 这一层是本页最危险的地方（报一笔 = 一笔计件工资），所以判据**全部**钉在纯函数上：
 * 不渲染、不联网、不需要 DOM。
 *
 * ## 四条硬约束（每条都有独立红证）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 旧码（`granularity:'order'` / `needs_selection` 非空）⇒ `mode='select'`、`selection` 清空，**绝不默认取第 1 套** | `applyScan` 里把 `selection` 预置成第一套 ⇒ 红 |
 * | ② | 工序未确定（`operation == null`）⇒ `canReport` false | 删掉 `!view.operation?.operation_id` 那一行 ⇒ 红 |
 * | ③ | 未登录（`worker == null`）⇒ `canReport` false | 删掉 `!state.worker` 那一行 ⇒ 红 |
 * | ④ | 回执只认服务端的 `next_operation` / `set_completed`，**前端不猜下一道** | 让 `receiptLine` 在没有 `next_operation` 时自己编一道 ⇒ 红 |
 *
 * 另外三条与线上事故直接相关：
 * - **提交在飞不清屏**：`applyScan` 之后 `submitting` 必须归零（否则上一屏的「提交中」把这一屏按钮禁死）；
 * - **半截选择不发给服务端**：`legacySelection` 只有「套 + 部位」都齐才返回；
 * - **码解析三形态**：短链 / `?t=` / 裸码（印在纸上的三种都有）。
 */
import {
  DEFAULT_WORK_TYPE,
  MISSING,
  WORK_TYPES,
  applyReceipt,
  applyOverviewRefresh,
  applyScan,
  autoReportable,
  batchBlocked,
  canReport,
  canReportRework,
  currentBatchNo,
  formatClock,
  hasReworkRecords,
  initialState,
  isBatchRequired,
  isLegacyScan,
  isQualityOperation,
  kindText,
  legacyPieces,
  legacySelection,
  legacySets,
  openReworkRecord,
  operationName,
  pickPiece,
  progressText,
  qtyText,
  receiptLine,
  reworkRecordRows,
  signedIn,
  titleText,
  tokensFromScanResult,
  type ReportState,
  type ReportView,
} from '../src/utils/reportState'

const WORKER = { worker_name: '张师傅', worker_no: 'W-001' }

/** 新码一屏（有工序、可报工）。 */
const MAIN_VIEW: ReportView = {
  granularity: 'set_position',
  set_no: 2,
  position: { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' },
  alternatives: [],
  needs_selection: [],
  set_progress: { done: 1, total: 3 },
}

/**
 * 旧码一屏（必须选套 + 部位）—— **逐字取服务端降级响应的形态**
 * （`ProductionScanService#degradedView`）：`needs_selection` 是 `["set","position"]` 标记串，
 * 候选清单在 `selections`。
 *
 * 🔴 2026-11-05（issue #7813 P2b 链内修）：改前夹具把候选写在 `needs_selection` 里（对象形态），
 * 而真实响应不是那样 ⇒ 单测全绿、线上旧码工人看不到任何套号按钮。夹具必须长得像真响应。
 */
const LEGACY_VIEW: ReportView = {
  granularity: 'order',
  set_no: null,
  operation: null,
  needs_selection: ['piece'],
  piece_selections: [
    { order_item_id: 'item-1', set_id: 'set-1', set_no: 1, position_name: '布帘', position_kind: '布帘' },
    { order_item_id: 'item-2', set_id: 'set-1', set_no: 1, position_name: '纱帘', position_kind: '纱帘' },
    { order_item_id: 'item-3', set_id: 'set-2', set_no: 2, position_name: '布帘', position_kind: '布帘' },
  ],
  selections: [
    {
      set_id: 'set-1',
      set_no: 1,
      positions: [
        { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
        { order_item_id: 'item-2', position_name: '纱帘', position_kind: '纱帘' },
      ],
    },
    {
      set_id: 'set-2',
      set_no: 2,
      positions: [{ order_item_id: 'item-3', position_name: '布帘', position_kind: '布帘' }],
    },
  ],
}

const loggedIn = (): ReportState => signedIn(initialState(WORKER), WORKER)

describe('① 旧码：进选一件态，绝不默认取第 1 件', () => {
  test('applyScan 把旧码判成 select 态，且 selection 清空', () => {
    const next = applyScan(loggedIn(), LEGACY_VIEW)
    expect(next.mode).toBe('select')
    expect(next.selection).toEqual({ setId: null, orderItemId: null })
    expect(next.notice).toContain('旧码')
  })

  test('isLegacyScan 两条判据都认（granularity 与 needs_selection）', () => {
    expect(isLegacyScan(LEGACY_VIEW)).toBe(true)
    expect(isLegacyScan({ granularity: 'order' })).toBe(true)
    expect(isLegacyScan({ needs_selection: ['piece'] })).toBe(true)
    expect(isLegacyScan({ needs_selection: ['set'] })).toBe(true)
    expect(isLegacyScan(MAIN_VIEW)).toBe(false)
    expect(isLegacyScan(null)).toBe(false)
  })

  test('旧码未选完 ⇒ 不可报工；选完一件 ⇒ legacySelection 才齐', () => {
    let state = applyScan(loggedIn(), LEGACY_VIEW)
    expect(canReport(state)).toBe(false)
    expect(legacySelection(state)).toBeNull()
    state = pickPiece(state, 'item-3')
    expect(state.selection).toEqual({ setId: 'set-2', orderItemId: 'item-3' })
    expect(legacySelection(state)).toEqual({ setId: 'set-2', orderItemId: 'item-3' })
  })

  test('V273 / #10643：只给 order_item_id 也合法（新后端件 = 商品行）', () => {
    const state = { ...applyScan(loggedIn(), LEGACY_VIEW), selection: { setId: null, orderItemId: 'item-3' } }
    expect(legacySelection(state)).toEqual({ orderItemId: 'item-3' })
  })

  test('红证对照：把 selection 预置成第一件就是本判据要拦的形态', () => {
    const bad = { ...applyScan(loggedIn(), LEGACY_VIEW), selection: { setId: 'set-1', orderItemId: 'item-1' } }
    expect(bad.selection.orderItemId).toBe('item-1')
    expect(applyScan(loggedIn(), LEGACY_VIEW).selection.orderItemId).toBeNull()
  })
})

describe('①′ 旧码候选清单（V273 / #10643：一件一行；老后端 selections 扁平化）', () => {
  test('新后端读 piece_selections；把标记当候选 ⇒ 一个都没有（就是改前线上的形态）', () => {
    expect(legacyPieces(LEGACY_VIEW).map((p) => p.order_item_id)).toEqual(['item-1', 'item-2', 'item-3'])
    expect(legacyPieces({ needs_selection: ['piece'] } as unknown as ReportView)).toEqual([])
  })

  test('老后端只有 selections ⇒ 扁平化并按 order_item_id 去重（套号只随行展示）', () => {
    const oldBackend: ReportView = {
      granularity: 'order',
      needs_selection: ['set', 'position'],
      selections: [
        { set_id: 'set-1', set_no: 1, positions: [{ order_item_id: 'item-1', position_name: '布帘' }] },
        { set_id: 'set-2', set_no: 2, positions: [{ order_item_id: 'item-1', position_name: '布帘' }] },
        { set_id: 'set-2', set_no: 2, positions: [{ order_item_id: 'item-2', position_name: '纱帘' }] },
      ],
    }
    const pieces = legacyPieces(oldBackend)
    expect(pieces.map((p) => p.order_item_id)).toEqual(['item-1', 'item-2'])
    expect(pieces[0].set_id).toBe('set-1')
    expect(legacySets(oldBackend).length).toBe(3)
  })

  test('选一件后 selection 带上展示用 set_id（旧后端兼容）', () => {
    const state = pickPiece(applyScan(loggedIn(), LEGACY_VIEW), 'item-3')
    expect(state.selection).toEqual({ setId: 'set-2', orderItemId: 'item-3' })
  })
})

describe('② 工序未确定 ⇒ 不得出报工按钮', () => {
  test('operation 为 null ⇒ canReport false', () => {
    const state = applyScan(loggedIn(), { ...MAIN_VIEW, operation: null })
    expect(canReport(state)).toBe(false)
  })

  test('有工序 ⇒ canReport true（对照，证明上一条不是恒 false）', () => {
    const state = applyScan(loggedIn(), MAIN_VIEW)
    expect(canReport(state)).toBe(true)
  })

  test('质检工序没有报工动作（判定即报工）', () => {
    expect(isQualityOperation({ operation_id: 'x', logical_name: '质检' })).toBe(true)
    const state = applyScan(loggedIn(), {
      ...MAIN_VIEW,
      operation: { operation_id: 'q-1', logical_name: '质检', qty: 1, unit: '套' },
    })
    expect(canReport(state)).toBe(false)
  })
})

describe('③ 未登录 ⇒ 不得出报工按钮', () => {
  test('worker 为 null ⇒ canReport false（哪怕一屏看起来完全可报）', () => {
    const state = { ...applyScan(initialState(WORKER), MAIN_VIEW), worker: null }
    expect(canReport(state)).toBe(false)
  })

  test('未登录时 applyScan 不给可报工状态（回落未登录 + 人话）', () => {
    const next = applyScan(initialState(null), MAIN_VIEW)
    expect(next.worker).toBeNull()
    expect(next.error).toContain('登录')
    expect(canReport(next)).toBe(false)
  })
})

describe('④ 回执只认服务端（前端不猜下一道）', () => {
  test('有 next_operation ⇒ 文案写那一道', () => {
    expect(receiptLine({ nextOperation: { operation_id: 'op-2', logical_name: '定型' } })).toContain('定型')
  })

  test('没有 next_operation 且本套未完成 ⇒ 只说「已报工」，**不编下一道**', () => {
    const line = receiptLine({ nextOperation: null, setCompleted: false })
    expect(line).toBe('已报工')
    expect(line).not.toContain('下一道')
  })

  test('set_completed ⇒ 本套已完成', () => {
    expect(receiptLine({ nextOperation: null, setCompleted: true })).toContain('本套')
  })

  test('applyReceipt 之后按钮消失（没有下一道就不可再报）', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const after = applyReceipt(before, { nextOperation: null, setCompleted: true })
    expect(after.receipt).toContain('本套')
    expect(canReport(after)).toBe(false)
    expect(after.submitting).toBe(false)
  })

  test('多道待选 ⇒ 回执提示选工序，候选上屏且不判本套完成', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const alternatives = [
      { operation_id: 'op-a', logical_name: '精裁', qty: 1 },
      { operation_id: 'op-b', logical_name: '三边', qty: 2 },
    ]
    const after = applyReceipt(before, {
      nextOperation: null,
      nextAlternatives: alternatives,
      setCompleted: false,
    })
    expect(after.receipt).toContain('选接下来要报的工序')
    expect(after.view?.alternatives).toHaveLength(2)
    expect(after.view?.completed).toBe(false)
    expect(after.view?.operation).toBeNull()
  })
})

describe('状态机细节（线上事故回归）', () => {
  test('换一屏 ⇒ submitting / batchNo 归零（上一笔的「提交中」不带到下一屏）', () => {
    const dirty: ReportState = { ...loggedIn(), submitting: true, batchNo: 'B-1' }
    const next = applyScan(dirty, MAIN_VIEW)
    expect(next.submitting).toBe(false)
    expect(next.batchNo).toBeNull()
  })

  test('默认三态 = 正常（请求体不带 work_type），闭词表与后端同名', () => {
    expect(DEFAULT_WORK_TYPE).toBe('normal')
    expect(WORK_TYPES).toEqual(['normal', 'rework', 'scrap'])
  })

  test('缺值一律 `—`（不印 0、不印 undefined）', () => {
    expect(qtyText(null)).toBe(MISSING)
    expect(qtyText(undefined)).toBe(MISSING)
    expect(qtyText(0)).toBe('0')
    expect(progressText({})).toBe(MISSING)
    expect(kindText({})).toBe(MISSING)
    expect(operationName(null)).toBe(MISSING)
  })

})

describe('报工成功的强提示（issue #10022）', () => {
  const SUBMITTED = { name: '车被', qty: 11, unit: '米', workType: 'normal' as const }
  // UTC 04:04 = 业务时区（缺省 Asia/Shanghai）12:04；显式时刻避免随 CI 时区漂移
  const NOW = new Date('2026-12-17T04:04:00Z')

  test('只组服务端回执 + 本笔提交内容：本笔是什么 / 记在谁名下；不自造下一步提示', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const after = applyReceipt(
      before,
      { nextOperation: { operation_id: 'op-9', logical_name: '定型', qty: 11 }, setCompleted: false },
      undefined,
      SUBMITTED,
      NOW,
    )
    expect(after.lastSuccess).toMatchObject({
      operationName: '车被',
      qtyText: '11',
      unit: '米',
      workTypeLabel: '正常',
      workerName: '张师傅',
      reportedAt: '12:04',
      setCompleted: false,
    })
    expect(after.lastSuccess).not.toHaveProperty('nextText')
    // 卡片里的回执行仍与服务端同源（没有被强提示另算一份）
    expect(after.receipt).toContain('定型')
  })

  test('回执文案与终端 H5 同口径：本单 / 本套优先于待报工序', () => {
    expect(
      receiptLine(
        {
          orderCompleted: true,
          nextOperation: { operation_id: 'op-9', logical_name: '定型' },
          setCompleted: false,
        },
        { auto: true },
      ),
    ).toBe('已自动报工 · 本单工序都报完了')
    expect(
      receiptLine(
        { setCompleted: true, nextOperation: { operation_id: 'op-9', logical_name: '定型' } },
        { auto: true },
      ),
    ).toBe('已自动报工 · 本套工序都报完了')
    expect(receiptLine({ nextOperation: null, setCompleted: false }, { auto: true })).toBe('已自动报工')
  })

  test('绑定工序报完后无下一道 ⇒ worker_operation_state=done（终端 H5 同口径）', () => {
    const bound: ReportView = {
      ...MAIN_VIEW,
      operation: { ...MAIN_VIEW.operation!, determined_by: 'worker' },
      worker_operations: ['车被'],
      worker_operation_state: null,
    }
    const before = applyScan(loggedIn(), bound)
    const after = applyReceipt(
      before,
      { nextOperation: null, nextAlternatives: [], setCompleted: false },
      undefined,
      { ...SUBMITTED, auto: true },
      NOW,
    )
    expect(after.view?.worker_operation_state).toBe('done')
    expect(after.receipt).toBe('已自动报工')
  })

  test('成功后按终端 H5 复位报工类型，并采用回执的下一屏批次判据', () => {
    const before = {
      ...applyScan(loggedIn(), MAIN_VIEW),
      workType: 'scrap' as const,
      batchNo: '用户填的旧批次',
    }
    const after = applyReceipt(
      before,
      {
        nextOperation: null,
        nextAlternatives: [],
        setCompleted: false,
        nextBatchRequired: true,
        nextBatchNo: 'PC-0001',
      },
      undefined,
      SUBMITTED,
      NOW,
    )
    expect(after.workType).toBe(DEFAULT_WORK_TYPE)
    expect(after.batchNo).toBeNull()
    expect(after.view?.batch_required).toBe(true)
    expect(after.view?.batch_no).toBe('PC-0001')
  })

  test('返工 / 报废带各自的标签（不把返工显示成正常）', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const rework = applyReceipt(
      before,
      { nextOperation: null, setCompleted: false },
      undefined,
      { ...SUBMITTED, workType: 'rework' },
      NOW,
    )
    expect(rework.lastSuccess?.workTypeLabel).toBe('返工')
  })

  test('换一屏 / 再扫 ⇒ 成功提示归零（不会把上一张的成功带到下一张）', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const success = applyReceipt(
      before,
      { nextOperation: null, setCompleted: false },
      undefined,
      SUBMITTED,
      NOW,
    )
    expect(success.lastSuccess).toBeTruthy()
    expect(applyScan(success, MAIN_VIEW).lastSuccess).toBeNull()
    expect(initialState(WORKER).lastSuccess).toBeNull()
  })

  test('旧调用点（不给 submitted）⇒ lastSuccess 保持 null（零回归）', () => {
    const before = applyScan(loggedIn(), MAIN_VIEW)
    const after = applyReceipt(before, { nextOperation: null, setCompleted: true })
    expect(after.lastSuccess).toBeNull()
  })

  test('时刻格式 `HH:mm`（本机时刻，只做「刚报的」可见性）', () => {
    expect(formatClock(new Date('2026-12-17T01:05:00Z'))).toBe('09:05')
    expect(formatClock(new Date('2026-12-17T15:59:00Z'))).toBe('23:59')
  })
})

describe('报工成功后的本套工序只读刷新（issue #10022）', () => {
  const SUBMITTED = { name: '车被', qty: 11, unit: '米', workType: 'normal' as const }
  const PRE_OVERVIEW = {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
        ],
      },
    ],
  }
  const POST_OVERVIEW = {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11 },
        ],
      },
    ],
  }

  test('只合并 set_overview / set_progress / completed；成功卡与回执保留', () => {
    const before = applyReceipt(
      applyScan(loggedIn(), { ...MAIN_VIEW, set_overview: PRE_OVERVIEW }),
      { nextOperation: { operation_id: 'op-9', logical_name: '定型' }, setCompleted: false },
      undefined,
      SUBMITTED,
      new Date(2026, 11, 17, 12, 4, 0),
    )
    const after = applyOverviewRefresh(before, {
      ...MAIN_VIEW,
      set_overview: POST_OVERVIEW,
      set_progress: { done: 2, total: 3 },
    })
    expect(after.lastSuccess).toBe(before.lastSuccess)
    expect(after.receipt).toBe(before.receipt)
    expect(after.view?.set_overview?.positions?.[0].operations?.[0].status).toBe('done')
    expect(after.view?.set_progress).toEqual({ done: 2, total: 3 })
  })

  test('读面没给 / 没有当前屏 ⇒ 原样返回（不把已报上的清掉）', () => {
    const before = applyReceipt(
      applyScan(loggedIn(), MAIN_VIEW),
      { nextOperation: null, setCompleted: false },
      undefined,
      SUBMITTED,
      new Date(2026, 11, 17, 12, 4, 0),
    )
    expect(applyOverviewRefresh(before, null)).toBe(before)
  })
})

describe('件级返工记录（issue #10139）', () => {
  test('没有 rework_records 键 ⇒ 不渲染区块（与「空列表」是两件事）', () => {
    expect(hasReworkRecords(MAIN_VIEW)).toBe(false)
    expect(hasReworkRecords({ ...MAIN_VIEW, rework_records: [] })).toBe(true)
  })

  test('未完结返工单（draft / in_progress）⇒ 不能再报返工；已完成 / 已取消 ⇒ 可以再报', () => {
    const open = { ...MAIN_VIEW, rework_records: [{ rework_no: 'FG-1', status: 'draft' }] }
    expect(openReworkRecord(open)?.rework_no).toBe('FG-1')
    expect(canReportRework(open)).toBe(false)
    const closed = { ...MAIN_VIEW, rework_records: [{ rework_no: 'FG-1', status: 'done' }] }
    expect(openReworkRecord(closed)).toBeNull()
    expect(canReportRework(closed)).toBe(true)
    // 未定位到件（旧码降级）⇒ 不能报返工
    expect(canReportRework(LEGACY_VIEW)).toBe(false)
  })

  test('记录行原样取服务端字段：工序 ×数量 / 时间 / 原因 / 单号·报工人·状态；缺值不编造', () => {
    const rows = reworkRecordRows([
      {
        rework_no: 'FG-2',
        logical_name: '车被',
        qty: 2,
        reason: '布面污渍',
        status: 'draft',
        worker_name: '李四',
        created_at: '2026-12-19T09:30:00+08:00',
      },
      { rework_no: null, operation_name: '定型', qty: null, status: 'done' },
    ])
    expect(rows[0]).toMatchObject({
      title: '车被 ×2',
      time: '2026-12-19 09:30',
      reason: '布面污渍',
      meta: '返工单 FG-2 · 李四 · 待处理',
    })
    expect(rows[1]).toMatchObject({
      title: '定型',
      time: '',
      reason: null,
      meta: '已完成',
    })
  })

  test('返工记录时间按业务时区换算：UTC …Z ⇒ Asia/Shanghai（issue #10439）', () => {
    const rows = reworkRecordRows([
      {
        rework_no: 'FG-9',
        logical_name: '车被',
        qty: 1,
        created_at: '2026-12-21T05:09:00Z',
      },
    ])
    expect(rows[0].time).toBe('2026-12-21 13:09')
  })
})

describe('码解析三形态（纸上三种都认）', () => {
  test('短链 / 带 t 参数 / 裸码', () => {
    expect(tokensFromScanResult('https://app.migaozn.com/s/ab12cd34')).toBe('ab12cd34')
    expect(tokensFromScanResult('https://app.migaozn.com/w/?t=tok-9')).toBe('tok-9')
    expect(tokensFromScanResult('ab12cd34')).toBe('ab12cd34')
    expect(tokensFromScanResult('JG-20260901-001')).toBe('JG-20260901-001')
    expect(tokensFromScanResult('')).toBe('')
    expect(tokensFromScanResult(undefined)).toBe('')
  })

  test('红证对照：解析不出 token 时不得回空串以外的东西（不编码）', () => {
    expect(tokensFromScanResult('   ')).toBe('')
  })
})

describe('扫码即自动报工判据（issue #10197，对齐终端 H5 #7845）', () => {
  const bound = (extra: Partial<ReportView> = {}): ReportView => ({
    ...MAIN_VIEW,
    operation: { ...MAIN_VIEW.operation!, determined_by: 'worker' },
    ...extra,
  })

  test('绑定工序（determined_by=worker）+ 可报工 ⇒ 自动报', () => {
    expect(autoReportable(applyScan(loggedIn(), bound()))).toBe(true)
  })

  test('专属件码（determined_by=piece）+ 可报工 ⇒ 自动报（标签本身唯一确定这一件，#10438）', () => {
    expect(
      autoReportable(
        applyScan(loggedIn(), bound({
          operation: { ...MAIN_VIEW.operation!, determined_by: 'piece' },
        })),
      ),
    ).toBe(true)
  })

  test('未绑定（determined_by≠worker）⇒ 不自动报（推断出的下一道未必是本次做的活）', () => {
    expect(autoReportable(applyScan(loggedIn(), MAIN_VIEW))).toBe(false)
    expect(
      autoReportable(
        applyScan(loggedIn(), bound({
          operation: { ...MAIN_VIEW.operation!, determined_by: 'only' },
        })),
      ),
    ).toBe(false)
  })

  test('已完成 / 质检 / 未登录 ⇒ 不自动报', () => {
    expect(autoReportable(applyScan(loggedIn(), bound({ completed: true })))).toBe(false)
    expect(
      autoReportable(
        applyScan(loggedIn(), bound({
          operation: { ...MAIN_VIEW.operation!, logical_name: '质检', determined_by: 'worker' },
        })),
      ),
    ).toBe(false)
    expect(autoReportable({ ...applyScan(loggedIn(), bound()), worker: null })).toBe(false)
  })

  test('裁剪批次：缺批次 / 派工预填 / 工人已填 ⇒ 都不自动报，必须确认后手点【报工】', () => {
    const needBatch = bound({ batch_required: true, batch_no: null })
    expect(autoReportable(applyScan(loggedIn(), needBatch))).toBe(false)
    expect(batchBlocked(applyScan(loggedIn(), needBatch), needBatch)).toBe(true)

    const prefilled = bound({ batch_required: true, batch_no: 'PC-0001' })
    expect(autoReportable(applyScan(loggedIn(), prefilled), prefilled)).toBe(false)

    const typed = { ...applyScan(loggedIn(), needBatch), batchNo: 'PC-0002' }
    expect(currentBatchNo(typed, needBatch)).toBe('PC-0002')
    expect(autoReportable(typed, needBatch)).toBe(false)
  })

  test('报工回执的下一屏裁剪候选来自 next_batch_candidates（不沿用上一屏）', () => {
    const before = applyScan(loggedIn(), bound({
      batch_required: true,
      batch_no: 'PC-A',
      batch_candidates: [{ batch_no: 'PC-A', remaining_meters: 10, enough: true }],
    }))
    const after = applyReceipt(before, {
      nextOperation: { ...MAIN_VIEW.operation!, determined_by: 'worker' },
      nextBatchRequired: true,
      nextBatchNo: 'PC-B',
      nextBatchCandidates: [{ batch_no: 'PC-B', remaining_meters: 5, enough: true }],
    })
    expect(after.view?.batch_required).toBe(true)
    expect(after.view?.batch_no).toBe('PC-B')
    expect(after.view?.batch_candidates).toEqual([{ batch_no: 'PC-B', remaining_meters: 5, enough: true }])
  })

  test('isBatchRequired 只看服务端 batch_required === true', () => {
    expect(isBatchRequired({ ...MAIN_VIEW, batch_required: true })).toBe(true)
    expect(isBatchRequired(MAIN_VIEW)).toBe(false)
  })

  test('自动 / 手动回执文案区分：已自动报工 vs 已报工；强提示带 auto 标记', () => {
    expect(receiptLine({ nextOperation: null, setCompleted: true }, { auto: true }))
      .toContain('已自动报工')
    expect(receiptLine({ nextOperation: null, setCompleted: true })).not.toContain('自动')

    const before = applyScan(loggedIn(), bound())
    const after = applyReceipt(
      before,
      { nextOperation: null, setCompleted: true },
      undefined,
      { name: '车被', qty: 11, unit: '米', workType: 'normal', auto: true },
      new Date(2026, 11, 20, 10, 0, 0),
    )
    expect(after.receipt).toContain('已自动报工')
    expect(after.lastSuccess?.auto).toBe(true)
  })
})
