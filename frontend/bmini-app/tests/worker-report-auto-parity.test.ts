// case_ids: BM-014, BM-015, BM-025, BM-078, BM-081
/**
 * 小程序报工页 × 终端 H5 报工页：**扫码即自动报工**判据同源守卫（issue #10197）。
 *
 * ## 为什么要有这一条
 *
 * 工人扫码报工有**两份实现**：
 * - 终端（手持标签机）/ 微信扫码落点 `/b/report/` → `report-h5` 静态多页（`render.mjs::autoReportable`）；
 * - 小程序原生页 → `src/utils/reportState.ts::autoReportable`。
 *
 * 2026-12 从 H5 重建小程序页时漏搬了 #7845 的自动报工判据 ⇒ 小程序扫码后还要手点【报工】，
 * 而终端扫码即报 —— **同一个产品两个行为，且没有任何东西会红**（就是本文件要守的类）。
 * 本文件用**同一组夹具**分别跑两侧的真实实现，结果逐项相等；任一侧退化或漏搬 ⇒ 红。
 */
import { execFileSync } from 'child_process'
import { join } from 'path'
import { pathToFileURL } from 'url'
import {
  applyReceipt,
  applyScan,
  autoReportable,
  initialState,
  receiptLine,
  signedIn,
  type ReportView,
} from '../src/utils/reportState'

const REPO_ROOT = join(__dirname, '..', '..', '..')
const H5_RENDER = join(REPO_ROOT, 'frontend', 'bmini-app', 'report-h5', 'src', 'render.mjs')

const WORKER = { worker_name: '张师傅', worker_no: 'W-001' }
const OP = { operation_id: 'op-1', logical_name: '车被', qty: 11, unit: '米' }
const BASE_VIEW: ReportView = {
  granularity: 'set_position',
  operation: OP,
  alternatives: [],
  needs_selection: [],
}
const BOUND_VIEW: ReportView = {
  ...BASE_VIEW,
  operation: { ...OP, determined_by: 'worker' },
}

type Case = {
  name: string
  view: ReportView
  batchNo?: string | null
  worker?: null
}

const CASES: Case[] = [
  { name: '绑定工序', view: BOUND_VIEW },
  { name: '专属件码（piece）', view: { ...BASE_VIEW, operation: { ...OP, determined_by: 'piece' } } },
  { name: '未绑定工序', view: BASE_VIEW },
  { name: '手动一键改（picked）', view: { ...BASE_VIEW, operation: { ...OP, determined_by: 'picked' } } },
  { name: '已完成', view: { ...BOUND_VIEW, completed: true } },
  { name: '质检工序', view: { ...BOUND_VIEW, operation: { ...OP, logical_name: '质检', determined_by: 'worker' } } },
  { name: '裁剪缺批次', view: { ...BOUND_VIEW, batch_required: true, batch_no: null } },
  { name: '裁剪派工预填批次', view: { ...BOUND_VIEW, batch_required: true, batch_no: 'PC-0001' } },
  { name: '裁剪工人手填批次', view: { ...BOUND_VIEW, batch_required: true, batch_no: null }, batchNo: 'PC-0002' },
  { name: '未登录', view: BOUND_VIEW, worker: null },
  {
    name: '旧码未选套',
    view: { granularity: 'order', operation: null, needs_selection: ['set', 'position'] },
  },
]

function bminiResults(): boolean[] {
  return CASES.map((c) => {
    const worker = c.worker === null ? null : WORKER
    const state = applyScan(signedIn(initialState(worker), worker), c.view)
    const withBatch = c.batchNo === undefined ? state : { ...state, batchNo: c.batchNo }
    return autoReportable(withBatch, c.view)
  })
}

describe('扫码即自动报工：小程序页 × 终端 H5 同源守卫（issue #10197）', () => {
  it('bmini 的 autoReportable 与 H5 的 autoReportable 逐项一致（任一侧漏搬 / 退化 ⇒ 红）', () => {
    const script = `
import { autoReportable } from ${JSON.stringify(pathToFileURL(H5_RENDER).href)}
const inputs = ${JSON.stringify(
      CASES.map((c) => ({
        state: {
          worker: c.worker === null ? null : WORKER,
          batchNo: c.batchNo === undefined ? null : c.batchNo,
        },
        view: c.view,
      })),
    )}
console.log(JSON.stringify(inputs.map((c) => autoReportable(c.state, c.view))))
`
    const h5 = JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }),
    ) as boolean[]
    expect(h5).toEqual(bminiResults())
  })

  it('自动报工回执两侧都说「已自动报工」（工人没点按钮也能一眼看出已记账）', () => {
    expect(receiptLine({ setCompleted: true }, { auto: true })).toContain('已自动报工')
    const script = `
import { doneNotice } from ${JSON.stringify(pathToFileURL(H5_RENDER).href)}
console.log(doneNotice({ setCompleted: true }, { auto: true }))
`
    const h5Notice = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
    }).trim()
    expect(h5Notice).toContain('已自动报工')
  })
  it('绑定工序报完且无下一道：worker_operation_state 与终端 H5 同为 done', () => {
    const view: ReportView = {
      ...BOUND_VIEW,
      worker_operations: ['车被'],
      worker_operation_state: null,
    }
    const state = applyScan(signedIn(initialState(WORKER), WORKER), view)
    const after = applyReceipt(state, { nextOperation: null, setCompleted: false })
    expect(after.view?.worker_operation_state).toBe('done')

    const script = `
import { afterComplete } from ${JSON.stringify(pathToFileURL(H5_RENDER).href)}
const view = ${JSON.stringify(view)}
const receipt = { nextOperation: null, nextAlternatives: [], setCompleted: false }
console.log(JSON.stringify(afterComplete(view, receipt).worker_operation_state))
`
    const h5State = JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }),
    )
    expect(h5State).toBe('done')
  })

})
