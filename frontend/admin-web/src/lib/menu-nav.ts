// 侧边栏导航的**纯函数**（issue #5271）
//
// ## 为什么把它们从 `Sidebar.tsx` 里抽出来
//
// 重设计前，「权限过滤 / 高亮选中 / 分组展开」三件事全部内联在组件里：
// 只能靠**渲染整个 Sidebar** 才能验证，而渲染又依赖 `useAuthStore`、`next/navigation`、
// lucide 白名单三个替身 ⇒ 判据脆、且无法对「同一路由下哪个项高亮」做表驱动穷举。
// 抽成纯函数后，判据可以直接对**全部菜单项 × 全部路由**跑（见 `tests/unit/lib/menu-nav.test.ts`）。
//
// 行为**逐字沿用**重设计前的实现（不是重写口径）：
//   · 过滤两条件 = `adminOnly` ∧ `permissionCode`
//     （2026-10-17 issue #7087 撤掉第三条 `briefingToggle` —— 「每日简报」菜单项已删除，
//      企业开关从此只驱动**经营看板上的结论卡**，不再参与菜单显隐）；
//   · 高亮 = **最长前缀胜出**（`/dashboard` 同时命中 `/` 与 `/dashboard`）；
//   · 空组剔除（组内一项不剩 ⇒ 整组不渲染）。

import {
  menuGroups,
  standaloneHeadItems,
  standaloneTopItems,
  standaloneItems,
  STANDALONE_TOP_AFTER_GROUP_KEY,
  type MenuGroup,
  type MenuItem,
} from '@/config/menu'
import { hasPermissionCode } from '@/lib/permission-codes'

export interface MenuFilterOptions {
  permissions: string[]
  roles?: string[]
}

/** 权限判定：无码 = 全员可见；`*` = 超管通配；新码可通过旧码别名兼容（RBAC v2 / #10023） */
export function hasPermission(code: string | undefined, permissions: string[]): boolean {
  if (!code) return true
  return hasPermissionCode(permissions, code)
}

/** 单个菜单项是否可见（两条件） */
export function isItemVisible(item: MenuItem, opts: MenuFilterOptions): boolean {
  if (item.adminOnly && !(opts.roles || []).includes('admin')) return false
  return hasPermission(item.permissionCode, opts.permissions)
}

/** 过滤后的菜单项（保持原顺序） */
export function filterMenuItems(items: MenuItem[], opts: MenuFilterOptions): MenuItem[] {
  return items.filter((item) => isItemVisible(item, opts))
}

/** 过滤后的分组（**空组剔除** —— 组内一项不剩 ⇒ 整组不渲染） */
export function visibleMenuGroups(groups: MenuGroup[], opts: MenuFilterOptions): MenuGroup[] {
  return groups
    .map((g) => ({ ...g, children: filterMenuItems(g.children, opts) }))
    .filter((g) => g.children.length > 0)
}

// ══════════════════════════════════════════════════════════════════════════════
// 「常用（收藏）」—— 用户自选钉在侧边栏顶部的快捷入口
// ══════════════════════════════════════════════════════════════════════════════
//
// ## 它是什么，不是什么
//
//   · ✅ 它是**用户偏好**（一份有序的菜单项 `key` 清单），不是第四处菜单源 ——
//     渲染时经**同一套**权限过滤（`visibleMenuGroups` / `filterMenuItems`）解析 ⇒ **权限被收回，
//     该项自动从「常用」消失**，结构上不可能出现「收藏了一个不该看的东西」；
//   · ❌ 它**不重排**任何菜单项：钉住的项在它原本的组里**照旧出现**（「常用」是**快捷方式**，
//     不是「搬家」）—— 这样「在域内找它」与「一键直达」两条动线都在，且被钉页面仍是域内高亮项。
//   · 🔴 **一级项（`standaloneTopItems`）不在可收藏面里**（#5877，用户 2026-10-01 裁定）：
//     它已是一屏直达、且**不再有星标按钮** ⇒ 再让它进「常用」只会在同一屏出现两条**一模一样**的入口。
//     存量用户 localStorage 里残留的 `products` key 走同一条「无效 key 静默丢弃」路径
//     （不需要单独的清理逻辑：它压根不在解析面上 ⇒ 解析结果为空 ⇒ 整区不渲染）。
//
// ## 两道护栏（消除脏数据）
//
//   · 上限 `PINNED_MAX`（6）—— 超出**拒绝**（不是静默截断），调用方据此给用户可行动提示；
//   · `key` 已不存在（菜单项被删/改名）⇒ 解析时**静默丢弃**，侧边栏不出现死链、不抛错。
//
// ## 边界（如实登记）
//
//   持久化在 `localStorage`（与既有的折叠态 / 浮窗位置同一模式）⇒ **换浏览器 / 换设备不同步**；
//   同步需新建服务端偏好表 + 迁移 + 端点，本轮**有意不做**。

/** 「常用」最多钉几项（超过 ⇒ `togglePinned` 拒绝） */
export const PINNED_MAX = 6

/** localStorage 键（带版本号 ⇒ 将来改格式时可安全换键，不会读到旧形状） */
export const PINNED_STORAGE_KEY = 'migao.sidebar.pinned.v1'

/** 「常用」区在侧边栏里的合成分组 key —— **不是** `menu.ts` 的组，不得与任何组 key 重名 */
export const PINNED_GROUP_KEY = 'pinned'
export const PINNED_GROUP_NAME = '常用'

/** 解析持久化值：只接受「字符串数组」，去重、去空、按首次出现顺序、**截断到上限** */
function parsePinned(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    const k = v.trim()
    if (!k || out.includes(k)) continue
    out.push(k)
    if (out.length >= PINNED_MAX) break
  }
  return out
}

/**
 * 读取「常用」清单（SSR 安全 + 静默降级）。
 *
 * 读不到（无 localStorage / 被禁 / JSON 坏 / 形状不对）⇒ 一律回**空表**，绝不抛错 ——
 * 一个个性化偏好不该让整个侧边栏白屏。
 */
export function loadPinned(storageKey: string = PINNED_STORAGE_KEY): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    return parsePinned(JSON.parse(raw))
  } catch {
    return []
  }
}

/** 写入「常用」清单（失败静默 —— 隐私模式/配额满时按「本次不生效」处理，不改内存态） */
export function savePinned(keys: string[], storageKey: string = PINNED_STORAGE_KEY): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(parsePinned(keys)))
  } catch {
    /* 静默：偏好写不进去不影响可用性 */
  }
}

/**
 * 切换收藏：**纯函数**（给定现值 + 目标 key ⇒ 新值），I/O 留给调用方。
 *
 * 三态：已钉 ⇒ 取消；未钉且未满 ⇒ 追加到**末尾**（「常用」内顺序 = 用户钉的顺序）；
 * 未钉且已满 ⇒ **原样返回**（调用方据此提示「最多 6 项」；不静默顶掉别人的位置）。
 */
export function togglePinned(current: string[], key: string): string[] {
  const cur = parsePinned(current)
  if (cur.includes(key)) return cur.filter((k) => k !== key)
  if (cur.length >= PINNED_MAX) return cur
  return [...cur, key]
}

/** 该项是否已钉（视图用） */
export function isPinned(pinned: string[], key: string): boolean {
  return pinned.includes(key)
}

/**
 * 按「常用」清单解析出**当前用户真的看得到**的项（顺序 = 用户钉的顺序）。
 *
 * 🔴 两条过滤**必须**都在：① key 已在菜单里不存在（改名/删除）⇒ 丢；② 存在但**当前无权**
 * （或企业开关关掉了「每日简报」）⇒ 丢。漏掉 ② 就是「收藏可以绕过菜单权限」的漏洞。
 *
 * ⚠️ **可收藏面 = 组内项 ∪ 尾部独立项**（**不含**一级项 `standaloneTopItems`，见文件头）：
 * 一级项没有星标、且一屏可见 ⇒ 进「常用」就是重复入口。这里**故意不接** `standaloneTopItems` 参数：
 * 参数一旦存在，调用方迟早会把它传进来（参数即接口）。
 */
export function resolvePinnedItems(
  groups: MenuGroup[],
  standaloneBottom: MenuItem[],
  pinned: string[],
  opts: MenuFilterOptions,
): MenuItem[] {
  const visibleAll = [
    ...groups.flatMap((g) => filterMenuItems(g.children, opts)),
    ...filterMenuItems(standaloneBottom, opts),
  ]
  const byKey = new Map(visibleAll.map((i) => [i.key, i]))
  return parsePinned(pinned)
    .map((k) => byKey.get(k))
    .filter((i): i is MenuItem => !!i)
}

/**
 * 「常用」合成分组（侧边栏渲染用）。
 *
 * 返回 `null` 表示**整区不渲染**（清单为空，或钉住的项**一项都不可见**）——
 * 空标题比没有标题更糟（用户会以为功能坏了）。
 */
export function pinnedGroup(
  groups: MenuGroup[],
  standaloneBottom: MenuItem[],
  pinned: string[],
  opts: MenuFilterOptions,
): { key: string; name: string; items: MenuItem[] } | null {
  const items = resolvePinnedItems(groups, standaloneBottom, pinned, opts)
  return items.length > 0 ? { key: PINNED_GROUP_KEY, name: PINNED_GROUP_NAME, items } : null
}

// ══════════════════════════════════════════════════════════════════════════════
// 「页面归属」兜底（issue #8085）—— 非菜单页面也要有「我在哪」的锚点
// ══════════════════════════════════════════════════════════════════════════════
//
// ## 为什么需要
//
// 侧边栏高亮只对**菜单项 path** 匹配 ⇒ 没有菜单节点的页面（顶栏入口 / 页内下钻 / 模态页）
// 会「27 项全灭」：用户从顶栏铃铛进 `/approvals`、从商品页进 `/categories`、从客服工作台进
// `/agent-workspace/sessions` 时，侧边栏**一个亮项都没有** ⇒ 失去「我在哪个域」的锚点。
// 主流后台（Shopify 进 Settings 子页、NetSuite 的 center 标签）都保留父级高亮。
//
// ## 两张表，语义不同（别合并）
//
//   · `PARENT_ITEM_HINTS`：**真有父级菜单项**（商品分类是商品管理的子页）⇒ 高亮该菜单项；
//   · `PARENT_GROUP_HINTS`：只有**域**清楚、没有对应的菜单项（审批中心跨交易/供应链/仓储，
//     但它今天只有 `finance:view` 一个读码）⇒ 只把该域的分组标题提亮 + 自动展开，
//     **不**去点亮一个语义不符的菜单项（点亮「财务对账」会让用户以为自己在财务页）。
//
// ℹ️ 只写**真实存在**的页面；没有归属的（`/chat` 走右下角 FAB，有意不进菜单）不登记。
const PARENT_ITEM_HINTS: Record<string, string> = {
  '/categories': '/products',
  // 重定向薄壳：`/briefing`、`/reports`（issue #8852 报表中心并入经营报表）→ `/dashboard`；
  // `/processing` → `/production/processing`（加工项管理已并入「生产设置」⇒ 归属项取 `/settings`）
  '/briefing': '/dashboard',
  '/reports': '/dashboard',
  '/processing': '/settings',
}

const PARENT_GROUP_HINTS: Record<string, string> = {
  // 审批中心（五类业务闸门共用裁决屏；入口 = 顶栏 ApprovalBell）⇒ 交易域
  // 🔴 2026-11-06：交易域的分组 = 「订单/商品」（旧 `trade-center` 已合并入该组）
  '/approvals': 'orders-products',
  // 价格本（2026-12-29 侧边栏菜单项已移除、页面与路由保留）⇒ 仍属「订单/商品」域
  '/price-books': 'orders-products',
  // 客服工作台首页（重定向）+ 会话监控 ⇒ 客户服务域
  '/agent-workspace': 'customer-service',
  '/agent-workspace/sessions': 'customer-service',
}

/** 最长前缀命中（`/agent-workspace/sessions` 必须优先于 `/agent-workspace`） */
function longestHint(map: Record<string, string>, pathname: string): string | null {
  let best: string | null = null
  for (const prefix of Object.keys(map)) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      if (!best || prefix.length > best.length) best = prefix
    }
  }
  return best ? map[best] : null
}

/** 非菜单页 → 归属菜单项的 path（无归属 ⇒ null）；resolver 用它做**兜底**，不覆盖既有最长前缀口径 */
export function hintedMenuItemPath(pathname: string | null): string | null {
  if (!pathname) return null
  return longestHint(PARENT_ITEM_HINTS, pathname)
}

/** 非菜单页 → 归属分组 key（无归属 ⇒ null） */
export function hintedGroupKey(pathname: string | null): string | null {
  if (!pathname) return null
  return longestHint(PARENT_GROUP_HINTS, pathname)
}

/** 路由是否命中某菜单项（`/dashboard` 额外认 `/`；其余按「自身或子路径」前缀匹配） */
/**
 * **旧深链 → 菜单项 path** 的别名（issue #4439）。
 *
 * 为什么需要：路由迁移（#4357）把列表页从 `/processing-orders` 迁到 `/production`，
 * 但**生产明细子页的真实路径仍是旧深链** `/processing-orders/{id}/production`
 * ⇒ 只按「自身或子路径」匹配时 `activePath = null` ⇒ **侧边栏一项都不高亮**
 * （用户看到的是"不知道自己在哪一页"）。
 *
 * 口径：别名**只在匹配这一侧**生效（不进入 `resolveActivePath` 的「最长」比较集），
 * 因此不会改变既有「两项同时命中要取最长」的行为。
 */
const LEGACY_PATH_ALIASES: Record<string, readonly string[]> = {
  '/production': ['/processing-orders'],
}

export function matchesRoute(itemPath: string, current: string): boolean {
  if (itemPath === '/dashboard') {
    return current === '/dashboard' || current === '/'
  }
  if (current === itemPath || current.startsWith(itemPath + '/')) return true
  return (LEGACY_PATH_ALIASES[itemPath] ?? []).some(
    (alias) => current === alias || current.startsWith(alias + '/'),
  )
}

/**
 * 当前路由对应的**唯一**激活路径：所有命中项里取**最长**的一条。
 *
 * 为什么是「最长」而不是「首个命中」：`/production` 与 `/production/pool` 会同时命中
 * `/production/pool` ⇒ 不取最长会出现**两个项同时高亮**（重设计前就有的口径，此处沿用）。
 */
export function resolveActivePath(paths: string[], pathname: string | null): string | null {
  if (!pathname) return null
  const hits = paths.filter((p) => matchesRoute(p, pathname))
  if (hits.length > 0) return hits.reduce((a, b) => (b.length > a.length ? b : a))
  // 兜底：**真有父级菜单项**的非菜单页（issue #8085）。只在「一项都没命中」时生效 ⇒
  // 不改变既有「最长前缀胜出」的任何读数。
  const hinted = hintedMenuItemPath(pathname)
  return hinted && paths.includes(hinted) ? hinted : null
}

/**
 * 当前路由落在哪个分组（用于「高亮自动展开所在组」，issue #5271）。
 *
 * 🔴 **必须与 `resolveActivePath` 同源**：先按「最长前缀」定出**唯一激活项**，再取它所属的组。
 * 曾经的实现是「取**首个**含命中项的组」，被实测证伪（issue #5271 的自动验收抓出）：
 * `/production/remnants`（余料台账，属**仓储与物料**组）会被**生产管理**组的 `/production`
 * （作业看板）**前缀命中**，而生产管理组在数组里更靠前 ⇒ 展开的是生产管理组、仓储与物料组收起，
 * **当前项被高亮却看不见**（违反交互契约②）。穷举 20 项实测：只有 `/production/remnants`
 * 与 `/production/saving-board` 两条命中该形态（`/production/processing-fees` 是同族但属重定向页）。
 */
export function resolveActiveGroupKey(groups: MenuGroup[], pathname: string | null): string | null {
  if (!pathname) return null
  const active = resolveActivePath(
    groups.flatMap((g) => g.children.map((c) => c.path)),
    pathname,
  )
  if (!active) {
    // 兜底：只有「域」清楚的非菜单页 ⇒ 提亮该域的组标题并自动展开（不点亮语义不符的菜单项）
    const hinted = hintedGroupKey(pathname)
    return hinted && groups.some((g) => g.key === hinted) ? hinted : null
  }
  for (const g of groups) {
    if (g.children.some((c) => c.path === active)) return g.key
  }
  return null
}

/** 展开态初值：**只展开当前路由所在组**（其余收起）——把 21 项从「一次全摊开」变成「一屏扫得完」 */
export function initialExpandedGroups(groups: MenuGroup[], activeGroupKey: string | null): Record<string, boolean> {
  return Object.fromEntries(groups.map((g) => [g.key, g.key === activeGroupKey]))
}

export interface FlatMenuItem extends MenuItem {
  /** 所属组 key（一级独立项为空串） */
  groupKey: string
  /** 所属组名（一级独立项为空串） */
  groupName: string
}

/**
 * 把（已权限过滤的）分组按「一级项插入位」切成两段（#5877；**用户 2026-10-06 改判落位**）。
 *
 * 返回 `{ head, tail }`：`head` 含 `slotKey` 那个组（**含**）及其之前的所有组，`tail` 是其余组；
 * 🔴 席位组**不在可见分组里**（被权限过滤掉 / 传 null / key 写错）⇒ `{ head: groups, tail: [] }`
 * —— 即**一级项挂在「全部可见分组」之后**（**不是**跳到最前）。
 *
 * ## 为什么回落方向是「挂到末尾」而不是「跳到最前」（2026-10-06 修正，实测数据）
 *
 * 一级项的位置语义 = 「**排在所有分组之后**」（用户 2026-10-06 裁定：11 个大菜单项并列）。
 * 席位组是**最后一个组**（`org-center`），而它是**最少人可见**的组之一 —— 实测岗位种子矩阵
 * （`backend/admin-api/src/main/java/com/migao/admin/service/RegistrationService.java`）：
 * 七个岗位里只有 admin 持 `system:view` ⇒ 若按旧口径「席位组不可见 ⇒ 回落到所有分组之前」，
 * 「商品管理」会对**除 admin 外的所有岗位**跑到菜单第一行 —— 与「沉底」的裁定**正好相反**。
 * ⇒ 回落方向改为「挂到当前**可见**分组的末尾」：**一级项绝不消失**（旧口径唯一要保的那条不变），
 * 且**所有**岗位看到的相对位置一致（都在分组之后、尾部项之前）。
 *
 * 🔴 这是该口径的**唯一实现**：`Sidebar.tsx` 与 `flattenMenu` 都调它（不各写一份 slice，
 * 否则「侧边栏渲染顺序」与「⌘K 索引顺序」迟早漂移）。
 */
export function splitGroupsAtTopItemSlot(
  groups: MenuGroup[],
  slotKey: string | null,
): { head: MenuGroup[]; tail: MenuGroup[] } {
  const i = slotKey ? groups.findIndex((g) => g.key === slotKey) : -1
  return i < 0
    ? { head: groups, tail: [] }
    : { head: groups.slice(0, i + 1), tail: groups.slice(i + 1) }
}

/**
 * **单成员组提升**（issue #8085）：权限过滤后组内只剩 1 项 ⇒ 渲染成**一级项**，不再画组标题。
 *
 * ## 为什么是运行时、而不是改菜单数据
 *
 * `menu.ts` 里「唯一成员的组会退化成一个没有分组的名字」这条原则（2026-09-29）只对**静态菜单**
 * 执行过（商品管理升为一级项）。**权限过滤是运行时的**：`knowledge_editor` 的「客户服务」只剩
 * 「知识库」、`finance` / `sales` 的「客户服务」「生产管理」各只剩 1 项 —— 静态菜单里它们都是
 * 4~5 项的多成员组，所以过滤后没人管。视觉上等于「一个父子关系不成立的空壳标题」。
 *
 * ## 口径（改的是**形态**，不是**数据**）
 *
 *   · 位置不变（就在原组的位置）、⌘K 顺序不变（`flattenMenu` 仍按**组**拍平）、权限树不变；
 *   · 组名**不渲染**（它已经退化成一个没有分组的名字）；
 *   · 该项按一级项渲染 ⇒ **仍可收藏**（它是组内项，不属于「一级项不进常用」的约束）。
 *
 * ## 边界
 *
 *   只对**分组**生效；「常用」是渲染层合成分组（不是 `MenuGroup`），不走本函数。
 */
export type MenuRenderBlock =
  | { kind: 'group'; key: string; name: string; icon: string; items: MenuItem[] }
  | { kind: 'promoted'; key: string; name: string; item: MenuItem }

export function promoteSingleItemGroups(groups: MenuGroup[]): MenuRenderBlock[] {
  return groups.map((g) =>
    g.children.length === 1
      ? { kind: 'promoted' as const, key: g.key, name: g.name, item: g.children[0] }
      : { kind: 'group' as const, key: g.key, name: g.name, icon: g.icon, items: g.children },
  )
}

/**
 * 拍平（命令面板 ⌘K 用）：**最前席位 → head 组 → 尾席位一级项 → tail 组 → 尾部独立项**。
 *
 * 顺序 == 侧边栏渲染顺序 ⇒ ⌘K 空查询时的「全量索引」与侧边栏逐项对齐（不同源会让用户
 * 在面板里看到的顺序与菜单对不上）。
 *
 * 三个独立项参数（都不是分组，`groupKey`/`groupName` 留空 ⇒ 面板上不显示「组名」标签）：
 *   · `standaloneHead`（2026-10-17 issue #7087 新增）= **最前席位**（如「经营看板」），渲染在
 *     **所有分组之前** —— 登录落点 = 本函数的第 1 项（`landingPath`），故它的位置决定「一进来看到哪一页」；
 *   · `standaloneTop` = **尾席位**一级项（如「商品管理」「生产设置」），排在
 *     `topSlotKey` 那个组之后；⚠️ 席位组不可见时**也不跳到最前**，而是挂在「当前可见分组」的末尾
 *     —— 见 `splitGroupsAtTopItemSlot`；
 *   · `standaloneBottom` = 尾部独立项（如「通知中心」），渲染在所有分组之后。
 *
 * ⚠️ 三个独立项参数**都是必填**（不设默认值）：漏传 ⇒ `admin-web tsc` 当场报错。
 *    这是**有意**的 —— 默认成空表会让「⌘K 里搜不到经营看板」这种漂移**静默**通过
 *    （菜单项漏进索引 = 用户搜不到，没有任何东西会红）。
 * ⚠️ `topSlotKey` 的默认值取自 `@/config/menu` 的**同一个常量**（三源表达同一位置，不许各写一份）。
 */
export function flattenMenu(
  groups: MenuGroup[],
  standaloneHead: MenuItem[],
  standaloneTop: MenuItem[],
  standaloneBottom: MenuItem[],
  topSlotKey: string | null = STANDALONE_TOP_AFTER_GROUP_KEY,
): FlatMenuItem[] {
  const { head, tail } = splitGroupsAtTopItemSlot(groups, topSlotKey)
  const fromGroups = (gs: MenuGroup[]) =>
    gs.flatMap((g) => g.children.map((c) => ({ ...c, groupKey: g.key, groupName: g.name })))
  const flat = (items: MenuItem[]) => items.map((c) => ({ ...c, groupKey: '', groupName: '' }))
  return [
    ...flat(standaloneHead),
    ...fromGroups(head),
    ...flat(standaloneTop),
    ...fromGroups(tail),
    ...flat(standaloneBottom),
  ]
}

/** 登录落点兜底（issue #6758）：一个可见菜单项都没有 ⇒ 落到这里（见 `landingPath`） */
export const FALLBACK_LANDING_PATH = '/dashboard'

/**
 * 登录（含已登录访问 `/login`）后的落点 = **第一个可见菜单项的 `path`**（issue #6758）。
 *
 * ## 为什么不写死 `/dashboard`
 *
 * 现场形态：客服岗位（`agent:session` / `knowledge:view` / `after_sales:view` / `customer:view`，
 * 自建岗位或员工个人权限**没勾「经营看板」**⇒ 不含 `dashboard:view`）登录后落 `/dashboard`，
 * 而该路由的守卫码就是 `dashboard:view` ⇒ 整页 403；修前 403 还**吞掉整个外壳** ⇒
 * 该员工明明持客服全套权限，**却没有任何导航出口**（只能手输 URL）。
 *
 * 落点取**菜单本身** ⇒ 与侧边栏的渲染顺序**同源**（`visibleMenuGroups` / `filterMenuItems` /
 * `flattenMenu` 是菜单顺序与可见性的唯一实现，这里**只组合、不重写**）：
 * 「第一个可见菜单项」按定义就是「用户第一眼能去、且真的进得去」的那一页。
 *
 * ## 零可见项的边界（有意）
 *
 * 一个可见项都没有（零权限码账号）⇒ 回 `FALLBACK_LANDING_PATH`（`/dashboard`）。
 * 此时**无路可走是事实** —— 但那里渲染的是「403 面 + 完整外壳」（同样的导航出口仍在），
 * 🔴 且**不做自动重定向**：落点算出来是什么就跳什么，不做「跳过去发现 403 再跳下一处」
 * 的循环（那正是 `(dashboard)/layout.tsx` 当初「403 不重定向」这条取舍要防的东西）。
 */
export function landingPath(opts: MenuFilterOptions): string {
  const first = flattenMenu(
    visibleMenuGroups(menuGroups, opts),
    // 最前席位（「经营看板」）：持 `dashboard:view` 时它就是登录落点（用户 2026-10-17 要的形态）
    filterMenuItems(standaloneHeadItems, opts),
    filterMenuItems(standaloneTopItems, opts),
    filterMenuItems(standaloneItems, opts),
  )[0]
  return first?.path ?? FALLBACK_LANDING_PATH
}

/**
 * 命令面板检索（issue #5271）。
 *
 * 命中面 = 菜单名 ∪ 组名 ∪ `keywords`（拼音首字母 / 常见叫法），大小写不敏感。
 * 排序 = 「菜单名前缀命中」优先，其次「菜单名包含」，再次「别名/组名命中」，
 * 同档保持**菜单自身顺序**（稳定 ⇒ 结果可预期，也便于判据断言）。
 */
export function searchMenu(items: FlatMenuItem[], query: string): FlatMenuItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const rank = (item: FlatMenuItem): number => {
    const name = item.name.toLowerCase()
    if (name.startsWith(q)) return 0
    if (name.includes(q)) return 1
    if ((item.keywords || []).some((k) => k.toLowerCase().includes(q))) return 2
    if (item.groupName.toLowerCase().includes(q)) return 3
    return -1
  }
  return items
    .map((item, index) => ({ item, index, r: rank(item) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => (a.r !== b.r ? a.r - b.r : a.index - b.index))
    .map((x) => x.item)
}