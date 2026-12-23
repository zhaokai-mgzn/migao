/**
 * 拍照入库页的**平台能力面台账**（issue #5052 P3；照 #5654 的范式：缺口必须登记 + **被真的接线**）
 *
 * 「声明了能力缺口却没接线」是本仓被点过名的形态（#5654 的 P9）：台账里写一句
 * 「iOS 打不了蓝牙」，而页面上**没有任何地方**把这句话显示给用户 ⇒ 用户看到的仍是
 * 「点了没反应」。故本文件与 `frontend/bmini-app/tests/inbound-page-platform-gaps.test.ts` 一起钉住三件事：
 *
 * ① **声明 == 实测**（双向）：射程内实际用到的 `Taro.*` 集合必须**逐值等于** `INBOUND_PAGE_TARO_APIS`
 *    —— 新增一处 Taro 调用而不同步声明 ⇒ 红；
 * ② **命中 #5650 清单的 API 必须有缺口文案，且文案被射程内文件引用**（登记而不接线 ⇒ 红）；
 * ③ **台账只许缩短且条目必须活着**：声明里已经没有的 API ⇒ 红（防台账变成自我复制的历史文档）。
 *
 * ## 本页的能力缺口（照实登记）
 *
 * | 能力 | h5（浏览器：安卓 / 桌面 Chrome） | weapp（微信小程序：安卓 + iOS） |
 * |---|---|---|
 * | 拍照 | `Taro.chooseImage`（taro-h5 **有真实实现**，走 `<input type=file accept=image/*>`） | 同左 |
 * | 本机解码 | `<img>` + canvas `getImageData` + `jsQR` | 需 `Taro.createOffscreenCanvas`（**h5 里是 stub**，且本机**未实测**） |
 * | 打印 | Web Bluetooth（**Android / 桌面 Chrome**；iOS 任何浏览器都不行） | **不接**（2026-11-21 用户裁定「都有手持标签机」，issue #8939 ⇒ 小程序蓝牙直连通道退役；出纸走手持标签机的机身内置打印机） |
 */
import { WEAPP_DECODE_UNAVAILABLE_HINT } from './barcodeDecode'
import { PRINT_FAILURE_HINTS, type PrintFailureReason } from './printCapability'

/** 页面路由（`src/app.config.ts` 的 pages 字面量必须逐字含它 —— 守卫判据 G0） */
export const INBOUND_PAGE_ROUTE = '/pages/worker/inbound/index'

/** 页面文件（守卫射程起点） */
export const INBOUND_PAGE_FILE = 'src/pages/worker/inbound/index.tsx'

/**
 * **补打页**路由与文件（issue #5640 功能②）—— 与入库页**同族**，共用下面这一份能力台账。
 * 两个页面都要在 `app.config.ts` 登记（没登记 = 死链，G0 一并核验）。
 */
export const REPRINT_PAGE_ROUTE = '/pages/worker/reprint/index'
export const REPRINT_PAGE_FILE = 'src/pages/worker/reprint/index.tsx'

/**
 * 射程内**声明**用到的 Taro API（实测集必须与它逐值相等，多一个 / 少一个都红）。
 * 顺序无意义（守卫按排序集合比对）。
 */
export const INBOUND_PAGE_TARO_APIS: string[] = [
  'chooseImage', // 拍照/选图（h5 有真实实现，非 stub）
  'createOffscreenCanvas', // weapp 侧取像素解码（h5 = temporarilyNotSupport 的 stub ⇒ 见下面的缺口文案）
  'getCurrentInstance', // 读**页面参数**（`router.params.code`）：h5 路由 query 与小程序深链共用这一侧
  'navigateTo', // 未登录工人 ⇒ 跳工人登录页
  'pageScrollTo', // 供应商下拉展开时滚入视口（issue #10405；h5 / weapp 均有实现）
  'showModal', // 过账前二次确认（复用 utils/adminConfirm）
  'uploadFile', // 照片上传（multipart；h5 有真实 XHR 实现）
]

/**
 * **缺口文案台账**：键 = Taro API 名，值 = 该 API 在**用不了的平台**上用户看到什么。
 *
 * 本轮只有一条：`createOffscreenCanvas` 在 h5 里是 `temporarilyNotSupport(...)` 的 stub
 * （#5650 的清单 A）。而 h5 恰好**不需要**它（h5 走 `<img>` + canvas）⇒ 文案要说清
 * 「h5 用户不受影响；小程序端解不了码时会明说并回落到服务端识别」。
 *
 * 🔴 该文案必须被**射程内文件真的引用**（守卫判据 G2）—— 只写在这里不算数。
 */
export const INBOUND_PAGE_PLATFORM_GAP_HINTS: Record<string, string> = {
  createOffscreenCanvas: `${WEAPP_DECODE_UNAVAILABLE_HINT}（h5 不受影响：h5 用 <img> + canvas 取像素解码）`,
}

/**
 * **平台能力缺口台账（Taro API 之外的那一类）** —— issue #5052 实现 PR。
 *
 * `INBOUND_PAGE_PLATFORM_GAP_HINTS` 管的是「某个 `Taro.*` 在这个平台上用不了」；
 * 这里管的是「**这条路在某个平台上根本不存在**」（不是 API 缺失，是形态差异）。
 * 本轮只有一条：**URL query 深链**（`/b/?code=<短码>`，服务端 `/i/` 302 的落点）是
 * **h5 专有形态** —— 小程序没有 URL query，深链走**页面参数**（`router.params`）。
 *
 * 🔴 照本文件的既有范式：缺口**必须有登记**（这里），且**由真的调用它的文件接线**
 * （`wiredBy` 里必须真的出现 `wiredToken`）—— 「登记而不接线」在本仓被点过名
 * （#5654 的 P9：台账里写一句，而没有任何东西把它变成用户看得见的路径）。
 */
export interface WorkerSurfacePlatformGap {
  /** 缺口键（登记名，供守卫点名） */
  key: string
  /** 给不出这条路的平台 */
  missingOn: 'weapp' | 'h5'
  /** 另一侧走什么形态（**具体路径**，不是"以后再说"） */
  fallback: string
  /** 接线处（仓库相对 bmini 根路径）—— 守卫核它真的引用了 `wiredToken` */
  wiredBy: string
  /** 接线记号：`wiredBy` 的**代码**里必须出现它（注释不算） */
  wiredToken: string
}

export const WORKER_SURFACE_PLATFORM_GAPS: WorkerSurfacePlatformGap[] = [
  {
    key: 'url-query-deeplink',
    missingOn: 'weapp',
    fallback:
      '小程序没有 URL query ⇒ 深链走**页面参数**：`Taro.getCurrentInstance().router.params.code`（与 h5 共用同一处判定与同一个下游页面 —— `src/utils/inbound/deepLink.ts` 的 `landingCodeFromParams` / `classifyLandingCode`）',
    wiredBy: 'src/pages/worker/reprint/index.tsx',
    wiredToken: 'landingCodeFromParams(',
  },
]

/** 修图/选图失败时给工人的话（页面直接渲染它，不在页面里另写一句） */
export const INBOUND_PHOTO_FAILED_HINT = '没能拿到照片（可能没授权相册/相机权限），请重试或换用手机浏览器打开。'

/** 未登录工人身份时的引导（不静默跳走：页面明说为什么） */
export const INBOUND_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再拍照入库（商家账号不能走这条路径）。'

/** 工人登录页路由（`app.config.ts` 已登记；守卫 G0 一并核验） */
export const WORKER_LOGIN_ROUTE = '/pages/worker/login/index'

/**
 * **商家登录页上的工人入口**（issue #6467 切片 1）—— `?tab=worker` 直达第三 tab。
 *
 * 「工人首页」的引导指向**这一条**（而不是独立的 `pages/worker/login/index`）：
 * 商家登录页是 H5 的主登录门（`/b/` 的常规落点），从那里进去的人不必再找第二个登录页；
 * 两条链路的**身份判定都在服务端**（工号 + PIN ⇒ 工人 session），前端只是入口不同。
 */
export const WORKER_TAB_LOGIN_ROUTE = '/pages/auth/login/index?tab=worker'

/**
 * **工人首页**路由（issue #6467 切片 1）：纯工人设备登录成功后的落地页。
 *
 * 为什么必须有它：工人零商家权限（`/api/admin/**` 的拒绝集合含 `worker`）⇒ 落进商家 tabBar
 * （问黄金策 / 数据 / 坐席 / 我的）只会看到 403 / 空页；而 `Taro.switchTab` **只能**落 tabBar 页
 * ⇒ 工人登录成功后的去向只能是 `redirectTo` 一个**非 tabBar** 的工人页。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/inbound-page-platform-gaps.test.ts` 的 G0 同款口径 +
 * `tests/page-entry-reachability.test.ts` 的 L0/L2）。
 */
export const WORKER_HOME_ROUTE = '/pages/worker/home/index'

/** 工人首页文件（守卫射程起点） */
export const WORKER_HOME_PAGE_FILE = 'src/pages/worker/home/index.tsx'

/**
 * 🔴 **报工页的起落（沿革不删，现状一句话）**：小程序报工页曾在 2026-10-14 按 issue #6868
 * 整页下架（用户逐字「没有用处的页面就直接删了」），报工的唯一实现当时收敛到
 * `frontend/bmini-app/report-h5` 的 `/w/`；2026-10-26 用户**改判**（issue #7806「手机端收口到 bmini，
 * 未来都要进入小程序」）⇒ #7812 P2a 把这一页在 bmini 里重建为 {@link REPORT_PAGE_ROUTE}。
 *
 * **#7879 起它是扫码的落地面**：纸上的码（`/s/<短码>`、加工单级的 `/o/<短码>`）由服务端 302 到
 * `/b/?t=<token>&tenant_id=&tenant_code=` ⇒ h5 启动器把 token 交给本页
 * （`src/utils/inbound/deepLink.ts` 的 `currentReportToken` / `reportLandingUrl`）。
 * `/w/` 转入**兼容期**：仍可直连，但**不再是任何 302 的目标**（退役属 #7806 的 P3）。
 * 微信内承载 H5 **不用 web-view** —— 2026-09-29 的形态裁定「一端双编译（形态 A：小程序走原生页）」，
 * 留痕 = `src/utils/inbound/lpapiTransport.ts` 文件头。
 */

/**
 * **扫码报工**页路由（issue #7812 P2a；#7879 起是扫码的落地面）—— 工人工作台的**第 1** 张行卡。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它（没登记 = 死链），
 * 且**两个**发射方都要登记进入口台账（工人首页的行卡 + h5 启动器的 `?t=` 深链）。
 */
export const REPORT_PAGE_ROUTE = '/pages/worker/report/index'
/** 整单批量裁剪页（issue #10453）：`/s/b/<加工单短码>` 微信扫码落地。 */
export const CUT_BATCH_PAGE_ROUTE = '/pages/worker/cut-batch/index'


/** 报工页文件（入口台账 `from` 要对账的落点） */
export const REPORT_PAGE_FILE = 'src/pages/worker/report/index.tsx'

/** 报工页未登录时的引导（与其它工人面同一口径）。 */
export const REPORT_WORKER_LOGIN_REQUIRED = '请先用工号 + PIN 登录工人身份，再扫码报工。'

/**
 * **拍照发货**页路由（issue #6761）—— 工人工作台的一条入口（#5648 的 UI 面收口）。
 *
 * 为什么要有它：#5648 把后端（`/api/worker/shipment/**`）与纯逻辑都落了码，
 * 而**从来没有页面入口**（`gh pr view 5664` §9 逐字登记为**半成品**）⇒ 商家端
 * `WorkerPageConfigPanel` 对商家承诺的「发货（工人拍照发货的那一面）」一直是空头支票。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L2「未登记即红」）。
 */
export const SHIPMENT_PAGE_ROUTE = '/pages/worker/shipment/index'

/** 拍照发货页文件（入口台账 `from` 要核的落点） */
export const SHIPMENT_PAGE_FILE = 'src/pages/worker/shipment/index.tsx'

/**
 * **待出库单**列表页路由（issue #7806 P1a）—— 工人工作台**新增**的一条入口（只读列表页）。
 *
 * 为什么要有它：#7764 已上线读面 `GET /api/worker/shipment/orders`（只回「多套全部完工 +
 * 可发货状态 + 作业单已完成」的订单），而 `/b/` 侧**还没有任何页面消费它** ——
 * 工人只能在 H5 `/w/`（发货页）看到这份名单，端内工作台里看不见。
 * 本页补的就是这个入口与读面消费，**只读**。
 *
 * ✅ 成品出库单（整套出库单）预览 / 50×70 打印已接（issue #8287；BLE 通道 = #7803）。
 * ⚠️ 本页**仍不发货**：成品出库的写路径仍是拍照发货 / PC 发货（不新增第二条写路径）。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L0/L2）。
 */
export const SHIPMENT_ORDERS_PAGE_ROUTE = '/pages/worker/shipment-orders/index'

/** 待出库单页文件（入口台账 `from` 要核的落点） */
export const SHIPMENT_ORDERS_PAGE_FILE = 'src/pages/worker/shipment-orders/index.tsx'

/**
 * **返工记录**列表页路由（issue #7921）—— 工人工作台的一条入口（只读列表页）。
 *
 * 为什么要有它：后端 #7860 早已给出 `GET /api/worker/production/rework-orders`
 * （工人档案勾了「返工记录」才 200，否则 403），H5 `/w/rework.html` 也在消费它；
 * 而 `/b/` 工人工作台**没有入口、也没有页面** ⇒ 商家在工人档案里勾了「返工记录」，
 * 工人端**看不到任何东西**（2026-10-27 用户真机反馈，issue #7921）。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L0/L2）。
 */
export const REWORK_PAGE_ROUTE = '/pages/worker/rework/index'

/** 返工记录页文件（入口台账 `from` 要核的落点） */
export const REWORK_PAGE_FILE = 'src/pages/worker/rework/index.tsx'

/** 待出库单页未登录时的引导（与其它工人面同一口径，但说清本页是「看待出库单」） */
export const SHIPMENT_ORDERS_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再查看待出库单（商家账号不能走这条路径）。'

/** 拍照发货页未登录时的引导（与入库页同一口径，但说清本页是"发货"） */
export const SHIPMENT_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再拍照发货（商家账号不能走这条路径）。'

/** 工人首页未登录工人身份时的引导（与入库页同一口径，说清本页是「工人功能」） */
export const WORKER_HOME_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再使用工人功能（商家账号不能走这条路径）。'

/**
 * **报工页未登录引导**（issue #7812 P2a 重建；见上面的沿革）。
 *
 * 历史沿革：2026-10-14（#6868 实现包 D1）页面下架时，这里的 `PRODUCTION_WORKER_LOGIN_REQUIRED`
 * 一度失去消费点；页面回来后同一份口径以 {@link REPORT_WORKER_LOGIN_REQUIRED} 回归
 * （'请先用工号 + PIN 登录工人身份，再扫码报工。'）。其余工人面各有一份同口径文案：
 * `WORKER_HOME_LOGIN_REQUIRED`（工人首页）/ `INBOUND_WORKER_LOGIN_REQUIRED`（拍照入库）/
 * `SHIPMENT_WORKER_LOGIN_REQUIRED`（拍照发货），判据 = `frontend/bmini-app/tests/worker-surface-ledger.test.ts`。
 */

/** 补打页未登录时的引导（与入库页同一口径，但说清本页是"补打"） */
export const REPRINT_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再拍照补打标签（商家账号不能走这条路径）。'

/**
 * **我的计件**页路由（issue #7934）—— 工人菜单页的一条行卡（只读钱面）。
 *
 * 为什么要有它：`GET /api/worker/piecework?month=YYYY-MM`（#6767 上线，口径 =
 * docs/design/worker-home-menu.md §6.3）此前**只有 H5 `/w/piecework.html` 一个面**，而该入口长在
 * 报工详情页的页头里（用户 2026-10-27 逐字「我的计件和发货…为什么做到报工详情页面？应该都作为工人
 * 菜单页面上的菜单」）⇒ 本页把它归位到工人菜单页，端内（小程序）可直达。
 *
 * 🔴 本页**只读**、**不求和**：金额全部来自服务端同一份聚合（`ProductionService.aggregate`，
 * 与商家端计件报表 / H5 那页共用）；请求里**只**带 `month`，`worker_id` 只由服务端从
 * `X-Worker-Session-Id` 解出（涉钱面：工资归属不能由前端自称）。
 *
 * 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L0/L2）。
 */
export const PIECEWORK_PAGE_ROUTE = '/pages/worker/piecework/index'

/** 我的计件页文件（入口台账 `from` 要核的落点） */
export const PIECEWORK_PAGE_FILE = 'src/pages/worker/piecework/index.tsx'

/**
 * **库存修正**页路由（issue #8104；用户 2026-10-29 逐字
 * 「手机端还要增加一个库存修正的功能，apk程序也要同步增加这个功能，允许工人对某个批次的布匹进行修正」）。
 *
 * 工人发现某批布实际剩余与系统不符时，在手机上按批次改成实测米数（写面 =
 * `POST /api/worker/batch-stock/correction`，复用按批次盘点的唯一写面）。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L2「未登记即红」）。
 */
export const STOCK_PAGE_ROUTE = '/pages/worker/stock/index'

/** 库存修正页文件（入口台账 `from` 要核的落点） */
export const STOCK_PAGE_FILE = 'src/pages/worker/stock/index.tsx'

/** 库存修正页未登录时的引导（与入库 / 发货页同一口径，说清本页是「改库存」） */
export const STOCK_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再修正批次库存（商家账号不能走这条路径）。'

/**
 * **裁高计算**页路由（issue #7813 P2b）：`/w/machine.html` 那一面搬进小程序后的落点。
 *
 * 数据源 = `GET /api/worker/production/cutting-height`（与 `/w/` 机台屏同一个端点，
 * 计算复用商家端 `CuttingHeightConfigService#preview`）⇒ **零后端改动**、端侧不重算。
 *
 * 🔴 路由字面量是**单一真值**：`src/app.config.ts` 的 pages 必须逐字含它
 * （没登记 = 死链；守卫 = `tests/page-entry-reachability.test.ts` 的 L0/L2）。
 */
export const CUT_CALC_PAGE_ROUTE = '/pages/worker/cut-calc/index'

/**
 * 机台页（裁高计算 · 机台模式）相对路径（issue #10431）。
 *
 * 终端壳里首页「裁高计算」必须进这一页：扫码枪（HID 键盘楔）的 `keydown` 监听、裁高机串口下发、
 * 扫码自动报工都在这一页；小程序只读页 `CUT_CALC_PAGE_ROUTE` 没有这些能力。
 * 相对路径（`./report/machine.html`）在 `/b/`（线上）与 `/`（本地 dist）下都解析到同一份静态页。
 */
export const CUT_CALC_MACHINE_HREF = './report/machine.html'

/** 裁高计算页文件（入口台账 `from` 要核的落点） */
export const CUT_CALC_PAGE_FILE = 'src/pages/worker/cut-calc/index.tsx'

/** 裁高计算页未登录时的引导（说清本页是「看数」，不是记账） */
export const CUT_CALC_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再看这一樘的裁高（商家账号不能走这条路径）。'

/**
 * **精裁清单**页路由（issue #7813 P2b）：`/w/` 报工屏里的「精裁输出（裁多长 × 几片）」区块
 * （issue #5693）搬进小程序后成了一条**独立读面**。
 *
 * 数据 = 扫码解析响应的 `set_overview.cut_plan`（后端唯一实现 `ProcessingSetReadService`，
 * 与商家端加工单详情**同一份**）⇒ **零后端改动**、端侧不算法。
 */
export const CUT_PLAN_PAGE_ROUTE = '/pages/worker/cut-plan/index'

/** 精裁清单页文件（入口台账 `from` 要核的落点） */
export const CUT_PLAN_PAGE_FILE = 'src/pages/worker/cut-plan/index.tsx'

/** 精裁清单页未登录时的引导 */
export const CUT_PLAN_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再看这一套的裁片（商家账号不能走这条路径）。'

/**
 * **质检记录**页路由（issue #7813 P2b）：`/w/` 报工屏里的「质检记录（做工）」块搬进小程序后
 * 成了一条**独立读面**（与 `/w/` 同一个读面 `GET /api/worker/quality/latest`）。
 *
 * 🔴 准入在服务端：工人档案的页面集里没有 `inspect` ⇒ 403（`WorkerQualityController.requireInspector`）；
 * 本页据此给可行动提示，**不**把 403 渲染成「没有质检记录」。
 */
export const QUALITY_PAGE_ROUTE = '/pages/worker/quality/index'

/** 质检记录页文件（入口台账 `from` 要核的落点） */
export const QUALITY_PAGE_FILE = 'src/pages/worker/quality/index.tsx'

/** 质检记录页未登录时的引导 */
export const QUALITY_WORKER_LOGIN_REQUIRED =
  '请先用工号 + PIN 登录工人身份，再看这一件的质检记录（商家账号不能走这条路径）。'

/**
 * 守卫射程：**工人标签面**（入库页 + 补打页）+ 它们依赖的入库模块
 * （服务 / 门禁 / 解码 / 打印 / 共用件 / 确认框）。
 *
 * 🔴 两个页面**共用一份**声明集：新增一处 `Taro.*` 调用而不同步声明 ⇒ 红（判据 G1）。
 * 「同族页面各写一套台账」本身就是分叉的开始 ⇒ 台账只有这一份。
 */
export const INBOUND_PAGE_SCOPE_FILES: string[] = [
  INBOUND_PAGE_FILE,
  REPRINT_PAGE_FILE,
  'src/utils/inbound/deepLink.ts',
  'src/utils/inbound/codeSpace.ts',
  'src/utils/inbound/reprintFlow.ts',
  'src/utils/inbound/labelPageKit.ts',
  'src/services/workerInboundService.ts',
  'src/utils/inbound/truth.ts',
  'src/utils/inbound/shortCode.ts',
  'src/utils/inbound/labelLayout.ts',
  'src/utils/inbound/labelCanvas.ts',
  'src/utils/inbound/barcodeDecode.ts',
  'src/utils/inbound/recognizeFlow.ts',
  'src/utils/inbound/recognizeGate.ts',
  'src/utils/inbound/printCapability.ts',
  'src/utils/inbound/labelPrint.ts',
  'src/utils/inbound/lpapiTransport.ts',
  'src/utils/adminConfirm.ts',
]

/**
 * 本页**必须显式呈现**的打印能力缺口（键 = `PrintFailureReason`，值 = 引用它的射程文件）。
 *
 * 判据 G5：每一条都必须在射程内**被引用**（页面或它调用的模块真的会把它显示出来），
 * 且文案两两不同（合并成一句通用文案 ⇒ 红）。
 */
export const INBOUND_PRINT_GAP_WIRING: { reason: PrintFailureReason; wiredBy: string }[] = [
  // 2026-11-21（issue #8939）：小程序不再直连蓝牙标签机 ⇒ 它的出口是「去用手持标签机」，
  // 与 `not-h5`（换浏览器）**不是**同一条，故单列。
  { reason: 'weapp-no-printer', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'not-h5', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'insecure-context', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'no-bluetooth-api', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'wechat-webview', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'ios-unsupported', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'sdk-unavailable', wiredBy: 'src/utils/inbound/lpapiTransport.ts' },
  { reason: 'user-cancelled', wiredBy: 'src/utils/inbound/labelPrint.ts' },
  { reason: 'device-unsupported', wiredBy: 'src/utils/inbound/labelPrint.ts' },
  { reason: 'connect-failed', wiredBy: 'src/utils/inbound/labelPrint.ts' },
  { reason: 'print-failed', wiredBy: 'src/utils/inbound/labelPrint.ts' },
  { reason: 'render-failed', wiredBy: 'src/utils/inbound/labelPrint.ts' },
  // issue #8310：终端壳**能力在原生侧**（`PrinterLink.mode()`），两条都是页面动手前就要说的话
  // （一条确知没打印机、一条判不了）—— 由能力探测本体给出（`printCapability.ts`）。
  { reason: 'terminal-printer-unavailable', wiredBy: 'src/utils/inbound/printCapability.ts' },
  { reason: 'terminal-print-unknown', wiredBy: 'src/utils/inbound/printCapability.ts' },
]

/** 供页面/判据读取（不复制文案，只转发键集） */
export function printGapReasons(): PrintFailureReason[] {
  return Object.keys(PRINT_FAILURE_HINTS) as PrintFailureReason[]
}
