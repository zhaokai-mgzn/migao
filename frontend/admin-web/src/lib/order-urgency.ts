/**
 * 订单级「加急 / 交付日期」（issue #5177；#10465 改名 + 默认 7 天）的**前端唯一取值口径**。
 *
 * ## 为什么要有这个文件（不是为一个三元表达式开新文件）
 *
 * 「加急」这个事实在界面上有**三处**消费点：销售订单角标
 * （`frontend/admin-web/src/components/orders/OrderTable.tsx`）、订单详情徽标
 * （`frontend/admin-web/src/components/orders/OrderUrgencyPanel.tsx`）、批量派单插队区行
 * （`frontend/admin-web/src/app/(dashboard)/production/pool/page.tsx`）。
 * 三处各写一份 `x.isUrgent ? '加急' : '不加急'` = **三份会漂的口径**
 * （同 `frontend/admin-web/src/lib/saving-board.ts` 头注释的纪律：口径只留一处）。
 *
 * ## 口径（与后端列缺省逐字同源）
 *
 * `orders.is_urgent` 是 `NOT NULL DEFAULT FALSE` ⇒ 前端把**缺省 / 字段缺席 / `null`
 * 一律读成「不加急」**（只有 `=== true` 才算真值）—— 不得默认勾上、不得猜测。
 * 「总是加急」这类缺省错法（写死 `true`、或把 `!== false` 当加急）会**立刻**在这两个
 * 纯函数上显形，而它们正是界面上三处角标的唯一来源。
 */
import type { Order } from '@/types'

/** 加急取值的最小入参（`Order` 与批量派单的 `PoolLine` 都带 `isUrgent`） */
export interface UrgencySource {
  isUrgent?: boolean | null
}

/**
 * 加急**真值**：只有服务端明确给 `true` 才算加急。
 *
 * 缺省 / 字段缺席（老响应）/ `null` ⇒ `false` = 不加急 —— 这就是「缺省不变」的机械判据
 * （PR-079 判据 2 的读面；后端列缺省即 `FALSE`）。
 */
export function isUrgentFlag(src: UrgencySource | null | undefined): boolean {
  return src?.isUrgent === true
}

/**
 * 角标文案：**唯一来源**（三处消费点共用）。
 *
 * 红证 = 把它改成「总是加急」（`() => '加急'`）⇒ 三处的角标断言**全部**当场红
 * （`frontend/admin-web/tests/unit/components/OrderTableUrgency.test.tsx` 的注入式正控）。
 */
export function urgentBadgeText(src: UrgencySource | null | undefined): '加急' | '不加急' {
  return isUrgentFlag(src) ? '加急' : '不加急'
}

/**
 * 建单请求体里的加急 / 交付日期 / 外发键（PR-079 判据 2 的**写面**；#10465 改口径）。
 *
 * - 加急 / 外发：未勾 ⇒ 键不出现（`false` 不是客户端要写的值）。
 * - 交付日期：**总是带键**（含空串）。建单时「未传」= 服务端默认业务日 + 7 天，
 *   「显式清空」必须发 `''` 才能表达「未指定」——省略会被服务端重新补成 +7 天。
 */
export function urgencyRequestFields(
  isUrgent: boolean,
  requiredDeliveryDate: string,
  /** 外发加工标记（V194，issue #7746 后续）：未勾 ⇒ **键不出现**（同 isUrgent 的三态纪律） */
  isOutsourced = false,
): { isUrgent?: true; requiredDeliveryDate: string; isOutsourced?: true } {
  return {
    ...(isUrgent ? { isUrgent: true as const } : {}),
    ...(isOutsourced ? { isOutsourced: true as const } : {}),
    requiredDeliveryDate,
  }
}

/**
 * 新建订单的交付日期默认值：业务日（Asia/Shanghai）今天 + 7 个自然日，`YYYY-MM-DD`。
 * 与后端默认口径同源（后端用 BusinessClock；前端只负责把输入框预填出来，清空仍可提交空串）。
 */
export function defaultDeliveryDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const dt = new Date(Date.UTC(part('year'), part('month') - 1, part('day') + 7))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 订单是否带加急标记（可读性别名；`Order` 入参的调用点用它，避免到处写 `isUrgentFlag`） */
export function orderIsUrgent(order: Order | null | undefined): boolean {
  return isUrgentFlag(order)
}


/**
 * 交付日期可选下限（issue #10594）：订单创建日期（业务日，Asia/Shanghai）的 `YYYY-MM-DD`。
 *
 * 订单详情改交付日期时只能选**创建当日及以后**；入参缺失 / 解析失败 ⇒ 返回空串（不设下限，
 * 不编造一个日期）。
 */
export function deliveryDateMinOf(createdAt: string | null | undefined): string {
  if (!createdAt) return ''
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const year = part('year')
  const month = part('month')
  const day = part('day')
  if (!year || !month || !day) return ''
  return `${year}-${month}-${day}`
}
