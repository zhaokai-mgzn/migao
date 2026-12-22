// 🔴 为什么这里**没有** `__usePrivacyCheck__`（官方《小程序隐私协议开发指南》一、功能介绍的
// 「2023.09.14 更新」逐字）：隐私相关功能原定 2023-09-15 默认启用，后延期至 **2023-10-17**；
// **该日之后，不论 app.json 里有没有配置 `__usePrivacyCheck__`，隐私相关功能都会启用**。
// 该字段当初只是「启用开关」，如今恒为开 ⇒ 写了也只是历史残留（会让后人以为它还在起作用）。
// 真正必须做的事在代码侧：`utils/privacy.ts` 注册 `onNeedPrivacyAuthorization` +
// 每个会触发隐私接口的页面渲染 `<PrivacyPopup />`（照片 / 摄像头 / 麦克风三类，见 MP 后台申报）。
export default defineAppConfig({
  // 🔴 2026-11-21（issue #8939）：小程序**不再**直连蓝牙标签机 ⇒ 原来为「蓝牙搜索」声明的
  // `permission['scope.userLocation']`（文案「用于搜索蓝牙标签打印机」）已整块删除 ——
  // 出纸载体 = 手持标签机（机身内置打印机）。小程序后台「用户隐私保护指引」里的
  // 「位置信息 / 蓝牙 / 设备信息」勾选也要同步去掉；否则声明与代码不符（反向同样是驳回理由）。
  pages: [
    'pages/chat/index/index',
    'pages/dashboard/index/index',
    'pages/sessions/index/index',
    'pages/profile/index/index',
    'pages/sessions/detail/index',
    'pages/auth/login/index',
    // 首登强制改密页（issue #5485）：管理员设的初始密码必须首登后改掉；
    // 改密端点(`POST /api/auth/password/change`)在强制改密白名单内、成功即换发新凭据
    // ⇒ 商家员工在本页自助改密，不必去电脑端
    'pages/auth/change-password/index',
    // 《用户服务协议》《隐私政策》全文页（审核要求 2026-12-18，issue #10097）：
    // 登录前由用户自主阅读并勾选同意；登录页 / 「我的」页打开这两个独立页面。
    'pages/legal/user-agreement/index',
    'pages/legal/privacy-policy/index',
    // 🔴 **小程序工人扫码报工页的起落**：2026-10-14 按 issue #6868 整页下架（当时报工唯一实现 =
    // `frontend/bmini-app/report-h5` 的 `/w/`）；2026-10-26 用户改判（#7806「手机端收口到 bmini」）后由
    // #7812 P2a 重建 —— 现登记在下面（`pages/worker/report/index`），且 #7879 起**它就是扫码的
    // 落地面**（服务端 `/s/` `/o/` 302 → `/b/?t=<token>`）。不用 web-view，见
    // `src/utils/inbound/lpapiTransport.ts` 文件头的 2026-09-29 形态裁定。
    // 商家面（tabBar / pages/admin/** / pages/production/order-detail）一个字节都没动。
    // 工人登录（issue #4733）：工号 + PIN，主路径不依赖微信；与商家登录页是两条链路
    'pages/worker/login/index',
    // 工人**首页**（issue #6467 切片 1）：纯工人设备（有工人 session、无商家会话）的落地页 ——
    // 身份卡 + 扫码报工 / 拍照入库 / 补打入库标签 + 退出工人身份。
    // 为什么不是商家 tabBar：工人零商家权限（`/api/admin/**` 拒绝集合含 `worker`），
    // 且 `Taro.switchTab` 只能落 tabBar 页 ⇒ 工人登录成功只能 redirectTo 本页。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `WORKER_HOME_ROUTE` 必须逐字等于它
    // （没登记 = 死链 ⇒ 入口台账 tests/page-entry-reachability.test.ts 与 G0 同款守卫判红）
    'pages/worker/home/index',
    // 工人**扫码报工**（issue #7812 P2a）：扫一扫 / 手输码 → 一屏（套/部位/帘种/工序/应做）→ 报工 → 回执。
    // 走 `/api/worker/production/scan[/complete]`（工人零商家权限码）；**记账口径一字未动**。
    // 为什么现在有这一页：2026-10-26 用户改判（#7806）——手机端收口到 bmini，小程序是最终形态。
    'pages/worker/report/index',
    // 整单批量裁剪（issue #10453）：`/s/b/<加工单短码>` 的落地页；不是菜单页。
    'pages/worker/cut-batch/index',
    // 工人**拍照入库**（issue #5052 P3）：拍上游标签 → 本机解码优先（0 次 LLM）→ 工人确认
    // → 过账（不可逆，二次确认）→ 出 50×80mm 标签 → 送打印（Web Bluetooth，Android / 桌面 Chrome）。
    // 走 `/api/worker/inbound/**`（工人零商家权限码，不是管理面）。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `INBOUND_PAGE_ROUTE` 必须逐字等于它
    // （守卫 tests/inbound-page-platform-gaps.test.ts 判据 G0：没登记进这里 = 死链 ⇒ 红）
    'pages/worker/inbound/index',
    // 工人**拍照补打标签**（issue #5640 功能②）：拍观星台入库标签（或手输 8 位短码）→ 看单据详情
    // → 补打一张新标签。标签贴丢 / 磨花 / 贴错时，工人不必再回电脑端管理后台。
    // 版面 / 渲染 / 打印三件与入库页**共用**（`src/utils/inbound/labelLayout|labelCanvas|labelPrint`）
    // ⇒ 只换数据源（过账回执 ⇒ 按短码读详情）。路由字面量同上：gaps.ts 的 `REPRINT_PAGE_ROUTE` 必须逐字等于它。
    'pages/worker/reprint/index',
    // 工人**拍照发货**（issue #6761，#5648 的 UI 面收口）：拍订单行 / 商品标签 → 识别候选
    // → **工人核对**（不确定的格子留空、绝不预填 0）→ 用单号经 `GET /api/worker/production/scan?token=`
    // 定位订单（拿 `order_id`）→ 生成发货单（实发明细 + 运单号，幂等键 `X-Client-Request-Id`）
    // → 实发读面（套 / 件 / 卷说人话）。
    // 走 `/api/worker/shipment/**`（工人零商家权限码，不是管理面）；**零后端改动**。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `SHIPMENT_PAGE_ROUTE` 必须逐字等于它
    // （守卫 tests/page-entry-reachability.test.ts 的 L2：没登记进这里 = 死链 ⇒ 红）
    'pages/worker/shipment/index',
    // 工人**待出库单**列表（issue #7806 P1a）：全完工订单一屏可见（订单号 / 收货人 + 电话 /
    // 地址 / 物流方式 · 公司 / N 套全完工），只读、无写入口。
    // 数据源 = `GET /api/worker/shipment/orders`（#7764 已上线：只回「多套全部完工 + 可发货状态 +
    // 作业单已完成」的单）⇒ 端侧**不筛、不补算**（半完工行照实显示 `1/3 套`）。
    // ✅ 成品出库单（50×70）预览 / 打印已接（issue #8287）；本页仍只读（不发货）。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `SHIPMENT_ORDERS_PAGE_ROUTE`
    // 必须逐字等于它（没登记 = 死链 ⇒ 入口台账 tests/page-entry-reachability.test.ts 的 L0/L2 判红）
    'pages/worker/shipment-orders/index',
    // 工人**返工记录**列表（issue #7921）：有返工报工的加工单（加工单号 / 订单号 / 返工笔数 /
    // 最近返工 / 原因 / 涉及工序），只读、无写入口。
    // 数据源 = `GET /api/worker/production/rework-orders`（#7860 上线，与 H5 `/w/rework.html`
    // 同一个端点）；工人档案页面集里没有 `rework` 键 ⇒ 服务端 403，页面给可行动提示。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `REWORK_PAGE_ROUTE`
    // 必须逐字等于它（没登记 = 死链 ⇒ 入口台账 tests/page-entry-reachability.test.ts 的 L0/L2 判红）
    'pages/worker/rework/index',
    // 工人**我的计件**（issue #7934）：合计金额 + 件数 + 逐笔（本月 / 上月切换），只读、无写入口。
    // 为什么现在有这一页：该读面 `GET /api/worker/piecework`（#6767）此前只有 H5 `/w/piecework.html`
    // 一个面，而入口长在**报工详情页的页头**里（2026-10-27 用户逐字「我的计件和发货…为什么做到报工
    // 详情页面？应该都作为工人菜单页面上的菜单」）⇒ 本页把它归位到工人菜单页。
    // 口径 = docs/design/worker-home-menu.md §6.3：金额复用服务端**同一份**聚合（端侧不求和）、
    // worker_id 只由会话头解、未定价显式列出且不计入合计（**绝不**印 0 元）。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `PIECEWORK_PAGE_ROUTE`
    // 必须逐字等于它（没登记 = 死链 ⇒ 入口台账 tests/page-entry-reachability.test.ts 的 L0/L2 判红）
    'pages/worker/piecework/index',
    // 工人**裁高计算**（issue #7813 P2b）：`/w/machine.html` 那一面搬进小程序 ——
    // 扫码 / 手输码 ⇒ 一屏（部位 / 成品高 / 命中项 / 裁高值大字）。**只读**：不写机器（2026-09-29 裁定①），
    // 也不报工（报工只在报工页；本页的「去报工」只把码交过去）。
    // 数据源 = `GET /api/worker/production/cutting-height`（与 `/w/` 同一个端点，零后端改动）。
    'pages/worker/cut-calc/index',
    // 工人**精裁清单**（issue #7813 P2b）：`/w/` 报工屏里的「精裁输出（裁多长 × 几片）」区块
    // （issue #5693）搬成一条独立读面 —— 数据 = 扫码解析响应的 `set_overview.cut_plan`（零后端改动）。
    // 🔴 旧码（多套单）必须先选套 + 部位：猜错套 = 把别的套的裁片给工人照做。
    'pages/worker/cut-plan/index',
    // 工人**质检记录**（issue #7813 P2b）：`/w/` 报工屏里的「质检记录（做工）」块搬成独立读面 ——
    // 数据源 = `GET /api/worker/quality/latest`（与 `/w/` 同一个端点，零后端改动）。
    // 准入在服务端：工人档案页面集没有 `inspect` ⇒ 403（本页给可行动提示，不冒充「没有记录」）。
    'pages/worker/quality/index',
    // 工人**库存修正**（issue #8104；用户 2026-10-29 逐字「允许工人对某个批次的布匹进行修正」）：
    // 搜批次（批次号 / 货号 / 缸号 / 入库单号）→ 看系统余量 → 填实盘米数 + 选原因 → 二次确认 → 提交。
    // 走 `/api/worker/batch-stock/**`（工人零商家权限码，不是管理面）；服务端复用按批次盘点的唯一写面。
    // 路由字面量是**单一真值**：`src/utils/inbound/gaps.ts` 的 `STOCK_PAGE_ROUTE` 必须逐字等于它
    // （守卫 tests/page-entry-reachability.test.ts 的 L2：没登记进这里 = 死链 ⇒ 红）
    'pages/worker/stock/index',
    // ── 管理面 4 项（issue #5654）：管理员离店后也要能办的事 ──
    // 🔴 2026-11-28（issue #8979）：这 4 页是**低频管理面**，已移入下方 `subPackages`
    // （主包只留每日要用的 tabBar / 工人面 / 登录态）。**路由字符串一个字节都没变**：
    // `root='pages/admin'` + `pages[i]='pool/index'` 合成 `/pages/admin/pool/index` ⇒
    // `src/utils/adminPermission.ts` 的 `ADMIN_SURFACES[].route`、入口台账、各处跳转字面量
    // 全部不动。判据（登记即可达）= `tests/admin-surfaces-guard.test.ts` 的判据 1 +
    // `tests/page-entry-reachability.test.ts` 的 L0/L2，两侧共用
    // `tests/helpers/appConfigPages.ts` 的**唯一解析口径**（主包 pages + 分包合成）。
    // 4 项都走 `/api/admin/**`（商家会话），不是工人面。
    // 加工单**详情**（商家只读面，issue #6567）：「数据」页三类待办（待排产 / 卡在哪 / 待发货）的落脚点。
    // 此前它们一律落到报工页（工人面：扫一扫 + 手输单号 + 「去登录工人身份」）⇒ 商家点一张待办卡片
    // 看到的是「请先登录工人身份」（用户 2026-10-08 反馈）。本页**纯只读**：不扫码、不报工、不发货，
    // 读 `GET /api/admin/processing-orders/{id}` + `GET /api/admin/production/orders/{id}/operations`
    // （都是 `production:view`，与 todo-overview 同码）。路由字面量是**单一真值**：
    // `backend/admin-api/src/main/java/com/migao/admin/service/ProductionTodoService.java` 里
    // `processingOrderDetailPage()` 拼的路径必须逐字等于它（入口台账 pageEntries.ts 双向钉住）。
    'pages/production/order-detail/index',
  ],
  // 分包（issue #8979）：低频管理面移出主包。Taro / 微信口径 = `pages` 是**相对 root** 的
  // 路径（不带前导斜杠、不带扩展名），合成后的路由与拆分前**逐字相同**
  // （`pages/admin` + `pool/index` = `/pages/admin/pool/index`）。
  // 为什么是这 4 页：4 页合计 ≈30KB，而主包大头是 JS 主体（vendors / taro / app），拆高频页没有收益；
  // 这 4 页是「管理员离店后才用」的低频面，拆走不改变任何动线。
  // 判据 = `deploy/scripts/bmini-assert-dist.sh` 判据 ③（主包剔除分包字节后 ≤ 2MB − 300KB 预留），
  // 已接在 `.github/workflows/bmini-app.yml` 的 `build` job（Build weapp 之后）。
  subPackages: [
    {
      root: 'pages/admin',
      pages: ['pool/index', 'inbound/index', 'after-sales/index', 'piecework/index'],
    },
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#2e3d5c',
    navigationBarTitleText: '生意管家',
    navigationBarTextStyle: 'white',
    backgroundColor: '#faf7f2',
  },
  tabBar: {
    color: '#7e6f57',
    selectedColor: '#3a4e75',
    backgroundColor: '#ffffff',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/chat/index/index',
        text: '问黄金策',
        // AI 图标统一为新机器人（issue #10116，承接桌面端 #9994）：81×81 单色形，未选灰 / 选中蓝
        iconPath: 'assets/tabbar/robot-tab.png',
        selectedIconPath: 'assets/tabbar/robot-tab-active.png',
      },
      {
        pagePath: 'pages/dashboard/index/index',
        text: '数据',
        // 看板字形（issue #5759）：此前借用 sessions 的「列表」图标，语义不符，现用新建的柱状图
        iconPath: 'assets/tabbar/dashboard.png',
        selectedIconPath: 'assets/tabbar/dashboard-active.png',
      },
      {
        pagePath: 'pages/sessions/index/index',
        text: '坐席',
        // 🔴 此前与「问黄金策」共用 chat.png（两处 img.src 的 base64 实测完全相同）⇒ 底栏两个入口长得一样；
        // 现用「列表」字形（客服坐席列表），与问黄金策的机器人图标区分开。判据 = tests/tabbar-icons.test.ts
        iconPath: 'assets/tabbar/sessions.png',
        selectedIconPath: 'assets/tabbar/sessions-active.png',
      },
      {
        pagePath: 'pages/profile/index/index',
        text: '我的',
        iconPath: 'assets/tabbar/profile.png',
        selectedIconPath: 'assets/tabbar/profile-active.png',
      },
    ],
  },
})