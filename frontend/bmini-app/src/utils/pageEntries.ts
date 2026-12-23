/**
 * **入口台账**：面向用户的每一个页面，「谁把它送到用户眼前」（issue #5052 实现 PR）
 *
 * ## 治的形态：「交付物做完了，却没有任何入口能走到它」（验收协议 v1.11 三问之②）
 *
 * 反面教材就在本仓、就在本单要接的那两条链路上：`src/utils/inbound/gaps.ts` 里的
 * `INBOUND_PAGE_ROUTE` / `REPRINT_PAGE_ROUTE` **被声明了**、被 `tests/inbound-page-platform-gaps.test.ts`
 * 的 G0 **比对过 `app.config.ts`**，却**没有任何一处跳转用它们** ⇒ 两页都"在册、可编译、有单测"，
 * 而工人**一步也走不到**。⇒ **「声明存在」不等于「可达」**：一条路由到底可达，判据必须是
 * 「**有一处真的在跳转**」，不是「有个常量写着它」。
 *
 * 本台账把「谁发射」写死；守卫 `tests/page-entry-reachability.test.ts` 只做两件事：
 * ① **未登记即红** —— `app.config.ts` 里每一个**非 tabBar** 页面都必须在册
 *    （tabBar 页面由**系统 tabBar** 承载，是机制而非声明 ⇒ 机械豁免，见 {@link TABBAR_REACHABLE}）；
 * ② **登记了没人指向也红** —— 每一条都必须能在 `from` 里找到**导航形态**
 *    （`navigateTo` / `redirectTo` / `switchTab` / `reLaunch` / 跨应用 `href`）**且**跳转里带着目标记号。
 *    只保留第 ① 条的话，"只声明"仍会绿 —— 那正是本单要拦的形态。
 *
 * ## 入口在**哪个应用**里都可以登记（跨应用入口也是一条真入口）
 *
 * `frontend/bmini-app`（h5 产物落在 `app.migaozn.com/b/`）与 `frontend/bmini-app/report-h5`
 * （零依赖纯静态，落在 `app.migaozn.com/w/`）**同源同静态根**。**issue #7879 起**：纸上的码
 * （`/s/` `/o/`）302 到 `/b/`、报工面在 bmini ⇒ 工人**扫码落地的入口**也在 `/b/`（`src/app.tsx`），
 * `/w/` 只作兼容期直连（`/w/` 页头那两条入库入口已于 2026-10-10 撤除，见台账里 #6635 的说明）。
 *
 * ## 边界（明确的，不要把本台账读成覆盖面更大的东西）
 *
 * ① **只保证「有导航形态指向它」**，不保证这条路径在**真机/线上**走得通（发布腿、nginx 面、
 *    工人会话是否已登录都不在本判据里）—— 那是发布后断言（`deploy/scripts/*-verify-served.sh`）
 *    与各页面自己的身份分流判据的事；
 * ② `via` 若是**动态记号**（`surface.route` / `reprintLandingUrl`），本台账只能保证
 *    「跳转语句里带着这个记号」；「这个记号确实解析成 `route`」由 `viaFile` 那一侧**另有一条**核验
 *    （见守卫的 L2），或者由该记号自己的既有守卫负责（管理面 4 项 = `tests/admin-surfaces-guard.test.ts`
 *    的 `ADMIN_SURFACES[].route` 逐值比对 `app.config.ts`）；
 * ③ tabBar 四页**机械豁免**，不在册：它们在 `app.config.ts` 的 `tabBar.list` 里，
 *    可达性由系统（微信 / Taro h5 的 tabbar）提供，不是谁"跳"过去的。
 */
import {
  CUT_BATCH_PAGE_ROUTE,
  CUT_CALC_PAGE_ROUTE,
  CUT_PLAN_PAGE_ROUTE,
  INBOUND_PAGE_ROUTE,
  PIECEWORK_PAGE_ROUTE,
  QUALITY_PAGE_ROUTE,
  REPORT_PAGE_ROUTE,
  REPRINT_PAGE_ROUTE,
  REWORK_PAGE_ROUTE,
  SHIPMENT_ORDERS_PAGE_ROUTE,
  STOCK_PAGE_ROUTE,
  SHIPMENT_PAGE_ROUTE,
  WORKER_HOME_ROUTE,
  WORKER_LOGIN_ROUTE,
} from './inbound/gaps'
import { PRIVACY_POLICY_ROUTE, USER_AGREEMENT_ROUTE } from './legal'

/** 导航形态（守卫据此选正则；**不能**是新造的词 —— 形态本身就是判据的一部分） */
export type EntryNav = 'navigateTo' | 'redirectTo' | 'switchTab' | 'reLaunch' | 'href'

export interface PageEntry {
  /** 目标页面路由（bmini 页面路由；必须逐字出现在 `src/app.config.ts` 的 `pages` 里） */
  route: string
  /** **谁发射**：把用户送到这一页的那一处代码（仓库相对全路径） */
  from: string
  /** 导航形态 */
  nav: EntryNav
  /** `from` 的跳转语句里必须出现的**目标记号**（路由字面量 / 路由常量名 / 该路由的构造函数名） */
  via: string
  /**
   * `via` **不是**路由字面量时：把「**这个记号 ⇒ 哪条路由**」钉住的那份真值（仓库相对 / bmini 相对路径均可）。
   * 守卫在那里核它出现**目标路由字面量**或**路由常量名**（`REPRINT_PAGE_ROUTE` 这类）。
   * `via` 就是字面量时留空。
   */
  viaBinding?: string
  /**
   * 导航语句**所在函数会被执行**的依据（issue #5052 验收 D3）。
   *
   * 守卫 L3b 用的是**文件内**近似判定（组件 / hook / 文件内被引用过）——
   * 跨文件调用它看不见。此时**不许让它猜，也不许放行**：在这一栏写清"谁在什么时候调用它"，
   * 并给出那处调用所在的仓库相对路径（守卫不解析这一栏，它只是**登记**：把沉默的例外变成写下来的裁定）。
   */
  reachableBy?: string
  /** 从哪个身份出发、登录态怎么衔接（给人看的一句话，守卫只核非空） */
  audience: string
}

/** tabBar 页面的可达机制（**机械豁免**的依据：`app.config.ts` 的 `tabBar.list`，不是手写名单） */
export const TABBAR_REACHABLE =
  '系统 tabBar（`app.config.ts` 的 `tabBar.list`）承载：可达性由宿主提供，不依赖任何跳转语句'

/**
 * 台账本体。
 *
 * 🔴 **只许缩短**（照 `MENU_READ_PARITY_RESIDUALS` / `PublicCodeSpaces` / `reconcile_trigger_paths_ledger.json`
 * 的范式）：登记项对应的页面若从 `app.config.ts` 消失 ⇒ 守卫判红（条目必须**活着**）。
 * 新增一个面向用户的页面 ⇒ 在这里登记「谁发射」；**没有入口的页面不留白名单**，
 * 要么补入口，要么在 `docs/` 里论证它为什么不需要（本单没有这样的页面）。
 */
export const PAGE_ENTRY_LEDGER: PageEntry[] = [
  {
    route: CUT_BATCH_PAGE_ROUTE,
    from: 'src/pages/worker/report/index.tsx',
    nav: 'redirectTo',
    via: 'cutBatchLandingUrl',
    viaBinding: 'src/utils/inbound/deepLink.ts',
    audience: '工人（微信扫加工单整单码 / 小程序内扫一扫；未登录时页内就地登录）',
  },
  {
    route: '/pages/sessions/detail/index',
    from: 'src/pages/sessions/index/index.tsx',
    nav: 'navigateTo',
    via: '/pages/sessions/detail/index',
    audience: '商家身份（会话列表点进详情；未登录时该页自身引导去商家登录）',
  },
  {
    route: '/pages/auth/login/index',
    from: 'src/utils/request.ts',
    nav: 'redirectTo',
    via: '/pages/auth/login/index',
    audience: '公开（未登录 / 401 兜底：请求层发现凭据失效即送登录页）',
  },
  {
    route: '/pages/auth/change-password/index',
    from: 'src/pages/auth/login/index.tsx',
    nav: 'redirectTo',
    via: '/pages/auth/change-password/index',
    audience: '商家身份（首次登录强制改密：登录成功后按服务端标记 redirectTo 本页）',
  },
  // 审核要求（2026-12-18，issue #10097）：协议必须可完整阅读，登录页协议链接与「我的」页
  // 都跳转到独立全文页；`via` 是 content 里的路由常量，绑定见 utils/legal.ts。
  {
    route: USER_AGREEMENT_ROUTE,
    from: 'src/pages/auth/login/index.tsx',
    nav: 'navigateTo',
    via: 'USER_AGREEMENT_ROUTE',
    viaBinding: 'src/utils/legal.ts',
    audience: '公开（登录前用户点《用户服务协议》链接阅读全文；未登录也可查看）',
  },
  {
    route: PRIVACY_POLICY_ROUTE,
    from: 'src/pages/auth/login/index.tsx',
    nav: 'navigateTo',
    via: 'PRIVACY_POLICY_ROUTE',
    viaBinding: 'src/utils/legal.ts',
    audience: '公开（登录前用户点《隐私政策》链接阅读全文；未登录也可查看）',
  },
  {
    route: WORKER_LOGIN_ROUTE,
    from: 'src/pages/worker/inbound/index.tsx',
    nav: 'navigateTo',
    via: 'WORKER_LOGIN_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（入库 / 补打页在**无工人 session** 时给的显式入口；登录成功 navigateBack 回原页再继续）',
  },
  // 🔴 issue #6635（用户 2026-10-10 逐字：「移除拍照入库和补打入库标签」）：`/w/` 报工页页头
  // 原本还登记着入库两页的跨应用 `<a>` 入口 —— 已撤（该页只留一条「裁高计算」；2026-11-05
  // issue #8683 去掉端名「（一体机）」：手持标签机也能进这页，故文案不按端分叉）。
  // **可达性不受影响**：那两页的动线由**工人工作台**承载（上面那条 `from: WORKER_HOME`）。
  // 判据 = frontend/bmini-app/tests/page-entry-reachability.test.ts 的 L5（反向钉住：`/w/`
  // 再出现这两条 ⇒ 红）+ frontend/bmini-app/report-h5/tests/worker-h5-worker-entries.test.mjs。
  {
    route: REPRINT_PAGE_ROUTE,
    from: 'src/app.tsx',
    nav: 'redirectTo',
    via: 'reprintLandingUrl',
    viaBinding: 'src/utils/inbound/deepLink.ts',
    audience:
      '公开入口 → 工人身份（扫标签上的码：`GET /i/{短码}` 302 到 `/b/?code=<短码>`，启动器把码原样交给本页；未登录时页面引导去工人登录，登录回来再消费）',
  },
  // issue #6563（用户 2026-10-08 裁定）：「我的」（商家面）原本还登记着工人三件功能的三条入口
  // （扫码报工 / 拍照入库 / 补打入库标签，issue #5747 补的）—— 三件功能已归位到工人登录后的工作台，
  // 商家面不再发射它们。**三页的可达性不受影响**：扫标签深链各有一条，
  // 台账末尾的工人工作台还有**三条**真入口（入库 / 补打 / 发货；`/w/` 页头那两条已于 2026-10-10
  // 撤除，见上面的说明；报工那条 2026-10-14 曾随页面下架 —— 2026-10-26 用户改判后由 #7812 恢复，
  // 见台账末尾的两条 `REPORT_PAGE_ROUTE` 登记）。
  {
    route: '/pages/admin/pool/index',
    from: 'src/pages/profile/index/index.tsx',
    nav: 'navigateTo',
    via: 'surface.route',
    viaBinding: 'src/utils/adminPermission.ts',
    audience: '商家身份（「我的」按服务端下发的读权限显示管理面入口，集合未知时 fail-open 照显）',
  },
  {
    route: '/pages/admin/inbound/index',
    from: 'src/pages/profile/index/index.tsx',
    nav: 'navigateTo',
    via: 'surface.route',
    viaBinding: 'src/utils/adminPermission.ts',
    audience: '商家身份（同上；权限码真值在后端 `@RequirePermission`，端侧台账是它的镜像）',
  },
  {
    route: '/pages/admin/after-sales/index',
    from: 'src/pages/profile/index/index.tsx',
    nav: 'navigateTo',
    via: 'surface.route',
    viaBinding: 'src/utils/adminPermission.ts',
    audience: '商家身份（同上）',
  },
  {
    route: '/pages/admin/piecework/index',
    from: 'src/pages/profile/index/index.tsx',
    nav: 'navigateTo',
    via: 'surface.route',
    viaBinding: 'src/utils/adminPermission.ts',
    audience: '商家身份（同上）',
  },
  {
    // issue #6567（用户 2026-10-08）：「数据」页三类待办（待排产 / 卡在哪 / 待发货）的落脚点，
    // 由报工页（工人面：扫一扫 / 手输单号 / 「去登录工人身份」）改成**加工单详情**（商家只读面）。
    // `via` 就是被跳转的那个 `url` —— link 由**服务端**拼（前端不猜对象路由，见
    // src/services/dashboardService.ts 的 productionTodoTargetUrl），路由真值在服务端那一侧（viaBinding）。
    route: '/pages/production/order-detail/index',
    from: 'src/pages/dashboard/index/index.tsx',
    nav: 'navigateTo',
    via: 'url',
    viaBinding:
      'backend/admin-api/src/main/java/com/migao/admin/service/ProductionTodoService.java',
    audience:
      '商家身份（「数据」页点待办卡片 → 加工单详情只读页；link 由服务端给，页面按无权限 / 无加工单 / 加载失败三态分开说）',
  },
  // ── issue #6467 切片 1：工人面（工人首页 + 登录页的工人入口） ──
  // 现场缺陷的根因之一是「工人身份没有落点」：工人登录后只能落商家 tabBar（问黄金策/数据/坐席/我的），
  // 而工人零商家权限 ⇒ 看见商家菜单只会 403/空页。⇒ 工人首页 + 一条直达的工人入口都要**可达**。
  {
    route: WORKER_HOME_ROUTE,
    from: 'src/pages/auth/login/index.tsx',
    nav: 'redirectTo',
    via: 'WORKER_HOME_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（登录页工人 tab 用「工号 + PIN」登录成功后 redirectTo 本页；**不**switchTab —— 工人没有商家会话，switchTab 会落到商家 tabBar）',
  },
  // 🔴 issue #6868 实现包 D1（2026-10-14，用户逐字「没有用处的页面就直接删了」）：这里原本还登记着
  // 一条**报工页**（`src/pages/production/index/index.tsx`）→ 商家登录页工人 tab 的入口 ——
  // 该页是工人报工的**第二份实现**（唯一实现 = `frontend/bmini-app/report-h5` 的 `/w/`）⇒ 已整页删除，
  // 那条登记随之删掉（台账只许缩短）。`/pages/auth/login/index` 这个**路由**本身仍有活入口
  // （请求层 401 兜底 / 首登改密 / 工人首页的「去登录工人身份」三条，见下与上面两条）。
  // 🔴 issue #8194：工人首页的「去登录工人身份」（以及「退出工人身份」）改落**工人登录页**
  // （`pages/worker/login/index`，渲染与终端 `/w/` 逐字一致的共享表单 `WorkerLoginForm`）。
  // 原「工人首页 → `/pages/auth/login/index`」那条登记随之删掉（台账只许缩短）；三角色登录页
  // 本身仍有活入口（请求层 401 兜底 / 首登改密），`?tab=worker` 直达保留兼容。
  {
    route: WORKER_LOGIN_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'WORKER_LOGIN_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页读不到当前工人 / 未登录时的「去登录工人身份」；「退出工人身份」走 redirectTo 同一页）',
  },
  // 🔴 issue #6868 实现包 D1：这里原本登记着「工人首页 → 扫码报工」（route = 已删除的
  // `PRODUCTION_PAGE_ROUTE`）—— 报工页整页下架 ⇒ 工人首页的「扫码报工」主按钮是死链，一并删除
  // （身份卡 + 入库 / 补打 / 发货三张行卡保留）。**报工面已于 #7812 回到 bmini**（路由常量
  // `REPORT_PAGE_ROUTE`），且 #7879 起它是扫码的落地面（服务端 302 → `/b/?t=`）—— 见台账末尾
  // 那**两条** `REPORT_PAGE_ROUTE` 登记（端内点击 + 扫码落地）。
  {
    route: INBOUND_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'INBOUND_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience: '工人身份（工人首页 →「拍照入库」；未登录时该页自身引导去工号 + PIN 登录）',
  },
  {
    route: REPRINT_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'REPRINT_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience: '工人身份（工人首页 →「补打入库标签」；标签贴丢 / 磨花时用）',
  },
  // issue #6761：工人工作台的**第 4** 条入口（「拍照发货」）—— #5648 的 UI 面收口。
  // 为什么必须有这一条：#5648 的后端与纯逻辑早已就绪，而**从来没有页面入口**
  // （`gh pr view 5664` §9 逐字登记为半成品）⇒ 不登记它，这一页就是一条死链（L2 未登记即红）。
  // issue #8104（用户 2026-10-29：「手机端还要增加一个库存修正的功能……允许工人对某个批次的布匹进行修正」）：
  // 工人工作台的第 5 条入口（物料组：拍照入库 / 补打之后 = 这一批实际剩多少）。**写面** = 改批次余量。
  {
    route: STOCK_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'STOCK_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「库存修正」；未登录时该页自身引导去工号 + PIN 登录，先登录再改库存）',
  },
  {
    route: SHIPMENT_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'SHIPMENT_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「拍照发货」；未登录时该页自身引导去工号 + PIN 登录，先登录再发货）',
  },
  // 🔴 2026-10-27 用户裁定（issue #7920）：「把工人菜单页面的扫码报工菜单移除掉，直接用其他 app
  // 的扫一扫功能替代」⇒ 这里原本的「工人首页 → 扫码报工」**菜单行卡**登记随入口一起删除。
  // 🔴 2026-12-17 用户改判（issue #10022）：「小程序里面要加一个扫码按钮放置到顶部常驻」——
  // 扫码**回到端内**（不是菜单行卡）；2026-12-18（#10063）形态再改为**全局悬浮「扫一扫」**
  // （全工人页显示、裁高计算页除外）。下面是它到报工页 / 补打页的两条真跳转。
  // issue #7879：**扫码的落地面** —— 纸上的码（`/s/<短码>`、加工单级 `/o/<短码>`）由服务端
  // 302 到 `/b/?t=<token>&tenant_id=&tenant_code=`，h5 启动器把 token 交给报工页。
  // 为什么必须有这一条：改前 `/b/` 上**没有任何人读 `t`** ⇒ 工人扫开自家纸上的码只会停在
  // 商家首页（与 #5052 的 `?code=` 同一种静默失败，且不会有任何东西变红）。
  {
    route: REPORT_PAGE_ROUTE,
    from: 'src/app.tsx',
    nav: 'redirectTo',
    via: 'reportLandingUrl',
    viaBinding: 'src/utils/inbound/deepLink.ts',
    audience:
      '公开入口 → 工人身份（扫纸上的码：`GET /s/{短码}` 302 到 `/b/?t=<token>`，启动器把 token 原样交给报工页；未登录时页面引导去工号 + PIN 登录，登录回来接着扫）',
  },
  // issue #10022 → #10063：全局悬浮「扫一扫」（`src/components/WorkerScanBar.tsx`）—— 扫到码后在端内落地。
  // 为什么必须有：2026-10-27 之后工人只能用微信 / 手机相机扫，微信自带扫一扫会打开 H5 浏览器页
  // （没有小程序胶囊菜单）⇒ 现在扫到 `/s/` `/o/` 报工码就 `navigateTo` 本页的 `?t=`；
  // 入库标签 `/i/` 则去补打页。两条登记都是**真跳转**（L3 静态可证）。
  {
    route: REPORT_PAGE_ROUTE,
    from: 'src/components/WorkerScanBar.tsx',
    nav: 'navigateTo',
    via: 'REPORT_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（全工人页右下角悬浮「扫一扫」，裁高计算页除外；未登录时扫到码会落到报工页的就地登录表单，登录后继续手里的码）',
  },
  {
    route: REPRINT_PAGE_ROUTE,
    from: 'src/components/WorkerScanBar.tsx',
    nav: 'navigateTo',
    via: 'REPRINT_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（悬浮「扫一扫」扫到入库标签 `/i/<短码>` ⇒ 直达补打页，参数名 `code`）',
  },
  // issue #7806 P1a：工人工作台**新增**的一条入口（「待出库单」= 全完工订单列表，只读）。
  // 为什么必须有这一条：#7764 的读面 `GET /api/worker/shipment/orders` 已上线，而 `/b/` 侧
  // **还没有任何页面消费它** ⇒ 不登记就是一条死链（L2 未登记即红）。
  // ✅ 成品出库单（50×70）预览 / 打印已接（issue #8287）；本页仍只读（不发货）。
  {
    route: SHIPMENT_ORDERS_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'SHIPMENT_ORDERS_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「待出库单」；未登录时该页自身引导去工号 + PIN 登录，先登录再看名单）',
  },
  // issue #7921：工人工作台**新增**「返工记录」入口（只读；显隐由工人档案的 `rework` 页面键决定）。
  // 为什么必须有这一条：后端 #7860 的读面与 403 准入早已上线，而 `/b/` 侧**没有页面、没有入口**
  // ⇒ 商家勾了「返工记录」，工人端什么都看不到（2026-10-27 用户真机反馈）。
  // 不登记它 = 一条死链（入口台账的 L2「未登记即红」）。
  {
    route: REWORK_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'REWORK_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「返工记录」；未登录时该页自身引导去工号 + PIN 登录，先登录再看返工名单）',
  },
  // issue #7934：工人工作台**新增**「我的计件」入口（只读钱面；显隐 = 工人档案的 `piecework` 页面键）。
  // 为什么必须有这一条：读面 `GET /api/worker/piecework` 早已上线，但它的入口此前长在**报工详情页**
  // （worker-h5 页头）里 —— 用户 2026-10-27 逐字「我的计件和发货…为什么做到报工详情页面？应该都作为
  // 工人菜单页面上的菜单」⇒ 入口搬到工人菜单页；报工页那一条同时撤除（反向钉住见
  // frontend/bmini-app/report-h5/tests/worker-h5-worker-entries.test.mjs）。
  {
    route: PIECEWORK_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'PIECEWORK_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「我的计件」；未登录时该页自身引导去工号 + PIN 登录，先登录再看到自己的计件）',
  },
  // issue #7813 P2b：三个**只读**读面从 `/w/` 搬进小程序，各一条入口（都长在工人工作台）。
  // 为什么必须登记：`/w/` 一字未动（P2c 才收口）⇒ 这三页是**新增面**，不登记就是三条死链
  // （入口台账的 L2「未登记即红」）。三页都是**读面**（不报工、不录判定），写入口仍只在报工页。
  {
    route: CUT_CALC_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'CUT_CALC_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「裁高计算」；显隐键 = 工人档案的 cut_calc。未登录时该页自身引导去工号 + PIN 登录）',
  },
  {
    route: CUT_PLAN_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'CUT_PLAN_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「精裁清单」；与「裁高计算」共用 cut_calc 键 —— 后端闭词表里没有独立键，本单零后端改动）',
  },
  {
    route: QUALITY_PAGE_ROUTE,
    from: 'src/pages/worker/home/index.tsx',
    nav: 'navigateTo',
    via: 'QUALITY_PAGE_ROUTE',
    viaBinding: 'src/utils/inbound/gaps.ts',
    audience:
      '工人身份（工人首页 →「质检记录」；显隐键 = 工人档案的 inspect，且它同时是服务端读/写准入）',
  },
]
