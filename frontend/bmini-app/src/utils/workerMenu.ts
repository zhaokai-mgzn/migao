// case_ids: BM-014, BM-015, BM-025
/**
 * 工人工作台**入口显隐**判据（issue #7812）—— 让商家后台的「设置工人端菜单」真正生效。
 *
 * ## 病灶（商家 2026-10-26 反馈）
 *
 * 后台勾了才该出现 / 才该消失的入口，在 bmini 工作台是**无条件渲染**的 ⇒ 那个开关对
 * `/b/` 与小程序**完全不生效**（只在 H5 `/w/` 生效）。工人看到的是「菜单怎么点都没变」。
 *
 * ## 三条口径（与 H5 `/w/` 既有语义同源，`frontend/bmini-app/report-h5/src/render.mjs::effectivePages`）
 *
 * 1. **页面键 = 后端 `WorkerPages` 的闭词表**（`report` / `piecework` / `order` / `cut_calc` /
 *    `shipment` / `to_ship` / `inspect` / `rework`）；端侧只按字符串消费，**不**自己发明键；
 *    🔴 `report` 仍是**后端**的页面键（`/w/` 的报工页可见性用它），但 **bmini 工作台已不再发射
 *    「扫码报工」菜单行卡**（2026-10-27 用户裁定，issue #7920）—— 2026-12-17（#10022）扫码改由
 *    端内扫码按钮承担；2026-12-18（#10063）改为**全局右下角悬浮「扫一扫」**
 *    （`components/WorkerScanBar.tsx`，全工人页显示、裁高计算页除外；不是菜单项、也不受页面键门控）；
 *    键还在，只是这一页的**菜单入口**不在本菜单里；
 * 2. 🔴 **fail-open**：读不到（网络 / 5xx / 非数组）或读到了空数组 ⇒ **按全开渲染**。
 *    把「开关没读到」变成「活干不了」是更坏的失败（工人手上那台设备是他的生产工具）；
 *    🔴 **例外：`inspect`（质检）不 fail-open**（issue #10139，用户裁定「拥有质检权限的工人才能看到
 *    质检模块」）：它是逐人授予的能力页（同时是服务端准入）⇒ 未显式读到这个键就**不显示**，
 *    绝不因为配置没读到把质检放给所有工人；
 * 3. **显隐 ≠ 访问拦截**：菜单藏起来只是不显示入口，直接打开页面照旧可用（2026-09-29 用户裁定）。
 *
 * ## 无键的入口
 *
 * 2026-11-03（issue #8337）：**已无**。此前「拍照入库」「补打入库标签」是「工人面固有、后端没有
 * 页面键 ⇒ 恒显示」的两个入口 —— 后果是任何岗位的工人都会看见它们，把「每岗位 1~3 个菜单」
 * 直接破功。现在后端闭词表里有 `inbound` / `reprint` 两个键，本文件按它们门控（与其它入口同款）。
 */

/** 后端 `WorkerPages` 的闭词表（本文件只**消费**；新增键以后端为准）。 */
export const WORKER_MENU_KEYS = {
  /** 报工（后端页面键；bmini 工作台不发射**菜单行卡**，扫码由全局悬浮「扫一扫」承担，issue #7920 / #10022 / #10063） */
  report: 'report',
  /** 我的计件 */
  piecework: 'piecework',
  /** 订单 / 套号明细 */
  order: 'order',
  /** 裁高计算（2026-11-05 issue #8683 去掉端名：手持标签机也能进这页，文案不按端分叉） */
  cutCalc: 'cut_calc',
  /** 拍照发货（写面） */
  shipment: 'shipment',
  /** 待出库单（读面：全完工名单 + 成品出库单；后端键由 issue #7814 落地） */
  toShip: 'to_ship',
  /** 质检（逐人开，不在默认集合里） */
  inspect: 'inspect',
  /** 返工记录（逐人开；issue #7921 —— 后端键见 `WorkerPages.REWORK`，商家面名字「返工记录」） */
  rework: 'rework',
  /** 库存修正（issue #8104 —— 后端键见 `WorkerPages.STOCK`，默认开、可逐人关） */
  stock: 'stock',
  /** 拍照入库（issue #8337 —— 后端键见 `WorkerPages.INBOUND`；以前无键、恒显示） */
  inbound: 'inbound',
  /** 补打入库标签（issue #8337 —— 后端键见 `WorkerPages.REPRINT`；以前无键、恒显示） */
  reprint: 'reprint',
} as const

/**
 * 「待出库单」的页面键（issue #7814 已把它落进后端 `WorkerPages` 闭词表 + 默认集合）。
 *
 * 🔴 与 `shipment`（拍照发货，写面）**分开**：前者是「今天能发哪些、贴哪张标签」（读），
 * 后者是「把这一单发出去」（写）。商家后台「设置工人端菜单」可以分别勾选。
 */
export const TO_SHIP_PAGE_KEY = 'to_ship'

/**
 * 「返工记录」的页面键（issue #7921；后端 `WorkerPages.REWORK` 早已存在，见 #7860）。
 *
 * 🔴 与 `inspect` 的区别：它**只是读面可见性**（报返工的写准入 = 任一工序工人的有效 session）；
 * 工作台入口显隐由它决定，直接打开页面照旧可用（显隐 ≠ 访问拦截）。
 */
export const REWORK_PAGE_KEY = 'rework'

/**
 * 「库存修正」的页面键（issue #8104；后端 `WorkerPages.STOCK`，默认集合里就有它）。
 *
 * 🔴 它只是**入口显隐**（显隐 ≠ 访问拦截）：关掉菜单不等于工人改不了库存，
 * 只是他不必看见这个入口；真正的准入是有效工人 session。
 */
export const STOCK_PAGE_KEY = 'stock'

/** 拍照入库 / 补打入库标签的页面键（issue #8337；此前它们「无键、恒显示」）。 */
export const INBOUND_PAGE_KEY = 'inbound'
export const REPRINT_PAGE_KEY = 'reprint'
/*
 * 这里原本有 `ALWAYS_VISIBLE = ['拍照入库','补打入库标签']`（「后端无键 ⇒ 恒显示」的登记表）。
 * issue #8337 把两张物料页纳入闭词表后，**整条常量已删除**：工人工作台上不再存在任何
 * 「后台关不掉」的入口 —— 两个入口与其它菜单同款，由 `inbound` / `reprint` 页面键门控。
 */

/**
 * 本机可显示的菜单键集合。
 *
 * @param pages   `/api/worker/me` 的 `pages`（`null` = **还在读**（loading）或读到坏值）
 * @param unread  是否**读不到**（网络 / 5xx / 形状不对）
 * @returns 可显示键的集合；**loading（pages 非数组且未 unread）⇒ 空集**（先不渲染入口，
 *   避免「先全开、再收窄」的布局跳动 / 点进随后消失的入口，issue #10605 M17）；
 *   `unread`（真读失败）或**读到空数组** ⇒ fail-open 全开（inspect 仍须显式授予）。
 */
export function visibleMenuKeys(pages: string[] | null | undefined, unread = false): Set<string> {
  const all = new Set<string>(Object.values(WORKER_MENU_KEYS))
  // loading 期：还没读到（不等于读不到）⇒ 不先全开（issue #10605 M17）。
  // 空数组 = 读到了明确答复（空配置）⇒ 仍沿用既有 fail-open 口径。
  if (!unread && !Array.isArray(pages)) return new Set<string>()
  if (unread) {
    // issue #10139：失败/空配置只放默认菜单类入口；质检（inspect）必须显式授予。
    all.delete(WORKER_MENU_KEYS.inspect)
    return all
  }
  if (!Array.isArray(pages) || pages.length === 0) {
    all.delete(WORKER_MENU_KEYS.inspect)
    return all
  }
  return new Set(pages.filter((key) => typeof key === 'string'))
}

/** 单个键是否可显示（fail-open 同上）。 */
export function menuVisible(
  pages: string[] | null | undefined,
  unread: boolean,
  key: string,
): boolean {
  return visibleMenuKeys(pages, unread).has(key)
}

