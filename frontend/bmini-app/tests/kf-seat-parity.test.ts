// case_ids: BM-071
/**
 * 类级元守卫：PC 工作台与手机坐席的「发不出去」口径必须同源（issue #9759）
 *
 * ## 治的类（不是这一处）
 *
 * 本单修的是「手机坐席发不出消息却不说原因」。这类缺陷的**成因**是**两套客户端各写一遍**同一份
 * 业务口径（企微 2/3/4 态 ⇒ 不可发、48h 5 条额度、三种原因文案）：PC 改了文案/状态集合，
 * 手机端不会跟着变，而且**没有任何东西会变红**。本判据把两端的**文案与状态集合**钉在一起：
 *
 * - 改 PC 的 `kfBlockedReason` 文案而不同步手机 ⇒ **红**（反之亦然）；
 * - 把 `KF_STATE_UNREACHABLE` 从 `[2,3,4]` 改成别的集合、只改一端 ⇒ **红**；
 * - 两端 48h 额度上限不同源（5） ⇒ **红**。
 *
 * ## 残留（如实登记）
 *
 * 只覆盖三句原因文案 + 状态集合 + 额度上限；`budgetWindowExpiresAt` / `sendFailType` 等
 * 尚未在手机端消费，等 #9760（对齐工作台 v2）落地后再纳入。跨端共享实现（抽公共包）比本判据更强，
 * 但 bmini 与 admin-web 构建链不同，本次按「先钉住口径」处理。
 */
import fs from 'fs'
import path from 'path'

/** 从测试文件位置读仓内文件（CI 与本地 worktree 结构一致：frontend/bmini-app/tests） */
function read(rel: string): string {
  return fs.readFileSync(path.resolve(__dirname, rel), 'utf-8')
}

const mobile = read('../src/utils/kfSessionStatus.ts')
const pc = read('../../admin-web/src/lib/kf-session-status.ts')

/** 三种「本平台发不出消息」的原因：两端必须逐字一致（缺一句 ⇒ 判红） */
const SHARED_REASONS = [
  '顾客正在企微那边排队等待人工接入，此状态下本平台发不出消息。',
  '本段会话已结束，本平台发不出消息；等顾客下一条消息会开新段。',
  '这条会话此刻由企微那边的人工客服接待，本平台发不出消息。',
  '如需在这里回复，请先结束本段 —— 顾客下一条消息会重新回到智能客服接待。',
]

describe('PC 工作台 ⇄ 手机坐席：发不出去口径同源（类级守卫）', () => {
  it.each(SHARED_REASONS)('两端逐字包含同一句原因：%s', (sentence) => {
    expect(pc).toContain(sentence)
    expect(mobile).toContain(sentence)
  })

  it('不可发状态集合同源：两端都是 [2, 3, 4]', () => {
    const pattern = /KF_STATE_UNREACHABLE\s*=\s*\[2,\s*3,\s*4\]/
    expect(pc).toMatch(pattern)
    expect(mobile).toMatch(pattern)
  })

  it('48h 额度上限同源：两端都是 5', () => {
    // PC 用 KF_BUDGET_LIMIT_FALLBACK，手机端同名常量；两处都必须是 5
    const pattern = /KF_BUDGET_LIMIT_FALLBACK\s*=\s*5/
    expect(pc).toMatch(pattern)
    expect(mobile).toMatch(pattern)
  })
})
