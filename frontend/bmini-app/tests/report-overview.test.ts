// case_ids: BM-078, BM-080, BM-086, BM-087
/**
 * 报工页「本套工序」的**只读展示口径**（issue #10022）。
 *
 * ## 用户逐字（2026-12-17 11:45）
 *
 * 「另外这个报工页面需要把所有工序都展示出来」—— 2026-10-28 的 #7965 曾按“绑定工人只看自己那道”
 * 收窄过服务端 `set_overview`；本次用户改判：**展示全部**（只读），但**能不能报**仍由服务端
 * 按工人绑定工序推断（写路径不变，见 `ProductionScanServiceTest` 的写面判据）。
 *
 * ## 判据（纯函数，零 DOM / 零网络）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 本套 → 部位 → 全部工序：不筛、不按工人绑定收窄 | 只保留 `mine` 的行 ⇒ 红 |
 * | ② | 「我的报工」标记只来自 `worker_operations` / `worker_operation`（服务端给的名字） | 前端按“当前 operation”猜 ⇒ 红 |
 * | ③ | 状态文案只有两态：`done` ⇒ 已报工，其余 ⇒ 待报工；缺 `operation_id` 的行整行不出 | 把 undefined 印成“待报工” ⇒ 红 |
 * | ④ | 缺值不编造：`qty` / `done_qty` 缺 ⇒ `—`；空部位 / 空套 ⇒ 整组不出，不摆空壳 | 印 0 / 空组 ⇒ 红 |
 * | ⑤ | 不改入参（页面别处的状态读同一份 response） | 就地 `sort` / 删键 ⇒ 红 |
 * | ⑥ | 报工时间（issue #10247）：透出服务端 `reported_at` ⇒ `YYYY-MM-DD HH:mm`，缺值 ⇒ `''`；顺序按服务端 | 印原串 / 自造时间 / 端侧重排 ⇒ 红 |
 */
import {
  overviewGroups,
  overviewTotalCount,
  type OverviewPositionGroup,
} from '../src/utils/reportOverview'
import type { ReportView } from '../src/utils/reportState'

const VIEW: ReportView = {
  granularity: 'set_position',
  set_no: 2,
  position: { order_item_id: 'item-1', position_name: '布帘', position_kind: '布帘' },
  operation: { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' },
  alternatives: [],
  needs_selection: [],
  worker_operations: ['车被'],
  set_overview: {
    set_no: 2,
    positions: [
      {
        order_item_id: 'item-1',
        position_name: '布帘',
        operations: [
          {
            operation_id: 'op-1',
            logical_name: '车被',
            qty: 11,
            unit: '米',
            unit_price: 8,
            status: 'done',
            done_qty: 11,
            workers: ['张三', '李四'],
          },
          {
            operation_id: 'op-2',
            logical_name: '定型',
            qty: 11,
            unit: '米',
            unit_price: null,
            status: 'pending',
            done_qty: 0,
          },
        ],
      },
      {
        order_item_id: 'item-2',
        position_name: '纱帘',
        operations: [
          {
            operation_id: 'op-3',
            logical_name: '精裁',
            qty: 2,
            unit: '片',
            status: 'pending',
            done_qty: null,
          },
        ],
      },
    ],
  },
}

describe('报工页「本套工序」只读展示（issue #10022）', () => {
  it('① 全部工序都上屏（不是只留本人绑定那道）', () => {
    const groups = overviewGroups(VIEW, ['车被'])
    expect(groups).toHaveLength(2)
    expect(groups[0].name).toBe('布帘')
    expect(groups[0].operations.map((row) => row.name)).toEqual(['车被', '定型'])
    expect(groups[1].operations.map((row) => row.name)).toEqual(['精裁'])
    expect(overviewTotalCount(groups)).toBe(3)
  })

  it('② 「我的报工」只认服务端给的绑定名，不按当前 operation 猜', () => {
    const groups = overviewGroups(VIEW, ['车被'])
    expect(groups[0].operations[0].mine).toBe(true)
    expect(groups[0].operations[1].mine).toBe(false)
    // 未绑定（空集合）⇒ 一行都不标「我的报工」（当前 operation 不是“我的”承诺）
    expect(overviewGroups(VIEW, [])[0].operations.every((row) => row.mine === false)).toBe(true)
    // 绑了两道 ⇒ 两道都标
    expect(overviewGroups(VIEW, ['车被', '定型'])[0].operations.map((row) => row.mine)).toEqual([
      true,
      true,
    ])
  })

  it('③ 状态只有「已报工 / 待报工」两态；缺 operation_id 的行整行不出', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              operations: [
                { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11 },
                { operation_id: '', logical_name: '脏行', qty: 1, unit: '米', status: 'pending', done_qty: 0 },
                { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      },
      ['车被'],
    )
    expect(groups[0].operations.map((row) => row.name)).toEqual(['车被', '定型'])
    expect(groups[0].operations[0].statusText).toBe('已报工')
    expect(groups[0].operations[1].statusText).toBe('待报工')
  })

  it('④ 缺值不编造：数量缺 ⇒ —，空部位 / 没下发的总览 ⇒ 整块不出', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              operations: [
                { operation_id: 'op-1', logical_name: '车被', qty: null, unit: null, status: 'done', done_qty: null },
              ],
            },
            { order_item_id: 'item-2', position_name: '纱帘', operations: [] },
          ],
        },
      },
      [],
    )
    expect(groups).toHaveLength(1)
    expect(groups[0].operations[0].qtyText).toBe('—')
    expect(groups[0].operations[0].doneQtyText).toBe('—')
    expect(overviewGroups({ ...VIEW, set_overview: null }, [])).toEqual([])
    expect(overviewGroups({ ...VIEW, set_overview: { set_no: 2, positions: [] } }, [])).toEqual([])
  })

  it('⑤ 不改入参（别处还读同一份 response）', () => {
    const snapshot = JSON.stringify(VIEW)
    const groups: OverviewPositionGroup[] = overviewGroups(VIEW, ['车被'])
    groups[0].operations.reverse()
    expect(JSON.stringify(VIEW)).toBe(snapshot)
  })

  it('⑦ 每个部位带「本部位生产信息」行（issue #10194；缺值不补）', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [
            {
              order_item_id: 'item-1',
              position_name: '布帘',
              color_name: '米白',
              fee_combination_items: ['定型', '韩褶'],
              operations: [
                { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11 },
              ],
            },
            {
              order_item_id: 'item-2',
              position_name: '纱帘',
              operations: [
                { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
              ],
            },
          ],
        },
      } as unknown as ReportView,
      ['车被'],
    )
    expect(groups[0].specs.map((row) => [row.label, row.text])).toEqual([
      ['颜色', '米白'],
      ['加工费组合', '定型、韩褶'],
    ])
    expect(groups[1].specs).toEqual([])
  })

  it('⑧ 报工时间（issue #10247）：透出服务端 reported_at（YYYY-MM-DD HH:mm），缺值 ⇒ 空串；顺序按服务端', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [{
            order_item_id: 'item-1',
            position_name: '布帘',
            operations: [
              { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11, workers: ['张三', '李四'], reported_at: '2026-12-20T09:00:00+08:00' },
              { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'done', done_qty: 11, reported_at: '2026-12-20T10:00:00+08:00' },
              { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0, reported_at: '  ' },
            ],
          }],
        },
      },
      ['车被'],
    )
    expect(groups[0].operations.map((row) => row.reportedAtText)).toEqual([
      '2026-12-20 09:00',
      '2026-12-20 10:00',
      '',
    ])
    // 排序归服务端（setOverview 唯一一份）：端侧按下发顺序摆放，不另排
    expect(groups[0].operations.map((row) => row.key)).toEqual(['op-1', 'op-2', 'op-3'])
    // 报工人名单完整透出（多人用「、」连接；截断属版面面，由移动端版面契约钉）
    expect(groups[0].operations[0].workersText).toBe('张三、李四')
  })

  it('⑥ 报工人（issue #10070）：只透出服务端 workers，缺值 / 空白 ⇒ 空串（整行不渲染）', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [{
            order_item_id: 'item-1',
            position_name: '布帘',
            operations: [
              { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11, workers: ['张三', '李四'] },
              { operation_id: 'op-2', logical_name: '定型', qty: 11, unit: '米', status: 'done', done_qty: 11, workers: [' ', ''] },
              { operation_id: 'op-3', logical_name: '精裁', qty: 2, unit: '片', status: 'pending', done_qty: 0 },
            ],
          }],
        },
      },
      ['车被'],
    )
    expect(groups[0].operations.map((row) => row.workersText)).toEqual(['张三、李四', '', ''])
  })
})


describe('F-06 续 报工时间时区（issue #10345）', () => {
  it('UTC（…Z）换算为 Asia/Shanghai', () => {
    const groups = overviewGroups(
      {
        ...VIEW,
        set_overview: {
          set_no: 2,
          positions: [{
            order_item_id: 'item-1',
            position_name: '布帘',
            operations: [
              { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米', status: 'done', done_qty: 11, reported_at: '2026-12-21T05:09:00Z' },
            ],
          }],
        },
      },
      ['车被'],
    )
    expect(groups[0].operations[0].reportedAtText).toBe('2026-12-21 13:09')
  })
})
