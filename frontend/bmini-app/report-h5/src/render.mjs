// case_ids: PG-018, BM-006, DF-017, BM-025
//
// 工人端 H5 报工页 —— 状态机 + 一屏渲染（设计 #4716 §4.2 两断点 / §5.1 一屏 / §1.5 旧码降级）。
//
// 为什么把状态机与渲染分开：**报工按钮的出现条件**是本单最危险的一处
// （错了就把进度/钱记到错的套/错的人头上）。判据放在纯函数里 ⇒ 可被 `node --test` 直接钉住，
// 不需要 DOM、不需要浏览器（最少代码阶梯：原生特性优先，不引 jsdom/happy-dom）。
//
// 🔴 四条硬约束（每条都有对应断言）：
//   ① 旧码（`granularity:"order"`）⇒ **进 select 态，绝不默认取第 1 套**；
//   ② 工序未确定（`operation == null`）⇒ **不得出现报工按钮**（防呆⑤）；
//   ③ 未登录（`worker == null`）⇒ **不得出现报工按钮**（未登录不能报工）；
//   ④ 报工回执（`scan/complete`）⇒ 屏上只认回执给的「下一道 / 本套已完成」（#4792），
//      前端**不**自己猜下一道工序（猜错 = 把下一笔计件记到错的工序上）。
//
// 工序显示名走**唯一**口径（issue #4963）：`src/shared/operation-display.mjs` 的
// `operationDisplayName` —— 本文件此前自拼 `${logical_name} · ${position ?? 部位}`，与
// admin-web 的 `frontend/admin-web/src/lib/operation-display.ts` 在「缺 logical_name」
// 「键值带空白」「全缺」三种输入下渲染不同（各拼一份必然漂移，而漂移的那一份不会变红）。
//
// 🔴 issue #6306：该模块原先住在**仓根** `frontend/shared/`（发布集之外）⇒ 线上这个相对
// 说明符解析成 `/shared/operation-display.mjs` —— 它**没随发布落地**，被 nginx 的 SPA 兜底
// 接成 `200 text/html` ⇒ 浏览器按 HTML 规范拒绝执行 module script ⇒ 工人端整页白屏
// （真浏览器读数 `bodyText=""` / `rootChildren=0`）。修法 = **树内迁移**（模块搬进
// `src/shared/`）：说明符落在发布集 `src/**` 内，发布与 `location /w/` 的 JS MIME 自动覆盖，
// 无需改 nginx、无需放宽发布腿红线。
import { operationDisplayName } from './shared/operation-display.mjs'
// 时间展示的单一真值（issue #10439）：带时区时间戳换算到业务时区 Asia/Shanghai。
import { businessDateTimeText } from './business-time.mjs'
// 本部位生产信息（母单 #6901）的标签 / 单位 / 格式化走**唯一一份**（`position-spec.mjs`）——
// 与机台屏（`machine.mjs`）共用；本文件**不**再写第二份标签表（那正是本单要治的形态）。
import { specRows } from './position-spec.mjs'
// 成品入库标签底部居中的二维码（内容 = 服务端 label.qr_value，与水洗唛同码）。
import { qrSvg } from './qr.mjs'

/** 初始态：未登录。 */
export function initialState() {
  return {
    mode: 'login',
    worker: null,
    view: null,
    selection: { setId: null, orderItemId: null },
    notice: null,
    error: null,
    // 首屏读「当前工人」失败（非会话过期）：本地 session 保留，给可重试面，绝不静默登出。
    bootError: null,
    // 报工 in-flight（issue #6667 第 4 条，**涉计件正确性**）：置真期间【开工】禁用 + 说「提交中」，
    // 且装配层的 handler 直接 return —— 车间戴手套连点两下不再变成两笔提交。
    reporting: false,
    // 登录在飞（issue #10604 W15）：点【登录】后按钮禁用 + 「登录中…」，结束复位（与报工 in-flight 闸同口径）
    loginSubmitting: false,
    // 租户口径（issue #6564）：企业编码 —— 初值来自 URL 的 `?tenant_code=`（短链 302 带上），
    // 仍是普通可编辑输入框（打印的码可能没带、也可能看错）
    enterpriseCode: '',
    // issue #10314：登录失败后不要清掉工人刚输入的企业编码 / 工号（PIN 仍清空）
    loginWorkerNo: '',
    // 工人端页面权限（V141 母单 #5161）：`null` = **还没读到**（fail-open 的初值，见 `effectivePages`）
    pages: null,
    pagesUnread: false,
    // 本机能力（**第三轴**，issue #8609）：装配层把壳注入的 `window.migaoTerminal` **原样**放这里。
    // `null` = 没有壳 / 桥没接上 ⇒ `terminalCapabilities` 一律当「没有该能力」（fail-closed）。
    terminal: null,
    // 桌面端「企业员工登录 → 生意管家商家后台」入口 URL（issue #10010）：装配层按 OS + location 派生；
    // 空串 = 不渲染（Android / iOS 移动端不显示，移动终端不需要这个功能）。
    employeeLoginUrl: '',
    // 质检（issue #7162 / #7973）：最新判定 + 记录列表（`records`）/ 读取中 / 读失败；
    // qualityForm = 展开中的录入表单（`recheck=true` = 从「待复检」里点的【复检仍有问题】）
    quality: null,
    qualityForm: null,
    // 裁剪报工确认批次（issue #7647）：`null` = 工人还没动过输入框（⇒ 用服务端预填的派工批次）；
    // 字符串 = 工人当前输入的原样值。只对 `batch_required` 为真的屏有意义（其余屏一个字节都不看）。
    batchNo: null,
    // 成品入库块（issue #7845）：服务端给的 `finished_inbound`（入库单号 / 仓位 / 标签 / 质检结论）；
    // `null` = 这张码还没入库 / 不是打包工序 ⇒ 整块卡片不渲染（不摆空壳）。
    finishedInbound: null,
    // 成品入库失败原因（issue #10365）：报工已成功但入库没生成时，工人屏上要说清
    finishedInboundError: null,
    // 报返工（issue #7860 / #7973）：`reworkForm` = 展开中的表单；**记录本身在 `view.rework_records`**
    // （服务端下发 ⇒ 重扫 / 刷新 / 换设备都还在）。一次性回执已撤：它一刷新就消失，正是用户问的
    // 「报返工的操作记录没有体现在扫码页面上」。
    reworkForm: null,
  }
}

// ════════════════════════════════════════════════════════════════════════════════
// 工人端页面开关（V141，母单 #5161）—— `GET /api/worker/me` 的 `pages` 的**唯一**消费处。
//
// 它回答「本机这个工人能走到哪几页」。**默认不是权限**（准入仍在服务端 `/api/worker/**`）——
// 🔴 唯一例外：`inspect`（质检）同时是服务端写准入（`/api/worker/quality/**` 会校验它，issue #7162）。
// 与后端 `com.migao.admin.worker.WorkerPages` 的闭词表**逐字同名**（改一边 ⇒ 判据红）：
//   · `report`    —— 报工主流程（本页，`/w/`）
//   · `piecework` —— 我的计件（**含金额**；`/w/piecework.html`，issue #6767）
//   · `order`     —— 订单页（⚠️ `/w/` **暂无对应面**：`render.mjs` 里没有订单 UI 入口
//                    ⇒ 本包**不为它造 UI**，只登记「键存在、`/w/` 暂无对应面」；
//                    将来 `/w/` 长出订单面时，在这里按 `effectivePages().has(PAGE_ORDER)` 门控）
//   · `cut_calc`  —— 裁高计算（一体机那台屏的页面，`/w/machine.html` 的入口链接）
//   · `shipment`  —— 发货页（⚠️ 同上：`/w/` 暂无对应面 ⇒ 不造 UI；准入面
//                    `/api/worker/shipment/**` 已在后端，缺的只是入口）
//   · `inspect`   —— 质检（issue #7162）：扫水洗唛后在本页出现质检区块，可录判定、生成质检单。
//                    🔴 与其它页**语义不同**：它同时是服务端**写准入**（`/api/worker/quality/**`
//                    会校验工人档案的页面集里有它），且**不在** `DEFAULT_PAGES` 里（逐人开）。
// ════════════════════════════════════════════════════════════════════════════════

/** 页面键：报工主流程（本页）。 */
export const PAGE_REPORT = 'report'

/** 页面键：我的计件（`/w/piecework.html`；含金额，issue #6767）。 */
export const PAGE_PIECEWORK = 'piecework'

/** 页面键：裁高计算（一体机那台屏，`/w/machine.html`）。 */
export const PAGE_CUT_CALC = 'cut_calc'

/** 页面键：订单页 —— **`/w/` 暂无对应面**（登记，不造 UI）。 */
export const PAGE_ORDER = 'order'

/**
 * 页面键：**待出库单**（`/w/shipment.html`，issue #7761 / #7814）。
 *
 * <p>与 {@link PAGE_SHIPMENT}（发货 = 拍照发货，写面）是**两个能力**：本键管「车间今天能发哪些单、
 * 贴哪张标签」（读面）。商家后台「设置工人端菜单」按这个键勾选（issue #7814）。</p>
 *
 * <p>2026-10-25 之前这里写着「`/w/` 暂无对应面（登记，不造 UI）」—— 那个缺口已经补上：
 * 后端 `/api/worker/shipment/**` 早在 #5648 就齐了，缺的一直只是入口与页面。</p>
 */
export const PAGE_SHIPMENT = 'shipment'

/** 页面键：待出库单（名单 + 成品出库单；与 {@link PAGE_SHIPMENT} 写面分开，issue #7814）。 */
export const PAGE_TO_SHIP = 'to_ship'

/**
 * 页面键：质检（issue #7162）—— 扫水洗唛后录判定、生成质检单。
 *
 * 🔴 **不在** `DEFAULT_PAGES` 里（逐人开）；且后端把它当 `/api/worker/quality/**` 的写准入。
 */
export const PAGE_INSPECT = 'inspect'

/**
 * 页面键：**库存修正**（issue #8104；用户 2026-10-29 逐字
 * 「手机端还要增加一个库存修正的功能，apk程序也要同步增加这个功能，允许工人对某个批次的布匹进行修正」）。
 *
 * 🔴 本键在 `/w/` 侧**没有对应面**：工人端新面一律落 bmini（2026-10-26 方向裁定，issue #7806），
 * 本键登记在这里只为让「闭词表镜像」与后端 `WorkerPages.STOCK` 逐字相同（该镜像是
 * `frontend/bmini-app/report-h5/tests/worker-h5-pages.test.mjs` 逐值核对的冻结契约）。
 */
export const PAGE_STOCK = 'stock'

/**
 * 页面键：**返工记录**（issue #7860）—— `/w/rework.html`：有返工报工的加工单列表。
 *
 * 🔴 与 `inspect` 的差别：它只是**读面可见性**（用户 2026-10-26 裁定「在工人档案中设置过可见权限的
 * 工人」）；**报返工的写准入 = 有效工人 session**（任一工序工人都能报，不看这个键）。
 * 后端同名键 = `WorkerPages.REWORK`（`ALL` 含它、`defaultPages()` 不含）。
 */
export const PAGE_REWORK = 'rework'

/**
 * 页面键：**拍照入库** / **补打入库标签**（issue #8337）—— 手机端（`/b/`）的两张物料页。
 *
 * 🔴 `/w/` **没有**这两个面（2026-10-10 用户裁定「移除拍照入库和补打入库标签」，issue #6635 已把
 * 入口移出 `/w/`）⇒ 本文件只镜像**闭词表 + 默认集合**（后端 `WorkerPages.ALL` / `defaultPages()`），
 * 不据此渲染任何入口。镜像的唯一防线是 `tests/worker-h5-pages.test.mjs` 的逐值比对。
 */
export const PAGE_INBOUND = 'inbound'
export const PAGE_REPRINT = 'reprint'

/**
 * 默认页面集合 = 后端 `WorkerPages.defaultPages()` 的**逐字镜像**（缺行 ⇒ 默认全开）。
 *
 * ⚠️ 这是**第二份**默认值（真值在后端；前端不可能 import Java）⇒ 唯一防线是判据：
 * `tests/worker-h5-pages.test.mjs` 逐值比对**全部**键 + 顺序，改一边不改另一边 ⇒ 红。
 */
export const DEFAULT_PAGES = [
  PAGE_REPORT,
  PAGE_PIECEWORK,
  PAGE_ORDER,
  PAGE_CUT_CALC,
  PAGE_SHIPMENT,
  PAGE_TO_SHIP,
  // issue #8104：`stock`（库存修正）默认开（操作工具，与 shipment 同档）—— 与后端
  // `WorkerPages.defaultPages()` 逐值相同；本页没有对应面（新面在 bmini），仅镜像闭词表与默认集合。
  PAGE_STOCK,
  // issue #8337：`inbound` / `reprint` 进了后端闭词表**且**默认集合（此前它们无键、恒显示
  // ⇒ 只加键不加默认会让「未收窄」的存量工人在升级那一刻丢掉这两个入口）。`/w/` 同样没有面。
  PAGE_INBOUND,
  PAGE_REPRINT,
]

// ════════════════════════════════════════════════════════════════════════════════
// **第三轴：本机能力**（`window.migaoTerminal.capabilities`，issue #8609 B 包）—— 壳注入、页面只读。
//
// 为什么需要这一轴：**同一个 apk** 装在**安卓一体机**和**手持标签机**上（issue #8609 裁定 ③），
// 而两者的菜单必须不同 —— 手持机没有裁高机链路、一体机没有标签机。**按工人账号拆菜单不行**
// （同一工人今天一体机、明天手持机 ⇒ 写进账号 = 运维灾难，裁定「有意不做」），
// 所以差异只能来自**本机**。菜单 = `worker_pages` ∩ 租户页面开关 ∩ 本机能力（三轴与），
// 前两轴见 `effectivePages`（本文件**不**再写第二份），第三轴 = 本节的 `terminalCapabilities`。
//
// 🔴 **缺省 = fail-closed**：`undefined` / 整块桥缺失 / 缺键 / 非对象 / 空串 ⇒ 一律当
//    「**没有该能力**」（入口**不渲染**，不是点了再报错）。**绝不默认全开。**
//    （对照：第一轴 `pages` 的缺省是 **fail-open**，见 `effectivePages` —— 两者**故意不同**：
//      `pages` 读不到 = 服务端的可见性开关丢了（挡的是活）；capabilities 读不到 = 本机桥没接上
//      （这台机器上到底有没有那台机器），而报工本来就还能用 ⇒ 藏一个入口，不挡活。）
//
// 唯一合法来源 = `state.terminal`：装配层（`frontend/bmini-app/report-h5/src/app.mjs`）从
//   `window.migaoTerminal` 读**一次**放进 state。**本文件是纯函数层，不碰任何全局**
//   （元守卫 = `tests/worker-h5-8609-capabilities.test.mjs` 的「桥只在装配层碰一次」）。
//
// 能力表的**完整契约**（壳侧 = A 包，issue #8609）：
//   `scan.hid` / `scan.camera` / `cut.link` / `print.label` / `update.channel`
// 本页只消费**与页面显隐有关**的两条；另外三条本页没有对应面 ⇒ **不读**
// （读了不用 = 假轴：判据会绿，而屏幕上什么都没变）。
// ════════════════════════════════════════════════════════════════════════════════

/** 能力键：裁高机链路（`serial:<port>` / `tcp:<host:port>`；`null` = 本机没有裁高机）。 */
export const CAP_CUT_LINK = 'cut.link'

/**
 * 能力键：标签机（**值为非空字符串 = 本机能打**；`null` = 本机没有标签机）。
 *
 * 🔴 **不要把取值写成白名单**（2026-11-05，终端仓 #59 交付后同步）：标签机的取值是**端的能力证明**，
 * 不是枚举：`ble`（蓝牙打印机）/ `builtin`（商米内置打印服务，Android 手持机就是这个）/ 将来还可能是别的。
 * 判定只认「**非空字符串**」⇒ 写 `=== 'ble'` 会让「明明能打」的手持机**入口消失**，
 * 而旧测试只喂 `ble` ⇒ **全绿**（已加 `builtin` / `serial:/dev/ttyS1` 对照组堵这个盲区，
 * 见 `worker-h5-8609-capabilities.test.mjs` 的「能力值形态」一档）。
 */
export const CAP_PRINT_LABEL = 'print.label'

/** 桥三态：**没有桥**（普通浏览器 / 没有壳）⇒ 真没有这些硬件。 */
export const CAP_STATE_ABSENT = 'absent'

/** 桥三态：**有桥、但没有能力表**（迁移期：线上 1.0.2 旧壳，桥只有 `post`）⇒ 未知。 */
export const CAP_STATE_UNKNOWN = 'unknown'

/** 桥三态：**有能力表**（A 包起）⇒ 逐键判定（缺键 = 没有该能力）。 */
export const CAP_STATE_PRESENT = 'present'

/**
 * 本机能力（**唯一读取处**）—— 三态，缺省 fail-closed。
 *
 * 🔴 **三态各不相同**（压成两态就会出事，两个方向都踩过）：
 *   ① `absent`（`window.migaoTerminal` 整块缺失 = 普通浏览器 / 没有壳）：**真没有**串口/蓝牙 ⇒ 两条都隐藏；
 *   ② `unknown`（**桥在场但没有 `capabilities`** = 线上 1.0.2 旧壳，桥只有 `post`：证据 =
 *      `frontend/bmini-app/tests/inbound-print-channel.test.ts` 的「终端桥」夹具与
 *      `probePrintCapability({ terminalBridge: true })`）：**「未知」≠「没有」** ⇒ **不隐藏**
 *      （迁移期口径，见下「移除条件」）；
 *   ③ `present`（`capabilities` 是对象 = A 包起）：逐键判定，**缺键 / 空串 / 非字符串 ⇒ 没有该能力**。
 *
 * 🔴 **迁移期口径的移除条件**（这条分支不许永久留着）：
 *   旧壳 1.0.2 的桥 = `{ post }`、没有 `capabilities` ⇒ 若把 `unknown` 并入 `absent`，
 *   线上**一体机的「裁高计算」入口与手持机的「打印入库标签」会在真实工人手上消失**（用户可见退化，
 *   且没有任何东西会把它算成回归 —— 屏上就是少了个入口）。**移除条件 = A 包（终端仓能力桥）
 *   全量到达设备之后**：把 `CAP_STATE_UNKNOWN` 并入 `CAP_STATE_ABSENT`（同一个分支里一起隐藏），
 *   并同批把 `tests/worker-h5-8609-capabilities.test.mjs` 的 `判据 ①′` 从「两条都在」改成「两条都隐藏」。
 *
 * @param {object} state 页面状态（`state.terminal` = 壳注入的 `window.migaoTerminal`，可缺）
 * @returns {{state: string, cut: string|null, print: string|null}} 值 = 能力凭据（串）；`null` = 没有该能力
 */
export function terminalCapabilities(state) {
  const bridge = (state == null ? void 0 : state.terminal)
  if (!bridge || typeof bridge !== 'object' || Array.isArray(bridge)) {
    return { state: CAP_STATE_ABSENT, cut: null, print: null }
  }
  const table = bridge.capabilities
  if (!table || typeof table !== 'object' || Array.isArray(table)) {
    // 桥在、能力表**不合法地缺席** ⇒ 未知（迁移期旧壳）。**不从别的键去猜**能力：
    // 猜错就是页面替壳做决定，而壳才是能力的唯一真值源。
    return { state: CAP_STATE_UNKNOWN, cut: null, print: null }
  }
  // 只认**非空字符串**：`true` / `1` / `{}` 这类"像是开了"的值一律当没开
  //（能力值本身就是凭据：`serial:COM3` / `ble` —— 布尔真值不携带"连哪台机器"这件事）
  const read = (key) => {
    const v = table[key]
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
  }
  return { state: CAP_STATE_PRESENT, cut: read(CAP_CUT_LINK), print: read(CAP_PRINT_LABEL) }
}

/**
 * 该硬件入口**要不要渲染**（三态的**唯一**出口 —— 两个入口都只能问它，不许各自写一遍判定）。
 *
 * @param {{state: string}} caps {@link terminalCapabilities} 的返回值
 * @param {'cut'|'print'} axis 能力轴
 * @returns {boolean} `true` = 渲染该入口
 */
export function capabilityShown(caps, axis) {
  if ((caps == null ? void 0 : caps.state) === CAP_STATE_UNKNOWN) return true // 迁移期：未知 ≠ 没有（移除条件见 terminalCapabilities）
  const v = (caps == null ? void 0 : caps[axis])
  // `trim()` 必须与 `terminalCapabilities` 的 `read()` **同一口径**（2026-11-05 判据咬出来的）：
  // 那里 trim 后判空就把 `'   '` 规范成 null，这里若只判 `!== ''` ⇒ 同一个值在两条路径上结论相反。
  return typeof v === 'string' && v.trim() !== ''
}

/** 裁高计算入口（同源静态页；`/w/` 与 `/w/machine.html` 同一静态根 ⇒ 相对路径、不写死域名）。
 *  文案 = 「裁高计算」（2026-10-10 用户裁定：改前的「机台模式」只有内部人懂，issue #6635）。
 *  🔴 2026-11-05（issue #8683）：**去掉端名「（一体机）」** —— 手持标签机现在也能进这页（终端仓 #56 / #57），
 *  同一个入口两端都在用，写端名就是**错误陈述**；不按端分叉（不引入第二套 UI 分支）。
 *  类级判据 = frontend/bmini-app/report-h5/tests/worker-h5-no-device-name-copy.test.mjs（入口 / 屏头文案出现端名 ⇒ 红）。 */
export const MACHINE_ENTRY_HREF = './machine.html'

// 🔴 这里原本还有两条入口常量（`./piecework.html` / `./shipment.html`）——**已删**（issue #7934，
// 2026-10-27 用户逐字「我的计件和发货…为什么做到报工详情页面？应该都作为工人菜单页面上的菜单，
// 工人页面有拍照发货了，可以把报工详情页面的发货功能移除掉」）。两条入口改由**工人菜单页**承载：
// 「我的计件」= bmini `pages/worker/piecework/index`；「发货」= bmini `pages/worker/shipment/index`
// （工人菜单页本来就有「拍照发货」行卡 ⇒ 本页那条是重复入口）。
// 两张静态页本身**保留可直连**（`/b/report/piecework.html` / `shipment.html`，菜单显隐 ≠ 访问拦截）。

/** 返工记录入口（同源静态页；issue #7860 —— 有返工报工的加工单列表）。 */
export const REWORK_ENTRY_HREF = './rework.html'

/**
 * 本机实际可走的页面集合（**唯一判据**）—— 三态各不相同，绝不合并：
 *   ① `pagesUnread` ⇒ **fail-open**：读不到权限 ⇒ 按**全开**运行（把「开关没读到」变成
 *      「活干不了」是更坏的失败），同时由页面**显式**提示这是降级态（见 `permUnreadNotice`）；
 *   ② `pages == null`（还没读过）/ 空数组 ⇒ 同上按默认全开（后端对**成功**的读面恒回非空数组，
 *      故空数组只可能来自旧版服务端 / 异常数据 ⇒ 与"读不到"同口径）；
 *   ③ 非空数组 ⇒ **就是它**（未知键自动被忽略：前端不认识的面不因为多一个字符串就冒出来）。
 *
 * @param {object} state
 * @returns {{opened: Set<string>, unread: boolean}} 生效页面集 + 是否处于「没读到权限」的降级态
 */
export function effectivePages(state) {
  const pages = Array.isArray((state == null ? void 0 : state.pages)) ? state.pages.filter((p) => typeof p === 'string') : null
  const unread = (state == null ? void 0 : state.pagesUnread) === true || pages === null || pages.length === 0
  return { opened: new Set(unread ? DEFAULT_PAGES : pages), unread }
}

/** 读不到页面权限时给工人的**显式**一句话（不许静默降级：工人得知道"这不是本机被关了页"）。 */
export const permUnreadNotice = '未能读取页面权限，本机按全开运行（可继续报工；若与本机应开的页面不符，请找管理员）'

/**
 * 「本机菜单未开报工页」的**非阻断**提示（`report` ∉ `pages` 时）。
 *
 * 🔴 **2026-09-29 用户逐字改判（口径以 B 端 H5 为准）**：
 * 「参考现在 B 端 H5 页面的设计，即使关掉了依然能通过菜单进入页面」
 * —— B 端 H5 的页面开关语义 = **菜单 / 入口按开关显隐**，而**不是**「访问被挡」。
 * ⇒ 本页**照旧渲染、照旧可用**（扫水洗唛 / 报工都还能用），只多挂这一句**非阻断**的话。
 *
 * ⚠️ 改前的形态（已撤，**不要改回去**）：`report` ∉ `pages` ⇒ 渲染一个不渲染 `wh5-scan` /
 * `wh5-report` 的「本机未开报工页」视图 —— 那是**硬拦截**，与 B 端 H5 不一致，
 * 且把「菜单没开」变成「活干不了」（工人手上唯一常开的那一页被清空）。
 */
export const reportMenuClosedNotice = '本机菜单未开报工页（按管理员配置显隐）；本机报工仍可用 —— 如非预期，请找管理员在「工人端页面」里开，或换一台设备 / 换一个工人'

/**
 * 页头的**菜单/降级提示条**（两态共用一件，都是**非阻断**语义；都不挡任何入口）。
 *
 * 判据 = `tests/worker-h5-pages.test.mjs` 的 `::② …`（**双向**钉住「不拦截」）：
 * 去掉它 ⇒ 红；把页面挡掉（`wh5-scan` 不渲染）⇒ 也红。
 */
function pageNoticeBanner(state) {
  const { opened, unread } = effectivePages(state)
  if (unread) {
    return `<p class="wh5-perm-notice" id="wh5-perm-unread" role="status">${esc(permUnreadNotice)}</p>`
  }
  // 🔴 只对「既没开报工页、也没开质检」的人说这句话。
  // 2026-11-01 真机（商米 V2s）：只开 `inspect` 的质检员扫码进来，页头挂着红字
  // 「本机菜单未开报工页…或换一台设备 / 换一个工人」—— 他本来就不报工，质检块才是他要用的面；
  // 这条警告对他是纯噪音（且读起来像"这台机器配错了"）。
  if (!opened.has(PAGE_REPORT) && !opened.has(PAGE_INSPECT)) {
    return `<p class="wh5-perm-notice" id="wh5-report-menu-closed" role="status">${esc(reportMenuClosedNotice)}</p>`
  }
  return ''
}

/** 改批次 / 改报工三态 = 这一笔的输入变了 ⇒ 丢掉旧幂等键（同输入重试才复用）。 */
function withoutRequestId(view) {
  if (!view) return view
  const { __requestId: _requestId, ...rest } = view
  // 同时禁止 submitReport 再从 localStorage 的 pending 里捞回旧键：
  // 网络失败时 pending 还在，仅删 view 上的键不够（会按同一 token 回放旧输入的结果）。
  return { ...rest, __requestIdDropped: true }
}

/**
 * 状态转移（纯函数）。
 *
 * @param {object} state
 * @param {object} action
 */
export function reduce(state, action) {
  switch (action.type) {
    case 'bootError': {
      return {
        ...state,
        bootError: (action.error != null ? action.error : '读不到当前工人，请检查网络后重试'),
      }
    }
    case 'worker': {
      const worker = (action.worker != null ? action.worker : null)
      // 🔴 **成功迁移必须清错误位**（issue #6749）：登录成功（worker 非空）⇒ 屏上那句
      //    「上一次失败」的结论必须消失，否则工人第二次输对了 PIN、页头都换成「当前工人」了，
      //    红字还留着 ⇒ 「明明登进去了却还说我不对」。
      //    同族口径：`resolved` / `reportStart` / `completed` 都写 `error: null`、`logout` 回初值
      //    —— 改前这一处是**漏网的一处**（不是有意口径）。
      //    ⚠️ 只清**成功**那一路（`worker` 非空）；`worker = null`（回落未登录）留着错误位，
      //    好让"为什么被踢回来"的原因仍然可见。
      return {
        ...state,
        worker,
        mode: worker ? (state.view ? state.mode : 'scan') : 'login',
        bootError: null,
        loginSubmitting: false,
        ...(worker ? { error: null } : {}),
      }
    }
    // 登录在飞（issue #10604 W15）：按钮禁用 + 「登录中…」；成功 / 失败（loginView 的 error / logout）复位
    case 'loginStart':
      return { ...state, loginSubmitting: true, error: null }
    // 页面权限读到（或**读不到**）：`action.pages` = 数组 ⇒ 用它；null/缺省 ⇒ fail-open 并按全开跑
    // 🔴 换人换权限：登录成功 / 切换工人后必须**重拉**（app.mjs），`logout` 会把这两个键一并清回初值
    case 'pages':
      return {
        ...state,
        pages: Array.isArray(action.pages) ? [...action.pages] : null,
        pagesUnread: action.pagesUnread === true,
      }
    case 'logout':
      // 登录失败 / 登出：保留企业编码与工号（下一个人不用重抄），PIN 不落盘。
      return { ...initialState(), enterpriseCode: state.enterpriseCode || '', loginWorkerNo: state.loginWorkerNo || '' }
    case 'resolved': {
      const view = action.view
      // 🔴 旧码降级 ⇒ 强制选套/选部位（needs_selection 非空）
      const needsSelection = Array.isArray((view == null ? void 0 : view.needs_selection)) && view.needs_selection.length > 0
      return {
        ...state,
        view,
        selection: { setId: null, orderItemId: null },
        notice: needsSelection ? '这张是加工单码：请先选择套号与部位' : ((action.notice != null ? action.notice : null)),
        error: null,
        // 🔴 `view: null` ⇒ 回等扫码态（issue #7845 起 UI 不再有「重扫」按钮；这条分支留给
        //    「还没解析出任何一屏」与装配层/测试的显式复位）。
        //    改前这里恒给 `'main'`：`renderPage` 靠 `!s.view` 兜住了屏面，但 `state.mode` 是**错的**
        //    （`main` 而不是 `scan`）⇒ 任何按 mode 判事的判据/调用方都读到假状态（issue #6667 第 3 条的红证）。
        mode: !view ? 'scan' : (needsSelection ? 'select' : 'main'),
        // 新一屏 = 新的一笔 ⇒ in-flight 闸归零（否则上一屏残留的「提交中」会把这一屏的按钮禁死）
        reporting: false,
        // 新一屏 = 新的一张码 ⇒ 工人上一屏手输的批次**不带走**（预填值重新来自服务端）
        batchNo: null,
        // 🔴 换成**这一张码**的成品入库块（issue #7845）：服务端随扫码视图下发已入库的那一件；
        //    没入库 ⇒ null（**不沿用**上一件——那会把 A 的仓位/入库单画到 B 的码上）。
        finishedInbound: (_v1 => _v1 != null ? _v1 : null)((action.finishedInbound != null ? action.finishedInbound : (view == null ? void 0 : view.finished_inbound))),
        finishedInboundError: null,
        // 🔴 新的一屏 = 新的一件（issue #7973）：上一件的质检判定/记录、返工/质检表单**一律不带走**
        //    （否则扫下一张码时，A 的「待复检」会先画到 B 上，直到读面返回才纠正）。
        quality: null,
        qualityForm: null,
        reworkForm: null,
      }
    }
    // 报工在飞（issue #6667 第 4 条）：置位在按钮点下的那一刻、清位在下面三处（换了屏 / 有了结论 / 登出）
    case 'reportStart':
      return { ...state, reporting: true, error: null, notice: null }
    case 'reportFailed':
      return { ...state, reporting: false }
    case 'pickSet':
      return { ...state, selection: { setId: action.setId, orderItemId: null }, notice: `已选第 ${action.setNo} 套，请再选部位` }
    case 'pickPosition': {
      const set = findSet(state.view, state.selection.setId)
      const pos = findPosition(set, action.orderItemId)
      return {
        ...state,
        selection: { ...state.selection, orderItemId: action.orderItemId },
        notice: `已选：第 ${(_v1 => _v1 != null ? _v1 : '?')((set == null ? void 0 : set.set_no))} 套 · ${(_v2 => _v2 != null ? _v2 : '')((pos == null ? void 0 : pos.position_name))}`,
      }
    }
    case 'completed':
      // 报工成功 ⇒ 屏上换成**回执**给的「下一道 / 本套已完成」（`__requestId` 已在 afterComplete 丢掉）
      return {
        ...state,
        view: action.view,
        selection: { setId: null, orderItemId: null },
        notice: (action.notice != null ? action.notice : null),
        error: null,
        mode: 'main',
        reporting: false, // 有了结论 ⇒ 闸放开（否则接着领下一道时按钮是禁的）
        // 这一笔的批次已记账 ⇒ 下一笔的输入框回到「没动过」（预填只来自服务端，绝不带上一笔的值）
        batchNo: null,
        // 打包工序的成品入库块（issue #7845）：回执带 `finished_inbound` ⇒ 换成它；
        // 没带（非打包 / 入库失败 / 已在库未回传）⇒ 保留屏上既有的那一块（同一张码，不清空）。
        finishedInbound: (_v3 => _v3 != null ? _v3 : null)((action.finishedInbound != null ? action.finishedInbound : state.finishedInbound)),
        finishedInboundError: (action.finishedInboundError != null ? action.finishedInboundError : null),
      }
    // 报工三态选择（issue #5652 第二刀）：**只记在 view 上**（不进 `state.selection` ——
    // 那个键是**旧码的套 / 部位**选择，语义不同，混用会让"半截选择"判据失真）。
    // 放 view 上的好处：`resolved` / `completed` 天然把它换掉 / 丢掉 ⇒ 不必额外写"复位"分支，
    // 「不把报废悄悄留给下一笔」是状态机自己保证的，不靠人记得清。
    case 'workType':
      return { ...state, view: withoutRequestId({ ...((state.view != null ? state.view : {})), work_type: normalizeWorkType(action.workType) }) }
    // 裁剪批次输入（issue #7647）：**纯状态**动作（不发请求）+ 由装配层**就地**同步按钮禁用态 ——
    // 刻意**不**走整页重渲染：那会重建输入框 ⇒ 焦点丢失、光标跳走（现场表现为「批次打不进字」）。
    // `null` = 回到「没动过输入框」（预填重新取服务端的派工批次）。
    case 'batch':
      return { ...state, batchNo: action.batchNo === null ? null : String((action.batchNo != null ? action.batchNo : '')), view: withoutRequestId(state.view) }
    // ── 质检（issue #7162）：读最新判定 / 录判定（生成质检单） ──
    // 🔴 「未检 ≠ 合格」：无记录 ⇒ latest=null，界面写「未检」，不折成「合格」。
    case 'qualityLoading':
      return { ...state, quality: { loading: true, latest: (_v4 => _v4 != null ? _v4 : null)((state.quality == null ? void 0 : state.quality.latest)), records: (_v5 => _v5 != null ? _v5 : [])((state.quality == null ? void 0 : state.quality.records)), reasons: (_v6 => _v6 != null ? _v6 : [])((state.quality == null ? void 0 : state.quality.reasons)), error: null } }
    case 'qualityLoaded':
      // 原因字典（issue #7197 ①）随读面一起回来 —— 录入手据它摆短语按钮（服务端是唯一真值源）。
      return { ...state, quality: { loading: false, latest: (action.latest != null ? action.latest : null), records: Array.isArray(action.records) ? action.records : [], reasons: Array.isArray(action.reasons) ? action.reasons : ((_v7 => _v7 != null ? _v7 : [])((state.quality == null ? void 0 : state.quality.reasons))), error: null } }
    case 'qualityFailed':
      return { ...state, quality: { loading: false, latest: null, records: [], reasons: (_v8 => _v8 != null ? _v8 : [])((state.quality == null ? void 0 : state.quality.reasons)), error: (action.error != null ? action.error : '质检状态读不到') } }
    case 'qualityFormOpen':
      // 唯一可录的判定 = 返工（issue #7749；合格是默认态，屏上不给这个按钮）。
      // issue #7973：`recheck=true` = 从「待复检」点的【复检仍有问题】（新的一轮判定，服务端放行）。
      // issue #7197 ①：`reasonCode` = 点选的字典项（默认不选 —— 逼着人看一眼，不替人猜）。
      // issue #10604 W8：`reasonText` = 补充说明（点 chip / 提交中 / 失败都会整页重绘 ⇒ 值必须进 state）
      return { ...state, qualityForm: { result: 'rework', recheck: action.recheck === true, reasonCode: null, reasonText: '', submitting: false, error: null } }
    case 'qualityReasonSelected':
      return { ...state, qualityForm: { ...((state.qualityForm != null ? state.qualityForm : {})), reasonCode: (action.code != null ? action.code : null), error: null } }
    // 补充说明输入（issue #10604 W8）：**纯状态**更新（不致重绘 ⇒ 焦点不丢）；下次重绘时由 value 还原
    case 'qualityReasonText':
      if (state.qualityForm == null) return state
      return { ...state, qualityForm: { ...state.qualityForm, reasonText: (action.text == null ? '' : String(action.text)) } }
    case 'qualityFormClose':
      return { ...state, qualityForm: null }
    case 'qualitySubmitting':
      return { ...state, qualityForm: { ...((state.qualityForm != null ? state.qualityForm : {})), submitting: true, error: null } }
    case 'qualityFormError':
      return { ...state, qualityForm: { ...((state.qualityForm != null ? state.qualityForm : {})), submitting: false, error: (action.error != null ? action.error : null) } }
    case 'qualitySubmitted':
      return {
        ...state,
        quality: { loading: false, latest: (action.latest != null ? action.latest : null), records: (_v9 => _v9 != null ? _v9 : [])((state.quality == null ? void 0 : state.quality.records)), rechecking: false, error: null },
        qualityForm: null,
        notice: (action.notice != null ? action.notice : '质检已登记'),
        error: null,
      }
    // 复检通过（issue #7973）：`pass` 是一条新判定（关闭「待复检」）—— 沿用同一个写端点，不新开端点
    case 'qualityRecheckStart':
      return { ...state, quality: { ...((state.quality != null ? state.quality : {})), rechecking: true, error: null } }
    case 'qualityRecheckFailed':
      return { ...state, quality: { ...((state.quality != null ? state.quality : {})), rechecking: false, error: (action.error != null ? action.error : null) } }
    // ── 报返工（issue #7860）：任一工序工人都能报；这一笔被服务端改记为返工（不计件）并生成返工单 ──
    case 'reworkFormOpen':
      return { ...state, reworkForm: { submitting: false, error: null, reasonText: '' } }
    case 'reworkFormClose':
      return { ...state, reworkForm: null }
    // 返工说明输入（issue #10604 W8）：纯状态更新；重绘（提交中 / 失败）后文本保留
    case 'reworkReasonText':
      if (state.reworkForm == null) return state
      return { ...state, reworkForm: { ...state.reworkForm, reasonText: (action.text == null ? '' : String(action.text)) } }
    case 'reworkSubmitting':
      return { ...state, reworkForm: { ...((state.reworkForm != null ? state.reworkForm : {})), submitting: true, error: null } }
    case 'reworkFormError':
      return { ...state, reworkForm: { ...((state.reworkForm != null ? state.reworkForm : {})), submitting: false, error: (action.error != null ? action.error : null) } }
    case 'reworkSubmitted':
      // 服务端已改记 ⇒ 表单收起；`view` 由装配层用同一张码**重解析**后带进来（进度被退回 ⇒ 这一屏要回到
      // 真实值），记录随之来自服务端（`view.rework_records`）—— 不再消费一次性回执。
      return {
        ...state,
        view: (action.view != null ? action.view : state.view),
        reworkForm: null,
        notice: (action.notice != null ? action.notice : null),
        error: null,
      }
    case 'notice':
      return { ...state, notice: (action.notice != null ? action.notice : null) }
    case 'error':
      return { ...state, error: (action.error != null ? action.error : null), reporting: false, loginSubmitting: false }
    default:
      return state
  }
}

function findSet(view, setId) {
  return (_v2 => _v2 != null ? _v2 : null)(((_v10 => _v10 != null ? _v10 : [])((view == null ? void 0 : view.selections))).find((s) => s.set_id === setId))
}

function findPosition(set, orderItemId) {
  return (_v3 => _v3 != null ? _v3 : null)(((_v11 => _v11 != null ? _v11 : [])((set == null ? void 0 : set.positions))).find((p) => p.order_item_id === orderItemId))
}

// ════════════════════════════════════════════════════════════════════════════════
// 报工三态（issue #5652 第二刀，2026-10-16）
//
// 🔴 用户裁定：服务端**已支持** `production_work_logs.work_type ∈ {normal, rework, scrap}`
//    （计件聚合也已排除 rework/scrap）⇒ 端侧只做**接线**，不改后端、**不新开端点**。
//
// 🔴 数量语义（**必须诚实**）：服务端 `ProductionScanCompleteService` 解析 `qualified_qty` 的
//    缺省 = `qty`（「rawQualified == null ? qty : …」）⇒ 只送 `work_type` 而**不**送
//    `qualified_qty` 时，报废那一笔会被记成**满额合格**。故非「正常」一律由装配层显式带
//    `qualified_qty: 0`（见 `frontend/bmini-app/report-h5/src/app.mjs` 的 `wh5-report`）。
//
// 闭词表与后端 `ProductionService.WORK_TYPES` **逐字同名**（「work_type 仅支持 normal/rework/scrap」）。

/** 报工三态（**唯一一份**词表；`reduce` 与装配层共用同一把判据）。 */
export const WORK_TYPES = ['normal', 'rework', 'scrap']

/** 默认 = 正常（缺省 / 非法值都归到它 ⇒ 老行为一字不变：body 里**没有** `work_type` 键）。 */
export const DEFAULT_WORK_TYPE = 'normal'

/**
 * 质检**只有一个**录入动作 = 返工（issue #7749，用户 2026-10-25 逐字：
 * 「质检不要显示合格，默认都合格，只有出现问题时允许直接选择返工，只提供一个返工选项，
 * 加一些备注说明即可」）。
 *
 * 🔴 为什么不再有「合格 / 报废」两个选项：
 * ① 没问题就是**默认**（不点任何东西）⇒ 摆一个「合格」选项只会让工人多点一次；
 * ② 报废不在工人这一屏处置（真报废走商家侧质量处置）⇒ 工人端只负责「把问题记下来」。
 * 服务端 `QualityCheckService.RESULTS` 仍保留三态（生意管家商家面零回归）—— 端侧只是**不提供**另外两个。
 */
export const QUALITY_RESULTS = [
  { value: 'rework', label: '返工', hint: '写明问题，提交后生成质检单（同一件返工后再检）' },
]

/**
 * 质检状态的显示词。
 *
 * 🔴 **不出现「合格」**（用户 2026-10-25 逐字「质检不要显示合格」）：
 * 合格是默认态、没有「合格」这个动作 ⇒ 屏上只在**有返工记录**时说话；其余一律「正常」。
 */
const QUALITY_LABELS = { pass: '正常', rework: '已记做工返工', scrap: '已记报废' }

/**
 * 质检**状态**词（记录卡右上角，issue #7973）—— 只描述**下一步**：待复检 ≠ 已解决。
 * 🔴 仍不出现「合格」：默认态说「正常」；「复检通过」只作为**已有返工记录之后**的动作出现。
 */
const QUALITY_STATE_LABELS = { pass: '正常', rework: '待复检', scrap: '已判报废' }

/** 返工单状态词（与后端 `ReworkState` 四态逐字同名；未知值不渲染，内部值不上屏）。 */
const REWORK_STATUS_LABELS = { draft: '待处理', in_progress: '处理中', done: '已完成', cancelled: '已取消' }

/**
 * 本屏这道工序是不是「质检」（issue #7186）。
 *
 * 🔴 与后端 `DocumentOperationLinkage.QUALITY_OPERATION_NAME`（= `质检`）**逐字同名**。
 * 真闸在服务端（报工 / 扫码完成两条写入口对质检工序 422，唯一实现
 * `DocumentOperationLinkage#rejectManualReport`）；这里只决定「出不出报工按钮」——
 * 客户端藏按钮不构成授权，服务端拦不住才是 bug。
 *
 * 为什么判「逻辑名」而不是「工序 id 白名单」：路由里的质检工序按**名称**匹配（同 #7165），
 * 租户自建的质检工序（如 `质检-帘身`）经 `logicalOperationName` 归一后同样是「质检」。
 */
export function isQualityOperation(op) {
  const name = String((_v1 => _v1 != null ? _v1 : '')((_v4 => _v4 != null ? _v4 : (op == null ? void 0 : op.operation))((_v12 => _v12 != null ? _v12 : (op == null ? void 0 : op.operation_name))((op == null ? void 0 : op.logical_name))))).trim()
  return name === '质检'
}

/** 任意输入 ⇒ 闭词表内的值（缺省 / 非法 ⇒ 正常）。 */
export function normalizeWorkType(v) {
  return WORK_TYPES.includes(v) ? v : DEFAULT_WORK_TYPE
}

// ════════════════════════════════════════════════════════════════════════════════
// 裁剪报工：确认批次（issue #7647，用户 2026-10-24 逐字）
//   「裁剪报工的时候需要工人裁剪的哪个批次，如果通过智能派单的就默认展示指定批次，允许工人改，
//     如果没指定批次就需要工人手输才能完成报工，并且实时更新库存」
//
// 🔴 适用面**只由服务端**给（`batch_required`）：裁剪是当前唯一的适用工序，但「哪一行要不要批次」
//    是本单的业务判定（未指派 / 无批次入库的 SKU 会有例外，见 issue 的「边界」）——前端**不按工序名猜**，
//    也不自己写第二份「裁剪」字面。缺键 / 非 true ⇒ **一个字节都不变**（老后端 / 非裁剪工序零回归）。
// ════════════════════════════════════════════════════════════════════════════════

/**
 * 本屏这次报工是否必须确认批次（**唯一判据** = 服务端 `batch_required === true`）。
 *
 * @param {object} view 扫码解析结果
 * @returns {boolean}
 */
export function isBatchRequired(view) {
  return (view == null ? void 0 : view.batch_required) === true
}

/** 派工指定批次（输入框预填值）：缺键 / 非字符串 / 空串 ⇒ `''`（绝不把 `undefined` 印上屏）。 */
export function assignedBatchNo(view) {
  const raw = (view == null ? void 0 : view.batch_no)
  return typeof raw === 'string' ? raw.trim() : ''
}

/**
 * 工人当前**实际**的批次值（渲染预填 / 门禁 / 提交取值共用这**一份**判据）。
 *
 * `state.batchNo === null` = 还没动过输入框 ⇒ 用服务端预填的派工批次；否则用工人输入的原样值（`trim`）。
 * **不**在这里校验批次号格式：那是服务端的硬闸（`BATCH_NOT_FOUND` / `BATCH_SKU_MISMATCH` 422），
 * 前端凭一份会漂的正则提前拒绝，只会把「批次能改」变成「改不了」。
 */
export function currentBatchNo(state, view) {
  if (!isBatchRequired(view)) return ''
  if (typeof (state == null ? void 0 : state.batchNo) === 'string') return state.batchNo.trim()
  return assignedBatchNo(view)
}

/**
 * 报工门禁：要批次却（trim 后）没填。
 *
 * 🔴 门禁只**禁用**按钮（与既有 in-flight 禁用态同一套样式），不把按钮藏起来 ——
 * 藏起来工人会以为「这一屏不能报工」，而他要的动作恰恰是**先填批次**。
 */
export function batchBlocked(state, view) {
  return isBatchRequired(view) && currentBatchNo(state, view) === ''
}

/**
 * 实际裁剪批次与分配批次不一致时的提示（issue #10155）：空串 = 一致 / 未分配（不渲染提示）。
 * 文案与 Taro 小程序页同口径：工人改成了另一卷时必须明说「按实际批次记账并记录审计」，不能只在后台留痕。
 */
export function batchMismatch(state, view) {
  const assigned = assignedBatchNo(view)
  const actual = currentBatchNo(state, view)
  if (!assigned || !actual || actual === assigned) return ''
  return `与分配批次不一致：将按实际裁剪批次 ${actual} 记账并记录审计`
}

/** 候选批次（快捷项）：脏项（非字符串 / 空串）逐个丢掉；非裁剪工序 ⇒ 空数组（整块候选区不渲染）。 */
export function batchCandidates(view) {
  if (!isBatchRequired(view)) return []
  return (Array.isArray((view == null ? void 0 : view.batch_candidates)) ? view.batch_candidates : []).filter(
    (c) => typeof (c == null ? void 0 : c.batch_no) === 'string' && c.batch_no.trim() !== '',
  )
}

/** 门禁提示（可行动，不责备；`render` 与装配层**共用同一句**，两处不会漂）。 */
export const BATCH_GATE_HINT = '请先填批次号再报工（这次从哪一批裁，就填哪一批）。'

const esc = (v) =>
  String((v != null ? v : '')).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * 精裁清单 `missing_reason` 的工人版包装（issue #10604 W14）：服务端文案面向商家
 * （「先在订单行补上加工类型」）——工人没有订单编辑入口 ⇒ 改成「找管理员」的可执行一步。
 */
function workerMissingReason(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return ''
  return text.replace(/先在订单行补上/g, '请联系管理员在订单里补上').replace(/订单行/g, '订单')
}

const fmtQty = (n) => (typeof n === 'number' ? n.toFixed(2) : String((n != null ? n : '')))

/**
 * 报工按钮可否出现（**唯一判据**）。
 *
 * @param {object} state
 * @param {object} view
 * @returns {boolean}
 */
export function canReport(state, view) {
  if (!state.worker) return false                                   // ③ 未登录不能报工
  if (!view || view.completed === true) return false
  if (Array.isArray(view.needs_selection) && view.needs_selection.length > 0) return false // ① 旧码未选定
  if (!(view.operation == null ? void 0 : view.operation.operation_id)) return false                    // ② 工序未确定不得记账
  // ④ 质检工序**没有报工动作**（issue #7186）：判定即报工 ⇒ 这一屏只出质检区块，
  //    不出报工按钮 / 报工三态（服务端同款判据见 isQualityOperation 的注释）。
  if (isQualityOperation(view.operation)) return false
  return true
}

/**
 * **扫码即自动报工**的唯一判据（issue #7845）。
 *
 * <p>用户 2026-10-26 逐字：「现在还是不能扫码直接报工…」「扫码后除了自动报工，还需要生成成品入库单」。
 * 本函数与 {@link canReport} 的关系是**加严**：能报工 ≠ 能自动报。额外两条：</p>
 * <ol>
 *   <li><b>工序必须由服务端唯一确定</b>（{@code determined_by === 'worker'} 绑定唯一，或
 *       {@code 'piece'} = 扫的是专属件独立码、标签本身确定了这一件，V260 / #10438）——
 *       未绑定且按顺序推断出的那一道未必是本次真正做的活，自动提交会把下一道记成这一道（计件错）；</li>
 *   <li><b>裁剪批次必须已经可用</b>（派工预填的就是它）—— 要批次却空着 ⇒ 服务端必 422，
 *       自动提交只会让工人盯着一句报错；这时停在屏上，等他填完手点【报工】。</li>
 * </ol>
 *
 * <p>放纯函数里（不发 DOM / 不发请求）⇒ `node --test` 可逐条钉住；装配层只在它为真时自动提交一次。</p>
 */
export function autoReportable(state, view) {
  if (!canReport(state, view)) return false
  if (view.operation.determined_by !== 'worker' && view.operation.determined_by !== 'piece') return false
  // issue #10219：裁剪（batch_required）必须让工人核对/修改实际批次后再点【报工】确认，
  // 即使派工已预填分配批次也不自动写。
  if (isBatchRequired(view)) return false
  return true
}

/**
 * 开工按钮（唯一的记账入口）。
 *
 * 🔴 **2026-09-21 语义改判（issue #4967，用户逐字裁定①）**：扫码 = **开工 / 领活**，
 * 不是「做完扫一次」—— 真实车间是「先扫码领活 → 再生产；完工不扫」（用户逐字：
 * 「工人都是先扫码报工后再真实进行生产，不是先生产再扫码报工」）。
 * 按钮文案随之由【完成】改为【开工】；**id 与动作一字未改**（`wh5-report` + `scan/complete`）
 * —— 端点名是冻结契约，改了会把已发版的客户端打回 404。
 * 🔴 **2026-10-14 文案口径统一（issue #6868，用户逐字裁定②「工人屏全部统一到『报』」）**：
 * 按钮文案**再由【开工】改为【报工】**（只换词；上面那条 #4967 记录保留为沿革，不要按它改回去）。
 * 记账时点**不变**（仍是点这一下推进进度 + 记计件），所以文案说「领活」而不承诺「完工」。
 *
 * 🔴 **in-flight 闸（issue #6667 第 4 条，涉计件正确性）**：提交在飞时按钮 `disabled` + 文案改
 * 「提交中…」—— 车间里戴手套、弱网下答复要等好几秒，**没有反馈就会被反复按**；
 * 与机台页 `machine.mjs::reportBlock` 同一把闸（同一份形态，两页两处）。
 */
function reportButton(state, view) {
  if (!canReport(state, view)) return ''
  if (state.reporting) return '<button id="wh5-report" class="wh5-primary" type="button" disabled>提交中…</button>'
  // 裁剪批次门禁（issue #7647）：要批次却没填 ⇒ 与 in-flight **同一套**禁用态（`.wh5-primary[disabled]`）。
  // 非裁剪工序 / 已填 ⇒ 与改前**逐字节相同**。
  if (batchBlocked(state, view)) return '<button id="wh5-report" class="wh5-primary" type="button" disabled>报 工</button>'
  return '<button id="wh5-report" class="wh5-primary" type="button">报 工</button>'
}

/**
 * 「批次」区块（issue #7647）：输入框（预填派工批次、可改）+ 候选快捷项 + 一句说明 + 门禁提示。
 *
 * <p>🔴 只在 `batch_required === true` 时渲染；候选为空 ⇒ **整块候选区不渲染**（不摆空壳）。
 * 输入事件**不**整页重渲染（由 `app.mjs` 就地同步），所以这里的 `value` 就是工人当前的值。</p>
 *
 * <p>为什么候选做成「点一下就填入」而不是下拉：车间戴手套 + 弱光，下拉要两次精确点击；
 * 而且候选带**本批余量**——工人据此直接看出这一批够不够裁。</p>
 */
function batchBlock(state, view) {
  if (!isBatchRequired(view)) return ''
  const value = currentBatchNo(state, view)
  const assigned = assignedBatchNo(view)
  const cands = batchCandidates(view)
  // 说明只承诺**屏上真有**的动作（没有候选就不提候选 —— 让工人去找一个不存在的按钮是坏出口）；
  // 有分配批次时「只读分配批次 + 实际裁剪批次说明」已把话说完 ⇒ 不再重复一句说明（issue #10155）。
  const note = assigned
    ? ''
    : cands.length > 0
      ? '本单没有指派批次：这次从哪一批裁，就填哪一批（点下面的候选可直接填入）。'
      : '本单没有指派批次：这次从哪一批裁，就填哪一批（必填，不填不能报工）。'
  const candHtml = cands.length === 0
    ? ''
    : `<div class="wh5-batch-cands" id="wh5-batch-candidates" role="group" aria-label="候选批次">${cands
        .map((c) => {
          const no = esc(c.batch_no.trim())
          // 余量 / 够不够都由服务端给（`remaining_meters` / `enough`）；缺键 ⇒ 这一句不渲染
          const rem = typeof c.remaining_meters === 'number' && Number.isFinite(c.remaining_meters)
            ? ` · 余 ${esc(fmtQty(c.remaining_meters))} 米`
            : ''
          const short = c.enough === false ? ' · 余量不足' : ''
          return `<button type="button" class="wh5-choice" data-batch-no="${no}">${no}${rem}${short}</button>`
        })
        .join('')}</div>`
  return `<div class="wh5-batch" id="wh5-batch">
      <p class="wh5-sub" id="wh5-batch-assigned">分配批次：${esc(assigned || '未分配（请照卷上批次填写）')}</p>
      <label class="wh5-label">实际裁剪批次（默认按分配批次；实际用另一卷时改成实际批次再确认报工）
        <input id="wh5-batch-input" class="wh5-input" inputmode="text" autocomplete="off" placeholder="例如：PC-20261020-0007" value="${esc(value)}" />
      </label>
      ${note ? `<p class="wh5-sub" id="wh5-batch-note">${esc(note)}</p>` : ''}
      ${candHtml}
      <p class="wh5-sub" id="wh5-batch-mismatch">${esc(batchMismatch(state, view))}</p>
      <p class="wh5-batch-hint" id="wh5-batch-hint">${batchBlocked(state, view) ? esc(BATCH_GATE_HINT) : ''}</p>
    </div>`
}

/**
 * 报工回执 ⇒ 下一屏（A 模式闭环的「接着做」那一半，设计 §4.1 ⑥）。
 *
 * 🔴 三条纪律：
 *   ① 屏上的工序**只**来自回执（`next_operation`）—— 前端不猜下一道；
 *   ② `__requestId` 必须**丢掉**：下一道是新的一笔 ⇒ 必须换新幂等键
 *      （复用旧键会被服务端回放成「已报过」⇒ 静默漏计件）；
 *   ③ `__token` 必须**保留**：同一个码接着做下一道，不必重扫（用户核心诉求「只扫一次」）。
 *
 * `set_completed` 为 `null`（服务端「下一道」推断失败，见 `enrichNextOperation` 的尽力而为）
 * ⇒ **不**敢说完工（不知道就说不知道），只把工序置空 ⇒ 报工按钮自然消失。
 */
export function afterComplete(view, receipt) {
  // `work_type` 与 `__requestId` 同族：**丢掉** ⇒ 下一屏回到默认「正常」
  // （否则「报废」会悄悄留在屏上，下一笔正常做出来的活被记成报废）。
  // 批次（issue #7647）：下一屏的判据**只认服务端那一次重解析**（`next_batch_*`），既不沿用上一屏
  // （会让「打包」屏多出一个不该有的输入框、按钮还被禁死），也不一律清空
  // （报废不推进进度 ⇒ 下一道仍是「裁剪」，清空了工人就填不了批次、报不上去）。
  // 这一笔的 `batch_no` / `batch_candidates`（余量是记账**前**的读数）照旧丢弃。
  const { __requestId, work_type: _workType, batch_no: _batchNo, batch_candidates: _batchCandidates, ...rest } = (view != null ? view : {})
  return {
    ...rest,
    batch_required: (receipt == null ? void 0 : receipt.nextBatchRequired) === true,
    batch_no: typeof (receipt == null ? void 0 : receipt.nextBatchNo) === 'string' ? receipt.nextBatchNo : null,
    batch_candidates: Array.isArray((receipt == null ? void 0 : receipt.nextBatchCandidates)) ? receipt.nextBatchCandidates : [],
    set_no: (_v5 => _v5 != null ? _v5 : null)((receipt.setNo != null ? receipt.setNo : (view == null ? void 0 : view.set_no))),
    position: (_v6 => _v6 != null ? _v6 : null)((receipt.position != null ? receipt.position : (view == null ? void 0 : view.position))),
    set_progress: (_v7 => _v7 != null ? _v7 : null)((receipt.setProgress != null ? receipt.setProgress : (view == null ? void 0 : view.set_progress))),
    operation: (receipt.nextOperation != null ? receipt.nextOperation : null),
    alternatives: Array.isArray(receipt.nextAlternatives) ? receipt.nextAlternatives : [],
    needs_selection: [],
    completed: receipt.setCompleted === true,
    // 报工后「本套工序」明细以回执里的最新一份为准（issue #10337 F-05：旧实现沿用扫码时的旧快照，
    // 页头已说「本套工序都已报工」而列表行仍写「待报工 / 已报 0」）。回执缺键 ⇒ 保留旧值（老后端兼容）。
    set_overview: (receipt != null && receipt.setOverview != null ? receipt.setOverview : view != null ? view.set_overview : undefined),
    // 绑定工序的工人（issue #7749；2026-11-01 商米 V2s 真机）：这一笔报的就是他那道 ⇒ 回执后
    // 必须把状态说成「已经做完」。改前只清 `operation`、不动 `worker_operation_state`
    // ⇒ 渲染层落到 `!== 'done'` 分支，屏上写「本件没有这道工序，不用报工」——与事实相反
    // （计件已记上），只有刷新才恢复。判据：worker-h5-scan-complete 的自动报工用例。
    worker_operation_state: workerOperationStateAfterComplete(view, receipt),
  }
}

/** 回执后的「绑定工序状态」：只在本笔报的正是他那道（或已经是 done）时给 `done`。 */
function workerOperationStateAfterComplete(view, receipt) {
  const names = workerOperationNames(view)
  if (names.length === 0) return (_v13 => _v13 != null ? _v13 : null)((view == null ? void 0 : view.worker_operation_state))
  // 回执给了下一道 ⇒ 屏上走工序卡，不需要这句话（保持中性，不谎报 done / absent）
  if ((receipt == null ? void 0 : receipt.nextOperation)) return null
  if ((view == null ? void 0 : view.worker_operation_state) === 'done') return 'done'
  const reported = (view == null ? void 0 : (view.operation == null ? void 0 : view.operation.logical_name))
  // 多道：这一笔报的只要是**他自己集合里**的一道 ⇒ 说「已经做完」（不谎报「本件没有这道」）
  return reported && names.includes(reported) ? 'done' : ((_v14 => _v14 != null ? _v14 : null)((view == null ? void 0 : view.worker_operation_state)))
}

/**
 * 旧码收口（issue #4794）：报工要回传的「套 + 部位」。
 *
 * 🔴 两条判据都在这里（纯函数 ⇒ 可被 `node --test` 钉住）：
 *   ① **只有旧码**（`granularity === "order"`）才有这两个键 —— 新码主路径恒 `null`
 *      ⇒ 报工 body **只带 token**（#4792 的防呆⑤ 断言一条不放宽）；
 *   ② **两个都选了**才回传（半截选择不带：服务端仍要求完整选择 ⇒ 否则它会回落到降级形态）。
 *
 * 它**不**决定工序：工序仍由服务端推断（防呆⑤）；跨部位的 `operation_id` 仍由服务端 422（防呆④）。
 */
export function legacySelection(view, selection) {
  if ((view == null ? void 0 : view.granularity) !== 'order') return null
  if (!(selection == null ? void 0 : selection.setId) || !(selection == null ? void 0 : selection.orderItemId)) return null
  return { setId: selection.setId, orderItemId: selection.orderItemId }
}

/** 报工回执 ⇒ 给工人的一句话（`replayed` 必须显式说清「没有新增计件」，不谎报一笔新报工）。 */
export function doneNotice(receipt, { auto = false } = {}) {
  return `${doneNoticeBase(receipt, auto)}${batchReceiptTail(receipt)}`
}

/**
 * 回执里的**批次尾部**（issue #7647）：本次批次 + 该批次记账后余量，余量不足时补一句缺口。
 *
 * <p>🔴 「缺键就缺」（本仓工人端纪律）：三键任一缺失 / 形状不对 ⇒ 对应那一句**整句不出现**，
 * 绝不渲染 `undefined` / `null` / `NaN`。非裁剪工序 ⇒ 三键都缺 ⇒ 返回 `''`（文案与改前逐字节相同）。</p>
 *
 * <p>余量不足照实说、不责备、不惊叹号（`migao-dev-flow` §31 P4）：不挡工人记工钱，
 * 只让他知道这一批已经透支了多少米。</p>
 */
function batchReceiptTail(receipt) {
  const no = typeof (receipt == null ? void 0 : receipt.batchNo) === 'string' ? receipt.batchNo.trim() : ''
  const remaining = typeof (receipt == null ? void 0 : receipt.batchRemaining) === 'number' && Number.isFinite(receipt.batchRemaining)
    ? receipt.batchRemaining
    : null
  const shortage = typeof (receipt == null ? void 0 : receipt.batchShortageMeters) === 'number' && Number.isFinite(receipt.batchShortageMeters)
    && receipt.batchShortageMeters > 0
    ? receipt.batchShortageMeters
    : null
  const parts = []
  if (no) parts.push(remaining === null ? `批次 ${no}` : `批次 ${no} · 余量 ${fmtQty(remaining)} 米`)
  if (shortage !== null) parts.push(`本批余量不足，缺口 ${fmtQty(shortage)} 米已如实记账`)
  return parts.length === 0 ? '' : ` · ${parts.join(' · ')}`
}

function doneNoticeBase(receipt, auto) {
  if (receipt.replayed) return '这次没有新增计件：重复提交已回放（同一次扫码只算一次）'
  // 🔴 issue #7845：扫码即自动记账 ⇒ 文案必须**说清这一下已经记了账**（工人没点任何按钮，
  // 不能让他以为"还要再点一下"）。手动那条「已报工」四段**逐字冻结**（跨面文案守卫
  // `frontend/bmini-app/tests/worker-scan-report-copy-same-source.test.ts` 逐字钉住）⇒
  // 这里保留字面量、不拼 `head`（拼了就只剩后缀，守卫会判「回执缺『已报工 · 下一道：』」）。
  if (receipt.orderCompleted) {
    return auto ? '已自动报工 · 本单工序都报完了' : '已报工 · 本单工序都报完了'
  }
  if (receipt.setCompleted === true) {
    return auto ? '已自动报工 · 本套工序都报完了' : '已报工 · 本套工序都报完了'
  }
  // 🔴 「下一道」必须**带部位**（issue #4963）：改前只拼 `nextOperation.logical_name`
  // ⇒ 跨部位时屏上少一半信息（`打卷 · 布帘` 显示成 `打卷`）。回执的 `next_operation`
  // 本来就带 `position`（逐字照 `ProductionScanCompleteService.enrichNextOperation`）。
  // 文案语义（`已报工` = 扫码开工/领活这一下，issue #4967 用户逐字裁定 +#6868 统一口径）
  // **一字不动**，只补部位。
  const next = operationDisplayName(receipt.nextOperation)
  if (next) return auto ? `已自动报工 · 待报工序：${next}` : `已报工 · 待报工序：${next}`
  if (Array.isArray(receipt.nextAlternatives) && receipt.nextAlternatives.length > 0) {
    return auto ? '已自动报工 · 请在屏上选接下来要报的工序' : '已报工 · 请在屏上选接下来要报的工序'
  }
  return auto ? '已自动报工' : '已报工'
}

/**
 * 页头入口栏（2026-10-10 改版 issue #6635；2026-10-27 再收窄 issue #7934）。
 *
 * 🔴 **四条跨应用入口已移出本页**，只剩两条：
 *  · 拍照入库 / 补打入库标签（用户 2026-10-10 逐字「移除拍照入库和补打入库标签」）——
 *    动线由**工人工作台**承载（frontend/bmini-app/src/pages/worker/home/index.tsx）；
 *  · 我的计件 / 发货（issue #7934，用户 2026-10-27 逐字「我的计件和发货…为什么做到报工详情页面？
 *    应该都作为工人菜单页面上的菜单，工人页面有拍照发货了，可以把报工详情页面的发货功能移除掉」）——
 *    同样由**工人工作台**承载（「我的计件」「拍照发货」两条行卡；入口台账 `PAGE_ENTRY_LEDGER` 的
 *    `from` 就是它）⇒ 从报工页移出**不会**让那两页变成「走不到」。
 * 反向钉住（页头再出现这四条 ⇒ 红）= frontend/bmini-app/report-h5/tests/worker-h5-worker-entries.test.mjs
 * + frontend/bmini-app/report-h5/tests/worker-h5-pages.test.mjs。
 *
 * 入口栏 = `pages` 里**本页有对应面、且没有别处入口**的那几条（`cut_calc` / `rework`），文案与商家端
 * 页面开关同源（页面键与商家面人话名的唯一真值 =
 * backend/admin-api/src/main/java/com/migao/admin/worker/WorkerPages.java）：
 * 改前的「机台模式」只有内部人懂（用户 2026-10-10 逐字问「机台模式是什么含义」）。
 * 一条都没开 ⇒ **整条入口栏不渲染**（不留空 `<nav>`）—— 机台那台屏改用**本机预设**直达
 * （`?page=cut_calc`，见 frontend/bmini-app/report-h5/src/scan-input.mjs 的 `deviceHomeFromLocation`）。
 *
 * 🔴 **裁高计算这条有意暂留本页**（issue #7934 的边界）：端内（bmini）还没有裁高页，撤掉会让手机端
 * 工人彻底没有裁高入口；一体机那台屏自己用本机预设直达，不受影响。端内裁高页另单（并入 #7813）。
 *
 * ⚠️ 这是**菜单显隐**语义，不是「访问拦截」（2026-09-29 用户逐字改判，口径以 B 端 H5 为准）：
 * 链接消失 ≠ 页面不可达 —— `/b/report/{machine,piecework,shipment}.html` 直接敲 URL **仍可进入**
 * （静态页，本包不给它加访问门禁）。同款语义的另一半 = 页头的 `pageNoticeBanner`
 * （`report` 关掉时页面**照旧可用**，只多一句话）。
 */
function workerEntriesBar(state) {
  const { opened } = effectivePages(state)
  // 第三轴（issue #8609）：`cut_calc` ∈ 页面集 **且本机"有裁高机链路"** 才出入口。
  // 判定走 `capabilityShown`（三态唯一出口）：`present` 缺键 ⇒ 隐藏；`unknown`（旧壳）⇒ 不隐藏；
  // `absent`（无壳）⇒ 隐藏。手持标签机没有裁高机 ⇒ 这一条**不渲染**（不是点了报错）；一体机照旧有。
  const caps = terminalCapabilities(state)
  const itemId = (state.view == null ? void 0 : (state.view.position == null ? void 0 : state.view.position.order_item_id))
  const machine = opened.has(PAGE_CUT_CALC) && capabilityShown(caps, 'cut')
    ? `<a class="wh5-entry" id="wh5-machine-entry" href="${MACHINE_ENTRY_HREF}">裁高计算</a>` : ''
  // 返工记录（issue #7860）：`rework` ∈ 页面集才出入口（用户裁定「在工人档案中设置过可见权限的工人」）；
  // 文案与后端 `WorkerPages.labels()` 同源（商家在工人档案里勾的就是「返工记录」）。
  const rework = opened.has(PAGE_REWORK)
    ? `<a class="wh5-entry" id="wh5-rework-entry" href="${REWORK_ENTRY_HREF}">返工记录</a>` : ''
  // 质检（2026-10-27 改判 issue #7945）：入口只在 `inspect` ∈ 页面集**且已扫到一件**时出现
  // （没扫码时点了也无对象可判 ⇒ 不给死按钮）；点开 = 当前件的「做工判定」面板。
  // issue #7973：最新判定 = 待复检 ⇒ 入口收起（动作换成记录卡里的【复检通过】/【复检仍有问题】）。
  const inspect = opened.has(PAGE_INSPECT) && itemId && !qualityPending(state)
    ? `<button class="wh5-entry" id="wh5-quality-entry" type="button">质检</button>` : ''
  // 报返工（2026-10-27 上移；issue #7973 件级闭环）：任一工序工人、已扫到一件就能报（布料问题，不看页面键）；
  // 但这一件**已有未完结返工单** ⇒ 不给可点按钮（摆一句状态，点也点不进去），车间处理完自然恢复。
  const reworkOpen = openReworkRecord(state.view) !== null
  const reworkAction = !itemId
    ? ''
    : reworkOpen
      ? '<span class="wh5-entry is-blocked" id="wh5-rework-blocked" aria-disabled="true">返工处理中</span>'
      : '<button class="wh5-entry" id="wh5-rework-action" type="button">报返工</button>'
  if (!machine && !rework && !inspect && !reworkAction) return ''
  return `<nav class="wh5-entries" id="wh5-worker-entries" aria-label="工人面入口">
    ${machine}${rework}${inspect}${reworkAction}
  </nav>`
}

/** 页头：**服务端**带来的「当前工人」+ 一步切换 + 登出（共用 PAD 三条，设计 §3.1~§3.3）。 */
function header(state) {
  if (!state.worker) return ''
  const name = esc((_v15 => _v15 != null ? _v15 : '')((state.worker.workerName != null ? state.worker.workerName : state.worker.worker_name)))
  const no = esc((_v16 => _v16 != null ? _v16 : '')((state.worker.workerNo != null ? state.worker.workerNo : state.worker.worker_no)))
  // 「（工号 X）」做成不可拆分的一组（issue #10604 W19）：360 宽下不再把「工号」拆两行
  const noGroup = no ? `<span class="wh5-worker-no">（工号 ${no}）</span>` : ''
  return `<header class="wh5-header">
    <span class="wh5-worker" id="wh5-current-worker">当前工人：${name}${noGroup}</span>
    <button id="wh5-switch" class="wh5-ghost" type="button">切换</button>
    <button id="wh5-logout" class="wh5-ghost" type="button">登出</button>
  </header>${pageNoticeBanner(state)}${workerEntriesBar(state)}`
}

/** 桌面端「企业员工登录 → 生意管家商家后台」强引导入口（issue #10010）；无 URL ⇒ 不渲染。 */
function employeeEntry(state) {
  const url = state.employeeLoginUrl || ''
  if (!url) return ''
  return `<a class="wh5-employee-entry" id="wh5-employee-login" href="${esc(url)}" target="_blank" rel="noopener">
    <span class="wh5-employee-entry-copy">
      <span class="wh5-employee-entry-title">企业员工登录</span>
      <span class="wh5-employee-entry-sub">用员工账号打开生意管家（管理打印站等）</span>
    </span>
    <span class="wh5-employee-entry-arrow" aria-hidden="true">→</span>
  </a>`
}

function loginView(state) {
  return `<section class="wh5-card wh5-login-card">
    <h1 class="wh5-title">生意管家终端</h1>
    <p class="wh5-sub">工号 + PIN 登录（手机 / PAD 均可，无需微信）</p>
    ${employeeEntry(state)}
    ${state.error ? `<p class="wh5-error" id="wh5-error" role="alert" aria-live="polite">${esc(state.error)}</p>` : ''}
    <label class="wh5-label">企业编码（向商家索取）<input id="wh5-enterprise-code" class="wh5-input" inputmode="text" autocomplete="organization" value="${esc((state.enterpriseCode != null ? state.enterpriseCode : ''))}" /></label>
    <label class="wh5-label">工号<input id="wh5-worker-no" class="wh5-input" inputmode="text" autocomplete="username" value="${esc((state.loginWorkerNo != null ? state.loginWorkerNo : ''))}" /></label>
    <label class="wh5-label">PIN<input id="wh5-pin" class="wh5-input" type="password" inputmode="numeric" autocomplete="current-password" /></label>
    ${!state.loginSubmitting
      ? '<button id="wh5-login" class="wh5-primary" type="button">登 录</button>'
      : '<button id="wh5-login" class="wh5-primary" type="button" disabled>登录中…</button>'}
  </section>`
}

/**
 * 首屏读取当前工人失败（非 SESSION_EXPIRED）：会话还留着，只给「重新加载」；
 * 不再把网络/服务端瞬时失败当成登出（issue #10315）。
 */
function bootErrorView(state) {
  return `<section class="wh5-card" id="wh5-boot-error">
    <h1 class="wh5-title">读不到当前工人</h1>
    <p class="wh5-error" id="wh5-boot-error-text">${esc(state.bootError || '读不到当前工人，请检查网络后重试')}</p>
    <p class="wh5-sub">本地登录状态还在，不会被退出；网络恢复后点下面按钮重试即可。</p>
    <a class="wh5-primary wh5-boot-retry" href="">重新加载</a>
  </section>`
}

/**
 * 待扫码态（issue #7845：**手输短码已撤**）。
 *
 * <p>用户 2026-10-26 逐字：「当前点击跳转后是手输短码，这个功能不需要，没什么用」⇒ 本屏只剩一句
 * 指路：用水洗唛上的二维码扫一次（微信扫一扫 / 手机相机）。没有码就没有可做的事 —— 不摆一个
 * 没人用的输入框（它会被误读成"系统要我抄码"）。</p>
 */
/**
 * 扫码指引（issue #10604 W9）：文案必须与实际一致 ——
 *   · 「扫码即自动报工」只在 `autoReportable` 为真时发生（绑定工序唯一确定 / 非批次确认）⇒ 只能说「通常」；
 *   · 需要核对批次 / 选工序 / 工序未绑定时仍要点【报工】；
 *   · 终端壳（本机桥 `window.migaoTerminal` 在场）用扫码枪口径，手机浏览器才写微信/相机。
 */
function scanGuideCopy(state) {
  const shell = terminalCapabilities(state).state !== CAP_STATE_ABSENT
  const how = shell
    ? '用水洗唛对着本机扫码枪扫一次'
    : '用水洗唛上的二维码扫一次（微信扫一扫 / 手机相机）'
  return `${how} —— 扫到通常会直接自动报工；需要核对批次或选工序时，再点屏上的【报工】确认。`
}

function scanView(state) {
  // 沿革留痕（旧的冻结副标题，issue #6868；issue #10604 W9 起由 scanGuideCopy 按环境出话）：
  // 旧句承诺「扫到就自动报工，不用再点按钮」—— 实际只在 autoReportable 为真时自动；
  // 需要核对批次 / 选工序 / 工序未绑定时仍要点【报工】。旧串保留在注释里作为跨包文案守卫的
  // 历史锚（bmini tests/worker-scan-report-copy-same-source.test.ts 钉的就是这句；本包不改它）：
  // <p class="wh5-sub">用水洗唛上的二维码扫一次（微信扫一扫 / 手机相机）—— 扫到就自动报工，不用再点按钮。</p>
  return `${header(state)}
  <section class="wh5-card" id="wh5-scan-hint">
    ${state.notice ? `<p class="wh5-notice" id="wh5-notice" role="status" aria-live="polite">${esc(state.notice)}</p>` : ''}
    ${state.error ? `<p class="wh5-error" id="wh5-error" role="alert" aria-live="polite">${esc(state.error)}</p>` : ''}
    <h1 class="wh5-title">扫码报工</h1>
    <p class="wh5-sub">${esc(scanGuideCopy(state))}</p>
  </section>`
}

/**
 * 订单信息（issue #10162）：报工详情页此前只剩工序列表 —— 补回订单号 / 客户 / 加工单号。
 * 缺值不渲染该行（不印「订单号 —」占位）；三行都缺 ⇒ 整块不出。`includeProcessingOrder=false`
 * 用于旧码选择屏（那一屏已有「本单：加工单号」一行，不重复念）。
 */
function orderInfoBlock(v, includeProcessingOrder = true) {
  const orderNo = typeof (v == null ? void 0 : v.order_no) === 'string' ? v.order_no.trim() : ''
  const customer = typeof (v == null ? void 0 : v.customer_name) === 'string' ? v.customer_name.trim() : ''
  const processingOrderNo = typeof (v == null ? void 0 : v.processing_order_no) === 'string' ? v.processing_order_no.trim() : ''
  const processing = includeProcessingOrder ? processingOrderNo : ''
  if (!orderNo && !customer && !processing) return ''
  return `<div class="wh5-order" id="wh5-order-info">
    ${orderNo ? `<p class="wh5-sub" id="wh5-order-no">订单号 ${esc(orderNo)}</p>` : ''}
    ${customer ? `<p class="wh5-sub" id="wh5-customer-name">客户 ${esc(customer)}</p>` : ''}
    ${processing ? `<p class="wh5-sub" id="wh5-processing-order-no">加工单 ${esc(processing)}</p>` : ''}
  </div>`
}

/** 订单被修改过（issue #10418）：旧码已自动对应到新活跃加工单，给出可见提示（不缺键不渲染）。 */
function orderModifiedNotice(v) {
  const text = typeof (v == null ? void 0 : v.order_modified_notice) === 'string' ? v.order_modified_notice.trim() : ''
  if (!text) return ''
  return `<p class="wh5-notice" id="wh5-order-modified" role="status">${esc(text)}</p>`
}

function selectView(state) {
  const sets = (_v17 => _v17 != null ? _v17 : [])((state.view == null ? void 0 : state.view.selections))
  const set = findSet(state.view, state.selection.setId)
  const setsHtml = sets
    .map((s) => `<button class="wh5-choice${state.selection.setId === s.set_id ? ' is-on' : ''}"
        data-set-id="${esc(s.set_id)}" data-set-no="${esc(s.set_no)}" type="button">第 ${esc(s.set_no)} 套</button>`)
    .join('')
  const posHtml = set
    ? ((set.positions != null ? set.positions : []))
        .map((p) => `<button class="wh5-choice${state.selection.orderItemId === p.order_item_id ? ' is-on' : ''}"
            data-order-item-id="${esc(p.order_item_id)}" type="button">${esc(p.position_name)}</button>`)
        .join('')
    : ''
  return `${header(state)}
  <section class="wh5-card">
    <h1 class="wh5-title">请选择套号与部位</h1>
    ${orderInfoBlock(state.view, false)}
    ${orderModifiedNotice(state.view)}
    ${state.notice ? `<p class="wh5-notice" id="wh5-notice" role="status" aria-live="polite">${esc(state.notice)}</p>` : ''}
    <p class="wh5-sub">这张是加工单上的码，只到加工单一级 —— 请选是哪一套、哪个部位（只有一套一个部位时系统会直接进，不用选）。</p>
    <div class="wh5-group"><span class="wh5-group-label">选套</span>${setsHtml}</div>
    ${set ? `<div class="wh5-group"><span class="wh5-group-label">选部位</span>${posHtml}</div>` : ''}
    <p class="wh5-sub" id="wh5-legacy-pending">本单：${esc((_v18 => _v18 != null ? _v18 : '')((state.view == null ? void 0 : state.view.processing_order_no)))}</p>
    <p class="wh5-sub" id="wh5-legacy-hint">选完套 + 部位即可报工 —— 多道待做时在屏上选一道。</p>
  </section>`
}

/**
 * 当前扫码部位的**生产信息**（母单 #6901）：从 `set_overview.positions[]` 里取**本部位**那一行
 * （键与工序明细**同一份**取数 ⇒ 不再多一个读面）。取不到（旧码降级 / 服务端未下发规格）⇒ 空串
 * ⇒ `positionSpecBlock` 自然不渲染（不是空块）。
 *
 * <p>它在 `mainView` 顶上印、并由 `overviewView` **排除**同一个 `order_item_id` ⇒
 * 同一件事实在同一屏恰好出现**一次**（`migao-dev-flow` §31 P2 信息不重复）。</p>
 */
function currentSpecBlock(v) {
  const itemId = (v == null ? void 0 : (v.position == null ? void 0 : v.position.order_item_id))
  if (itemId === null || itemId === undefined) return ''
  const positions = (v == null ? void 0 : (v.set_overview == null ? void 0 : v.set_overview.positions))
  if (!Array.isArray(positions)) return ''
  const me = positions.find((p) => (p == null ? void 0 : p.order_item_id) === itemId)
  return me ? positionSpecBlock(me) : ''
}

/**
 * 帘种那一行（issue #7739）—— 用户 2026-10-25 逐字「工人报工详情页面也缺失帘种这一关键信息，
 * 需要告诉工人是布帘还是纱帘」。
 *
 * <p>取数顺序 = **同一件事实的可靠度序**：扫码解析给的 `position.position_kind`（服务端直接算）→
 * 本部位行的 `position_kind`（工序实例）→ 订单行快照的 `curtain_type`。任一在场即上屏。</p>
 *
 * <p>🔴 它**不在规格块里**（`SCAN_BLOCK_EXCLUDED_KEYS`）：规格块的规则是「缺值整行不出现」，
 * 而这一项是识别信息 —— 两处都缺时屏上**不编**（不显示「帘种 —」）；有值就必须看得见。</p>
 */
function ternLine(v) {
  const me = (Array.isArray((v == null ? void 0 : (v.set_overview == null ? void 0 : v.set_overview.positions))) ? v.set_overview.positions : [])
    .find((p) => p && p.order_item_id === (v == null ? void 0 : (v.position == null ? void 0 : v.position.order_item_id)))
  const kind = (_v2 => _v2 != null ? _v2 : null)((_v8 => _v8 != null ? _v8 : (me == null ? void 0 : me.curtain_type))((_v19 => _v19 != null ? _v19 : (me == null ? void 0 : me.position_kind))((v == null ? void 0 : (v.position == null ? void 0 : v.position.position_kind)))))
  const text = typeof kind === 'string' ? kind.trim() : ''
  return text ? `<p class="wh5-sub" id="wh5-tern">帘种 ${esc(text)}</p>` : ''
}

/**
 * 质检工序的「这一屏只有一个动作」说明（issue #7186）。
 *
 * <p>用户 2026-10-18 逐字：「质检员不需要报工这个动作，只需要有一个质检动作，完成判定后自动报工，
 * 然后自动生成质检流水」⇒ 本屏对「质检」工序**不出**报工按钮（{@link canReport} 判 false）。
 * 不给一句话就是**死页面**（工人看到应做数量、却没有可点的动作）。</p>
 *
 * <p>两句不同是因为**授权**不同（`inspect` 逐人开）：没开这一页的人不该以为「点一下就能报」——
 * 说清「要谁来录」，而不是把按钮藏起来不说理由。</p>
 */
function qualityOnlyNote(state, view) {
  if (!isQualityOperation((view == null ? void 0 : view.operation))) return ''
  return effectivePages(state).opened.has(PAGE_INSPECT)
    ? '<p class="wh5-sub" id="wh5-quality-only">本道是质检工序：默认没问题，完成生产即算做完；有问题在下面记返工即可（不用报工）。</p>'
    : '<p class="wh5-sub" id="wh5-quality-only">本道是质检工序：默认没问题；要记返工需开通「质检」页（当前账号未开通）。</p>'
}

/**
 * 工人档案绑定的工序集合（V235 / issue #9822；单值口径 #7749 的扩展）。
 *
 * <p>真相源 = `worker_operations`（数组，按管理员勾选顺序）；兼容期旧响应只有单值
 * `worker_operation`（恰好 1 道时服务端仍会下发）⇒ 读成单元素集合。空集合 = 不设工序。</p>
 */
function workerOperationNames(v) {
  const list = Array.isArray(v == null ? void 0 : v.worker_operations)
    ? v.worker_operations.filter((name) => typeof name === 'string' && name.trim() !== '')
    : []
  if (list.length > 0) return list
  const single = typeof (v == null ? void 0 : v.worker_operation) === 'string' ? v.worker_operation.trim() : ''
  return single ? [single] : []
}

/**
 * 「你的工序」一行（issue #7749 / #9822）：工人档案上绑定的工序 —— 扫完码直接告诉他
 * 「这次系统替你选的是哪道」，不用他去比对工序名（绑定时就已经定下来了）。
 * 多道时如实列出「A / B」。
 *
 * <p>未绑定（集合为空 / 缺键）⇒ 整行**一个字节都不出现**（保持改前的屏）。</p>
 */
function workerOperationLine(v) {
  const names = workerOperationNames(v)
  return names.length > 0
    ? `<p class="wh5-sub" id="wh5-worker-operation">你的工序：${esc(names.join(' / '))}</p>`
    : ''
}

/**
 * 质检区块（issue #7162）：工人扫水洗唛后，在这一屏录判定、生成「质检单」。
 *
 * <p>口径（用户 2026-10-17 逐字）：「工人不能进入生意管家……只需要在小程序端扫码进入报工页后
 * 有入口进行质检即可」「质检等同发货工序一样，打包发货完成后生成发货单，质检完成后生成质检单」。</p>
 *
 * 🔴 三条硬约束：
 * ① 只在 `inspect` ∈ 页面集时渲染（逐人开；服务端 `/api/worker/quality/**` 同时做写准入，
 *    藏起 UI **不是**授权）；
 * ② **默认没问题**（issue #7749）：没有记录 ⇒ 显示「正常」，屏上**不出现「合格」**这个选项/状态；
 * ③ 只有一个动作 =【返工】+ 问题说明（必填；前端先拦一次不白跑网络，服务端 422 才是真判据）。
 *
 * <p>成品帘 = `view.position.order_item_id`（水洗唛是部位码 ⇒ 扫码已指到这一件），
 * 不逐工序、不重算报工数量。</p>
 */
function qualityBlock(state, view) {
  const { opened } = effectivePages(state)
  if (!opened.has(PAGE_INSPECT)) return ''
  const itemId = (view == null ? void 0 : (view.position == null ? void 0 : view.position.order_item_id))
  if (itemId === null || itemId === undefined || itemId === '') return ''

  const q = (state.quality != null ? state.quality : { loading: true, latest: null, records: [], error: null })
  const latest = (q.latest != null ? q.latest : null)
  const result = (_v20 => _v20 != null ? _v20 : null)((latest == null ? void 0 : latest.result))
  const pending = result === 'rework'
  const records = Array.isArray(q.records) ? q.records : []
  // 没有记录 = **默认没问题**（「正常」，不写「合格」）；返工记录未复检 ⇒ 「待复检」（复检通过才关闭）。
  // 🔴 「还没读到」≠「没有记录」：读面失败时不许说「正常」，也不许说「本件还没有质检记录」。
  const loadingOnly = q.loading === true && records.length === 0 && latest === null
  const errored = Boolean(q.error) && records.length === 0 && latest === null
  const stateText = loadingOnly
    ? '读取中'
    : errored
      ? '未读到'
      : pending ? QUALITY_STATE_LABELS.rework : ((QUALITY_STATE_LABELS[result] != null ? QUALITY_STATE_LABELS[result] : '正常'))
  const stateClass = loadingOnly || errored
    ? 'is-pending'
    : pending ? 'is-rework' : (result === 'scrap' ? 'is-scrap' : 'is-pass')
  const list = records.length > 0
    ? `<ul class="wh5-record-list" id="wh5-quality-records">${records.map((r) => qualityRecordView(r, stateText)).join('')}</ul>`
    : errored
      ? ''
      : q.loading
        ? '<p class="wh5-sub" id="wh5-quality-loading">质检记录读取中…</p>'
        : '<p class="wh5-sub" id="wh5-quality-empty">本件还没有质检记录（默认没问题；做工有问题才记）</p>'
  // 待复检 = 这一件已记做工返工、还没被复检关闭 ⇒ 只给复检两个动作（不再给普通「记返工」）
  const pendingNote = pending
    ? '<p class="wh5-sub" id="wh5-quality-pending">返工做好后在这里复检 —— 通过才关闭这条记录。</p>'
    : ''
  const actions = pending
    ? `<div class="wh5-q-actions" id="wh5-quality-recheck">
        <button id="wh5-quality-recheck-pass" class="wh5-primary" type="button"${q.rechecking ? ' disabled' : ''}>${q.rechecking ? '提交中…' : '复检通过'}</button>
        <button id="wh5-quality-recheck-open" class="wh5-ghost" type="button"${q.rechecking ? ' disabled' : ''}>复检仍有问题</button>
      </div>`
    : ''
  const errorText = q.error ? `<p class="wh5-error" id="wh5-quality-error" role="alert" aria-live="polite">${esc(q.error)}</p>` : ''
  const form = state.qualityForm ? qualityFormView(state) : ''

  return `<section class="wh5-card wh5-quality" id="wh5-quality">
    <div class="wh5-q-head">
      <span class="wh5-q-title">质检记录（做工）</span>
      <span class="wh5-q-state ${stateClass}" id="wh5-quality-state">${stateText}</span>
    </div>
    ${list}
    ${pendingNote}
    ${actions}
    ${errorText}
    ${form}
  </section>`
}

/**
 * 质检录入表单（issue #7749：**只有一个动作** —— 做工返工 + 问题说明）。
 *
 * <p>用户逐字「只提供一个返工选项，加一些备注说明即可」⇒ 不再有判定单选组（合格 / 报废都退场）；
 * 说明在提交时由装配层从 DOM 读值（不在 input 事件里重绘 ⇒ 每敲一个字不会丢焦点）。</p>
 *
 * <p>issue #7973：`recheck=true` = 复检时发现**仍有问题**（追加一条新判定）；文案随之改成「复检」，
 * 仍然只有一个动作、仍然必填，不多造第二个按钮。</p>
 */
function qualityFormView(state) {
  const f = (state.qualityForm != null ? state.qualityForm : {})
  const recheck = f.recheck === true
  const reasons = Array.isArray((state.quality == null ? void 0 : state.quality.reasons)) ? state.quality.reasons : []
  const selected = (f.reasonCode != null ? f.reasonCode : null)
  // 原因字典项（issue #7197 ①）：**点一下就选中**（车间戴手套，少打字）；再点同一项不取消 ——
  // 「没选」与「选了又反悔」是两种状态，取消等于让人多点一次，只会更费事。
  const chips = reasons.length > 0
    ? `<div class="wh5-q-reasons" id="wh5-quality-reasons">${reasons.map((r) => {
      const on = selected === r.code
      return `<button type="button" class="wh5-q-reason-chip${on ? ' is-on' : ''}" data-quality-reason="${esc(r.code)}" aria-pressed="${on ? 'true' : 'false'}">${esc(r.label)}</button>`
    }).join('')}</div>`
    : '<p class="wh5-sub" id="wh5-quality-reasons-empty">问题类型读取中…</p>'
  return `<div class="wh5-q-form" id="wh5-quality-form">
      <p class="wh5-sub" id="wh5-quality-hint">${recheck
        ? '这次复检记为「仍有问题」：点一项问题类型，提交后追加一条质检记录。'
        : '这次记为「做工返工」：点一项问题类型，提交后生成质检单。'}</p>
      <p class="wh5-label">问题类型（必选）</p>
      ${chips}
      <label class="wh5-label">补充说明（可不填）
        <textarea id="wh5-quality-reason" class="wh5-input" rows="2"
          placeholder="想补充细节就写在这里，例如：右帘下摆 10cm">${esc((f.reasonText != null ? f.reasonText : ''))}</textarea>
      </label>
      ${f.error ? `<p class="wh5-error" id="wh5-quality-form-error" role="alert" aria-live="polite">${esc(f.error)}</p>` : ''}
      <div class="wh5-q-actions">
        <button id="wh5-quality-submit" class="wh5-primary" type="button"${f.submitting ? ' disabled' : ''}>${f.submitting ? '提交中…' : (recheck ? '提交复检' : '提交质检')}</button>
        <button id="wh5-quality-cancel" class="wh5-ghost" type="button"${f.submitting ? ' disabled' : ''}>取消</button>
      </div>
    </div>`
}

/**
 * 成品入库失败提示（issue #10365）：报工已成功、但入库单没生成时，工人屏上不能只显示「已报工」。
 * 只由回执的 finished_inbound_error 触发；文案来自服务端，不猜原因。
 */
function finishedInboundErrorCard(state) {
  const message = state.finishedInboundError
  if (!message) return ''
  return `<section class="wh5-card" id="wh5-finished-inbound-error" role="status">
    <div class="wh5-set">成品入库没生成</div>
    <p class="wh5-sub" id="wh5-fi-error">${esc(message)}</p>
    <p class="wh5-sub">报工已成功，不影响计件；请把这条错误发给管理员核对成品入库。</p>
  </section>`
}

/**
 * 「成品入库」卡片（issue #7845）：**打包工序**扫码报工成功后出现在报工页顶部。
 *
 * <p>用户 2026-10-26 逐字：「只有打包工序绑定了成品帘入库，如果是打包工人，那扫码后除了自动报工，
 * 还需要生成成品入库单」「打包扫码报工时就需要确认质检结果和成品入库&打入库标签」。</p>
 *
 * <p>🔴 内容全部来自服务端（回执 {@code finished_inbound} / 再次扫码时的同名块）：
 * 质检结论 / 入库单号 / 仓位 / 标签逐行（`label.rows`），前端**不拼业务字段**。
 * 出库**不在本页**（用户同日裁定：打包 = 入库；出库留给发货 / 商家侧）—— 改前那个「出库」按钮
 * （#7762）已被本单撤下，`disabled` 兜底随之退场（连按钮都不渲染，服务端写面仍保留）。</p>
 */
function finishedInboundCard(state) {
  const w = state.finishedInbound
  if (!w) return ''
  // 第三轴（issue #8609）：**本机"有标签机"** 才渲染「打印入库标签」（判定走三态唯一出口
  // `capabilityShown`：`present` 缺键 ⇒ 隐藏；`unknown`（旧壳）⇒ 不隐藏；`absent`（无壳）⇒ 隐藏）。
  // 安卓一体机没有标签机（标签机是手持机那条链路）⇒ 整条动作行不渲染（不留空壳、不留死按钮）；
  // 卡片本身的信息面（入库单 / 仓位 / 标签行）照旧 —— 那是**数据**，与"本机能不能印"无关。
  const printAction = capabilityShown(terminalCapabilities(state), 'print')
    ? `<div class="wh5-fl-actions">
      <button id="wh5-fi-print" class="wh5-ghost" type="button">打印入库标签</button>
    </div>`
    : ''
  const label = (w.label != null ? w.label : {})
  const rows = (Array.isArray(label.rows) ? label.rows : []).map((row) => (
    `<div class="wh5-fl-row" data-label-key="${esc(row.label)}">`
    + `<span class="wh5-fl-k">${esc(row.label)}</span>`
    + `<span class="wh5-fl-v">${esc(row.value)}</span></div>`
  )).join('')
  // 质检：无记录 = 正常（与质检块的默认口径同一份：合格是默认态，不写「未检」吓人）
  const q = (w.quality != null ? w.quality : null)
  const quality = q ? `${(QUALITY_LABELS[q.result] != null ? QUALITY_LABELS[q.result] : '已检')}${q.reason ? `（原因：${q.reason}）` : ''}` : '正常'
  return `<section class="wh5-card wh5-finished-label" id="wh5-finished-inbound" aria-label="成品入库">
    <div class="wh5-set" id="wh5-fi-bin">成品入库 · 仓位 ${esc((w.bin_code != null ? w.bin_code : '未分配'))}</div>
    <p class="wh5-sub" id="wh5-fi-quality">质检：${esc(quality)}</p>
    ${w.inbound_no ? `<p class="wh5-sub" id="wh5-fi-no">入库单 ${esc(w.inbound_no)}</p>` : ''}
    <div class="wh5-fl-rows" id="wh5-fl-rows">${rows}</div>
    ${printAction}
  </section>`
}

/**
 * 返工区块（issue #7860）—— **任一工序工人**扫水洗唛后都能报，不看打包工序、不看 `inspect` 页。
 *
 * <p>用户 2026-10-26 逐字：「质检不能绑定死打包工序，需要允许任一工序工人报返工」
 * 「报返工的那个工序不能计件的，只报返工，生成返工单」；追问「刚自动记的那一笔怎么处理」时
 * 选「把刚自动记的那一笔改记为返工（回退进度与计件）」。</p>
 *
 * 🔴 三条硬约束：
 * ① **不按页面键门控**（与质检区块相反）：报返工是「这件没做好」的事实上报，任何一个工位都可能第一时间发现；
 * ② 只有一个动作 =【报返工】+ 问题说明（必填）；提交后服务端改记报工三态并生成返工单；
 * ③ 只在这一屏**能定位到一件**时渲染（`position.order_item_id`）—— 没有件就没有可改记的账。</p>
 */
function reworkBlock(state, view) {
  const itemId = (view == null ? void 0 : (view.position == null ? void 0 : view.position.order_item_id))
  if (itemId === null || itemId === undefined || itemId === '') return ''
  // 旧后端 / 服务未接线 ⇒ 没有 `rework_records` 键：不摆空壳，也不谎报「这一件没有返工」
  if (!Array.isArray((view == null ? void 0 : view.rework_records))) return ''
  const records = view.rework_records
  const open = openReworkRecord(view)
  const head = open
    ? `<span class="wh5-q-state is-rework" id="wh5-rework-state">${esc(REWORK_STATUS_LABELS[open.status])}</span>`
    : ''
  const list = records.length > 0
    ? `<ul class="wh5-record-list" id="wh5-rework-records">${records.map(reworkRecordView).join('')}</ul>`
    : '<p class="wh5-sub" id="wh5-rework-empty">本件没有返工记录 · 布料/来料有问题点页头「报返工」</p>'
  const openNo = open && typeof open.rework_no === 'string' ? open.rework_no.trim() : ''
  const openNote = open
    ? `<p class="wh5-sub" id="wh5-rework-open">${openNo ? `返工单 ${esc(openNo)}：` : ''}处理完后才能再报（车间在「返工单」里完成或取消）。</p>`
    : ''
  return `<section class="wh5-card wh5-rework" id="wh5-rework">
    <div class="wh5-q-head"><span class="wh5-q-title">返工记录（布料）</span>${head}</div>
    ${list}
    ${openNote}
    ${state.reworkForm ? reworkFormView(state) : ''}
  </section>`
}

/** 件级返工记录里的**未完结**一张（issue #7973）：draft / in_progress = 车间还没处理完。 */
function openReworkRecord(view) {
  const records = Array.isArray((view == null ? void 0 : view.rework_records)) ? view.rework_records : []
  return (_v21 => _v21 != null ? _v21 : null)(records.find((r) => (r == null ? void 0 : r.status) === 'draft' || (r == null ? void 0 : r.status) === 'in_progress'))
}

/** 质检是否「待复检」（最新判定 = 做工返工、还没被复检关闭）。页头入口与记录卡共用这一份判据。 */
function qualityPending(state) {
  return (state == null ? void 0 : (state.quality == null ? void 0 : (state.quality.latest == null ? void 0 : state.quality.latest.result))) === 'rework'
}

/** 记录时刻：`2026-10-27T14:32:00+08:00` ⇒ `2026-10-27 14:32`（缺值 / 太短 ⇒ ''）。
 *  带时区（Z / ±HH:MM）换算到业务时区 Asia/Shanghai（issue #10337 F-06），统一走 businessTime（#10439）。 */
function recordTime(value) {
  return businessDateTimeText(value)
}

/** 记录数量写法：`2.00` ⇒ `2`（记录行只做「数字本身的写法」，不做任何聚合）。 */
function recordQty(value) {
  if (value === null || value === undefined || value === '') return ''
  const num = Number(value)
  return Number.isFinite(num) ? String(num) : ''
}

/** 一条返工记录：工序 ×数量 / 时间 / 原因 / 单号 · 报工人 · 状态（缺值整项不渲染）。 */
function reworkRecordView(r) {
  const name = typeof (r == null ? void 0 : r.logical_name) === 'string' && r.logical_name.trim()
    ? r.logical_name.trim()
    : (typeof (r == null ? void 0 : r.operation_name) === 'string' ? r.operation_name.trim() : '')
  const qty = recordQty((r == null ? void 0 : r.qty))
  const time = recordTime((r == null ? void 0 : r.created_at))
  const reason = typeof (r == null ? void 0 : r.reason) === 'string' ? r.reason.trim() : ''
  const no = typeof (r == null ? void 0 : r.rework_no) === 'string' ? r.rework_no.trim() : ''
  const who = typeof (r == null ? void 0 : r.worker_name) === 'string' ? r.worker_name.trim() : ''
  const status = (_v22 => _v22 != null ? _v22 : '')(REWORK_STATUS_LABELS[(r == null ? void 0 : r.status)])
  const meta = [no ? `返工单 ${no}` : '', who, status].filter(Boolean).join(' · ')
  return `<li class="wh5-record">
      <div class="wh5-record-top">
        <span class="wh5-record-title">${esc(name ? `${name}${qty ? ` ×${qty}` : ''}` : '返工')}</span>
        ${time ? `<span class="wh5-record-time">${esc(time)}</span>` : ''}
      </div>
      ${reason ? `<p class="wh5-q-reason">${esc(reason)}</p>` : ''}
      ${meta ? `<p class="wh5-q-meta">${esc(meta)}</p>` : ''}
    </li>`
}

/** 一条质检记录：判定 / 时间 / 原因 / 检验人（缺值整项不渲染，不印占位）。 */
function qualityRecordView(r, latestLabel) {
  const label = (_v23 => _v23 != null ? _v23 : '')(QUALITY_LABELS[(r == null ? void 0 : r.result)])
  // 块头已经写着当前结论（如「正常」）⇒ 同一句不在记录行里再印一遍（§31 P2 信息不重复）；
  // 历史里与当前结论**不同**的行（返工 → 合格）照旧带标签，否则看不出这条是什么。
  const showLabel = label !== '' && label !== latestLabel
  const time = recordTime((r == null ? void 0 : r.inspected_at))
  // 原因（issue #7197 ①）：字典项中文名 + 自由补充；**存量自由文本**原样显示，不猜它属于哪个字典项
  const reasonLabel = typeof (r == null ? void 0 : r.reason_label) === 'string' ? r.reason_label.trim() : ''
  const reasonNote = typeof (r == null ? void 0 : r.reason) === 'string' ? r.reason.trim() : ''
  const reason = reasonLabel && reasonNote
    ? `${reasonLabel}（${reasonNote}）`
    : (reasonLabel || reasonNote)
  const who = typeof (r == null ? void 0 : r.inspector_name) === 'string' ? r.inspector_name.trim() : ''
  return `<li class="wh5-record">
      <div class="wh5-record-top">
        ${showLabel ? `<span class="wh5-record-title">${esc(label)}</span>` : ''}
        ${time ? `<span class="wh5-record-time">${esc(time)}</span>` : ''}
      </div>
      ${reason ? `<p class="wh5-q-reason">${esc(reason)}</p>` : ''}
      ${who ? `<p class="wh5-q-meta">检验人 ${esc(who)}</p>` : ''}
    </li>`
}

/** 返工录入表单（issue #7860）：只有一个动作 —— 返工 + 问题说明（必填）。 */
function reworkFormView(state) {
  const f = (state.reworkForm != null ? state.reworkForm : {})
  return `<div class="wh5-q-form" id="wh5-rework-form">
      <label class="wh5-label">问题说明（必填）
        <textarea id="wh5-rework-reason" class="wh5-input" rows="2"
          placeholder="例如：布面污渍 / 布料破洞 / 色差">${esc((f.reasonText != null ? f.reasonText : ''))}</textarea>
      </label>
      ${f.error ? `<p class="wh5-error" id="wh5-rework-form-error" role="alert" aria-live="polite">${esc(f.error)}</p>` : ''}
      <div class="wh5-q-actions">
        <button id="wh5-rework-submit" class="wh5-primary" type="button"${f.submitting ? ' disabled' : ''}>${f.submitting ? '提交中…' : '提交返工'}</button>
        <button id="wh5-rework-cancel" class="wh5-ghost" type="button"${f.submitting ? ' disabled' : ''}>取消</button>
      </div>
    </div>`
}

function mainView(state) {
  const v = state.view
  const op = v.operation
  // 🔴 工序未确定（本套工序都已被领走 / 服务端推断不出待领工序）⇒ **只给结论，不给开工按钮**。
  // 改前这里直接读 `op.unit_price` ⇒ TypeError（页面白屏）；而「回执驱动的一屏」正好会走到这个形态
  // （`set_completed:true` / `next_operation:null`）⇒ 必须显式分支（防呆⑤ 的记账侧那一半）。
  if (!op) {
    // 多道工序（issue #9822）：**多道都有活**时服务端只下发他自己那几道候选、不给结论
    // （`worker_operation_state=select`）⇒ 屏上就地给选择器，由工人选一道再去报工。
    // 单道 / 未绑定 ⇒ 与改前逐字一致（不出这个选择器）。
    const boundNames = workerOperationNames(v)
    const candidates = ((v.alternatives != null ? v.alternatives : [])).filter((c) => c && c.operation_id)
    const pickerLabel = boundNames.length > 1
      ? '你的工序有好几道都能报：点哪道就领哪道（只列你绑定的）'
      : '本件还有几道待做：点哪道就领哪道'
    const boundPicker = candidates.length > 0
      ? `<div class="wh5-pick" id="wh5-op-picker" role="group" aria-label="选工序">
        <span class="wh5-pick-label">${pickerLabel}</span>
        ${candidates.map((c) => `<button data-operation-id="${esc(c.operation_id)}" class="wh5-op-choice" aria-pressed="false" type="button">${esc(c.logical_name)}</button>`).join('')}
      </div>`
      : ''
    return `${header(state)}
    ${finishedInboundCard(state)}
    ${finishedInboundErrorCard(state)}
  <section class="wh5-card">
    <h1 class="wh5-title" id="wh5-main-title">报工详情</h1>
    ${orderInfoBlock(v)}
    ${orderModifiedNotice(v)}
    <div class="wh5-set" id="wh5-set">第 ${esc(v.set_no)} 套 · ${esc((_v24 => _v24 != null ? _v24 : '')((v.position == null ? void 0 : v.position.position_name)))}</div>
    ${ternLine(v)}
    ${boundPicker}
    ${v.completed === true
      ? '<p class="wh5-done" id="wh5-completed">本套工序都已报工</p>'
      : boundPicker
        ? ''
        : boundNames.length > 0
          ? `<p class="wh5-sub" id="wh5-no-operation">你的工序是「${esc(boundNames.join(' / '))}」：本件${v.worker_operation_state === 'done' ? '的这道已经做完' : '没有这道工序'}，不用报工。</p>`
          : '<p class="wh5-sub" id="wh5-no-operation">这道工序还没确定，先找车间主管确认由谁做（现在不会记账）。</p>'}
    ${workerOperationLine(v)}
    ${qualityBlock(state, v)}
    ${reworkBlock(state, v)}
    ${overviewView(v)}
    ${cutPlanView(v)}
    ${state.notice ? `<p class="wh5-notice" id="wh5-notice" role="status" aria-live="polite">${esc(state.notice)}</p>` : ''}
    ${state.error ? `<p class="wh5-error" id="wh5-error" role="alert" aria-live="polite">${esc(state.error)}</p>` : ''}
  </section>`
  }
  // 工序选择器（issue #6635，用户 2026-10-10 裁定 = 选项 A）：扫完码把**本套/本部位的全部待领工序**
  // 列出来（含系统推断的那道，默认选中）——「我这次做的是另一道」是**正常动作**，不是例外。
  // 点别的候选 ⇒ 走既有的**一键改**（`GET /scan?operation_id=…`，归属仍由服务端校验；防呆④ 一字不动）；
  // 点当前那道 ⇒ 不重发请求（装配层的绑定里 no-op，见 frontend/bmini-app/report-h5/src/app.mjs）。
  //
  // 🔴 改前的形态（已撤，不要改回去）：候选只挂在「不是这道？」这行小字下 —— 而车间工序本来就
  // **不按固定顺序**做（用户 2026-10-10 逐字：「工人无法选取某个工序报工，因为工序不是固定顺序的」）。
  //
  // 🔴 issue #7749：工人**绑定了工序**时服务端已自动选中 ⇒ 不出选择器（alternatives 也恒为空）。
  //    显式判 `!v.worker_operation` 是刻意的双保险：绑定工人不该看到「改报别的工序」的入口。
  const candidates = [op, ...((v.alternatives != null ? v.alternatives : []))].filter((c) => c && c.operation_id)
  // 单道绑定 ⇒ 不出选择器（双保险：不让绑定工人改报别人的活）；多道 / 未绑定 ⇒ 照旧出
  const picker = workerOperationNames(v).length !== 1 && candidates.length > 1
    ? `<div class="wh5-pick" id="wh5-op-picker" role="group" aria-label="选工序">
        <span class="wh5-pick-label">选工序（点哪道就领哪道）</span>
        ${candidates.map((c) => {
          const on = c.operation_id === op.operation_id
          return `<button data-operation-id="${esc(c.operation_id)}" class="wh5-op-choice${on ? ' is-on' : ''}" aria-pressed="${on}" type="button">${esc(c.logical_name)}</button>`
        }).join('')}
      </div>`
    : ''
  return `${header(state)}
  ${finishedInboundCard(state)}
  ${finishedInboundErrorCard(state)}
  <section class="wh5-card">
    <h1 class="wh5-title" id="wh5-main-title">报工详情</h1>
    ${orderInfoBlock(v)}
    ${orderModifiedNotice(v)}
    <div class="wh5-set" id="wh5-set">第 ${esc(v.set_no)} 套 · ${esc((_v25 => _v25 != null ? _v25 : '')((v.position == null ? void 0 : v.position.position_name)))}</div>
    ${ternLine(v)}
    ${workerOperationLine(v)}
    <div class="wh5-op" id="wh5-operation">${esc(operationDisplayName(op))}</div>
    <div class="wh5-qty" id="wh5-qty">应做 ${fmtQty(op.qty)} ${esc((op.unit != null ? op.unit : ''))}</div>
    ${batchBlock(state, v)}
    ${picker}
    ${v.completed === true ? '<p class="wh5-done" id="wh5-completed">本套工序都已报工</p>' : ''}
    ${state.notice ? `<p class="wh5-notice" id="wh5-notice" role="status" aria-live="polite">${esc(state.notice)}</p>` : ''}
    ${state.error ? `<p class="wh5-error" id="wh5-error" role="alert" aria-live="polite">${esc(state.error)}</p>` : ''}
    ${reportButton(state, v)}
    ${currentSpecBlock(v)}
    ${qualityBlock(state, v)}
    ${reworkBlock(state, v)}
    ${qualityOnlyNote(state, v)}
    ${overviewView(v, (_v26 => _v26 != null ? _v26 : null)((v.position == null ? void 0 : v.position.order_item_id)))}
    ${cutPlanView(v)}
  </section>`
}

/**
 * 「本部位生产信息」（母单 #6901，用户诉求：「工人需要这些信息 + 商品信息来决定如何生产」）。
 *
 * <p>数据**只**来自服务端下发的部位对象（`set_overview.positions[]`，键 = `ProductionService
 * #orderSpecByItemId` 的单一取数）—— 页面不另取一份、不算第二份。标签 / 单位 / 数值格式化走
 * **共享** `position-spec.mjs`（与机台屏同一份；本文件零标签表）。</p>
 *
 * <p>🔴 <b>缺值不渲染该行</b>（工人端不摆「批号 —」这种空占位，与精裁清单的 `component` /
 * `batch_no` 同款）；行数恒等于「该部位真有值的规格数」⇒ 一张老单（空快照）不会多出一片空网格。
 * 绝不出现 `undefined` / `null` / `NaN`（三者都由 `formatSpecValue` 归到 `EMPTY` ⇒ 整行跳过）。</p>
 *
 * <p>两态都挂（`mainView` 与 `overviewView`）⇒ 扫后一屏与「本套工序」里每个部位都能看到自己的规格。
 * 服务端到达之前（报工回执等**不带**规格的响应）⇒ 没有任何行 ⇒ 整块（含标题）**一个字节都不出现**。</p>
 */
function positionSpecBlock(p) {
  const rows = specRows(p)
  if (rows.length === 0) return ''
  const items = rows
    .map((row) => `<div class="wh5-spec-row"><dt>${esc(row.label)}</dt><dd>${esc(row.text)}</dd></div>`)
    .join('')
  return `<dl class="wh5-spec" id="wh5-position-spec"><div class="wh5-spec-title">本部位生产信息</div>${items}</dl>`
}

/**
 * 部位级备注（issue #5685）：商家在**订单行**（`processingInfo.remark`）上写的「这个数字怎么来的」，
 * 由服务端随 `set_overview.positions[].remark` 下发 —— 工人扫一次就在**该部位**标题下看见。
 *
 * <p>🔴 <b>缺值不渲染</b>：`null` / 缺键 / 空串 / 纯空白 ⇒ 返回空串 ⇒ 整行**一个字节都不出现**
 * （绝不渲染「部位备注：undefined / null」这种假数据，也不留空行）。</p>
 * <p>文本是商家自由文本 ⇒ 一律 `esc()` 转义；换行/溢出由 `.wh5-ov-remark` 负责（窄屏可读）。</p>
 */
function positionRemark(p) {
  const text = typeof (p == null ? void 0 : p.remark) === 'string' ? p.remark.trim() : ''
  return text ? `<p class="wh5-ov-remark">部位备注：${esc(text)}</p>` : ''
}

/**
 * 本套工序明细（issue #4967 交付物 2）：**本套 → 部位 → 工序**，工人一眼看到「这一套还有哪几道没做」。
 *
 * <p>数据**只**来自服务端解析响应的 `set_overview`（`ProductionScanService#setOverview`）——
 * 页面**不**自己聚合、也不另拉一份工序列表再按套重排（那就是第二份口径，两处迟早不同）。
 * 与「这次领哪一道」同一次请求 ⇒ 工人扫一次就看全。</p>
 *
 * <p>🔴 <b>缺值不渲染</b>：`set_overview` 缺失 / `positions` 为空 / 某道工序缺 `operation_id`
 * ⇒ 整块（或该行）**不出现**，绝不渲染「undefined 米 / ¥NaN」这种假数据。
 * 🔴 工人端**不展示计件单价**（issue #10070，用户逐字「另外不要展示计件单价」）：
 * 既不渲染 `unit_price`，也不渲染「未定价」占位（服务端读面仍保留该键给商家端）。</p>
 */
function overviewView(v, excludeOrderItemId = null) {
  const positions = (v == null ? void 0 : (v.set_overview == null ? void 0 : v.set_overview.positions))
  if (!Array.isArray(positions) || positions.length === 0) return ''
  const groups = positions
    .map((p) => {
      const ops = ((_v27 => _v27 != null ? _v27 : [])((p == null ? void 0 : p.operations))).filter((o) => (o == null ? void 0 : o.operation_id))
      if (ops.length === 0) return ''
      const rows = ops
        .map((o) => {
          // 报工人（issue #10070）：只显示服务端给的 workers（normal 报工去重、首次报工时间序）；
          // 报工时间（issue #10247）：最近一次 normal 报工的 reported_at；
          // 缺值 / 空数组 ⇒ 不渲染（不摆空占位、不猜）。整行完整显示，不折叠。
          const workers = (Array.isArray(o.workers) ? o.workers : [])
            .filter((n) => typeof n === 'string' && n.trim() !== '')
            .map((n) => n.trim())
          const reportedAt = recordTime(o.reported_at)
          const metaParts = []
          if (workers.length > 0) metaParts.push(`<span class="wh5-ov-worker-names">报工人：${esc(workers.join('、'))}</span>`)
          if (reportedAt !== '') metaParts.push(`<span class="wh5-ov-reported-at">报工时间：${esc(reportedAt)}</span>`)
          const workersLine = metaParts.length > 0
            ? `<div class="wh5-ov-workers">${metaParts.join('')}</div>`
            : ''
          // 状态与已报数量让工人区分「还没报 / 已报过」——两者都要看得见
          const claimed = o.status === 'done'
          return `<li class="wh5-ov-op${claimed ? ' is-done' : ''}">
          <span class="wh5-ov-name">${esc((o.logical_name != null ? o.logical_name : ''))}</span>
          <span class="wh5-ov-qty">应做 ${fmtQty(o.qty)} ${esc((o.unit != null ? o.unit : ''))}</span>
          <span class="wh5-ov-status">${claimed ? '已报工' : '待报工'}</span>
          <span class="wh5-ov-done">已报 ${fmtQty(o.done_qty)} ${esc((o.unit != null ? o.unit : ''))}</span>
          ${workersLine}
        </li>`
        })
        .join('')
      return `<div class="wh5-ov-pos">
        <div class="wh5-ov-pos-name">${esc((_v28 => _v28 != null ? _v28 : '')((p.position_name != null ? p.position_name : p.position_kind)))}</div>
        ${p.order_item_id === excludeOrderItemId ? '' : positionSpecBlock(p)}
        ${positionRemark(p)}
        <ul class="wh5-ov-ops">${rows}</ul>
      </div>`
    })
    .join('')
  if (!groups) return ''
  return `<section class="wh5-overview" id="wh5-set-overview">
    <div class="wh5-ov-title">第 ${esc(v.set_no)} 套 · 本套工序</div>
    ${groups}
  </section>`
}

/**
 * 精裁输出清单（issue #5693）—— 给裁床的「**裁多长（米）× 几片**」。
 *
 * <p>数据**只**来自服务端解析响应的 `set_overview.cut_plan`（后端唯一实现
 * `ProcessingSetReadService`），与商家端加工单详情**同一份** —— 页面不算法、不算第二份、
 * 不做单位换算（`meters / panels` 由服务端按 `CuttingPlanCalculator` 的同一份分解给出）。</p>
 *
 * <p>🔴 <b>缺值不渲染假数据</b>：`panel_count` / `panel_length_m` 任一为 `null`
 * （算料没给用料米数或幅数）⇒ 该项显示 `—`，**不**显示 0 / 1；`fabric_meters` 为 `null`
 * 同理。`missing_reason` 只在真缺时渲染一行小字（「缺什么」要看得见）。
 * `cut_plan` 缺失 / 非数组 / 为空 ⇒ 整块**一个字节都不出现**。</p>
 *
 * <p><b>派工指定批次（issue #6754）</b>：`batch_no` = 这一行「**从哪一批裁**」（真值源 = 批次消耗台账，
 * 与商家端精裁清单、工人端部位规格面**同一份**取数）—— 裁床据此去拿料。**未指派（`null`）
 * ⇒ 这一格不渲染**（与上面的 `component` 同款：工人端只摆「照着干活要用」的信息，不摆空占位；
 * 服务端也只在真指派过时才给值）。</p>
 *
 * <p><b>从该批裁多少布（issue #7722）</b>：`batch_meters` 与 `batch_no` **同一份取数**（台账净额）
 * ⇒ 这一格显示「批次 PC-… · 裁 12.30 米」，工人一眼知道**裁哪一批、这一批裁多少**。
 * 两者任一缺失 ⇒ 该子项不渲染（不造 0 米、不摆空占位）。</p>
 */
function cutPlanView(v) {
  const rows = Array.isArray((v == null ? void 0 : (v.set_overview == null ? void 0 : v.set_overview.cut_plan)))
    ? v.set_overview.cut_plan.filter((r) => r && r.order_item_id)
    : []
  if (rows.length === 0) return ''
  const items = rows
    .map((r) => {
      const name = (_v29 => _v29 != null ? _v29 : '')((r.position_name != null ? r.position_name : r.position_kind))
      const component = typeof r.component === 'string' && r.component.trim() ? ` · ${esc(r.component)}` : ''
      const size =
        r.panel_length_m === null || r.panel_length_m === undefined || r.panel_count === null || r.panel_count === undefined
          ? '—'
          : `${fmtQty(r.panel_length_m)} 米 × ${esc(String(r.panel_count))} 片`
      const meters =
        r.fabric_meters === null || r.fabric_meters === undefined ? '—' : `${fmtQty(r.fabric_meters)} 米`
      const reasonText = workerMissingReason(r.missing_reason)
      const reason = reasonText === ''
        ? ''
        : `<p class="wh5-cut-reason">${esc(reasonText)}</p>`
      // 派工指定批次（issue #6754）+ 从该批裁多少布（issue #7722）：未指派 / 作废后净额归零
      // ⇒ `null` ⇒ 这一格不出现（与 `component` 同款；工人端不摆「批次 —」这种空占位）
      const batch = typeof r.batch_no === 'string' && r.batch_no.trim() ? esc(r.batch_no.trim()) : ''
      const batchMeters =
        r.batch_meters === null || r.batch_meters === undefined ? '' : ` · 裁 ${fmtQty(r.batch_meters)} 米`
      return `<li class="wh5-cut-row">
        <span class="wh5-cut-size">裁 ${size}</span>
        <span class="wh5-cut-name">${esc(name)}${component}</span>
        <span class="wh5-cut-meters">用料 ${meters}</span>
        ${batch ? `<span class="wh5-cut-batch">批次 ${batch}${batchMeters}</span>` : ''}
        ${reason}
      </li>`
    })
    .join('')
  return `<section class="wh5-cutplan" id="wh5-cut-plan">
    <div class="wh5-cut-title">精裁输出（裁多长 × 几片）</div>
    <ul class="wh5-cut-rows">${items}</ul>
  </section>`
}

/**
 * 闲置登出兜底分钟数 = 与服务端**同源**的全局默认（`WorkerSessionService.DEFAULT_IDLE_MINUTES`，43200 = 30 天）。
 *
 * 🔴 改前的兜底是 `15`（字面）：与服务端「全局默认 = 30 天」（2026-10-07 用户裁定「延长到 1 个月」；
 * 上一版一周）**不符** ⇒ 只在「拿不到 `idle_minutes`」时生效的一条路径上，前端会比服务端早
 * **43185 分钟**把工人踢出（页面上是"无缘无故要我重登"）。正常链路服务端**恒回** `idle_minutes`
 * （登录 / 续期 / `me` 三个响应都带），所以它只影响降级路径 —— 但降级路径的字面值**必须**与服务端同源，
 * 否则就是第二份会漂的默认值。
 */
export const DEFAULT_WORKER_IDLE_MINUTES = 43200

/**
 * 渲染整页（返回 HTML 串；调用方负责 `root.innerHTML = ...`）。
 *
 * @param {object} state 状态机当前态
 * @param {object} [view] 服务端解析结果（省略则用 `state.view`）
 */
/**
 * 成品入库标签的**页内纸面**（50mm × 70mm，V197 / issue #7762；issue #10075 改为当前页抓屏隔离）。
 *
 * <p>为什么不是整页打印：`@page` 是**文档级**声明 —— 放进共用样式会把其它页也按 50×70 印。
 * 这里只渲染一个平时隐藏的纸面，打印一瞬由 `wh5-fi-printing` 把其余节点 `display:none`
 * （与 #7761 成品出库单同机制）；`@page` 只放在本页专属的 `wash-label.css`。</p>
 *
 * <p>返回纯字符串 ⇒ 可零浏览器单测（判据：行序 = 服务端下发顺序、缺值行不出现、<b>成品入库标签不印短码</b> ——
 * issue #8673 用户 2026-11-04「短码还在？移除掉」；水洗唛的短码/二维码走另一条打印链）。</p>
 */
export function washLabelSheet(w) {
  if (!w) return ''
  const label = (w.label != null ? w.label : {})
  const rows = (Array.isArray(label.rows) ? label.rows : []).map((row) => (
    `<div class="wh5-fl-row"><span class="wh5-fl-k">${esc(row.label)}</span><span class="wh5-fl-v">${esc(row.value)}</span></div>`
  )).join('')
  const qrValue = label.qr_value == null ? '' : String(label.qr_value).trim()
  const qr = qrValue === ''
    ? ''
    : `<div class="wh5-fl-qr">${qrSvg(qrValue)}</div>`
  return `<section id="wh5-wash-label-sheet" class="wh5-finished-label wh5-label-sheet" data-print-root aria-hidden="true">
    <div class="wh5-fl-rows">${rows}</div>${qr}
  </section>`
}

export function renderPage(state, view = state.view) {
  const s = { ...state, view: (view != null ? view : state.view) }
  if (s.bootError) return bootErrorView(s)
  if (!s.worker) return loginView(s)
  // 🔴 **不硬拦截**（2026-09-29 用户逐字改判，口径以 B 端 H5 为准）：
  // `report` ∉ `pages` **不再**挡页面 —— 页面照旧渲染、照旧可用（扫水洗唛 / 报工都能用），
  // 只在页头挂一条**非阻断**提示（`pageNoticeBanner`，两态共用）。页面开关的语义 =
  // **菜单 / 入口显隐**，不是「访问被挡」；真正的准入仍在服务端 `/api/worker/**`。
  if (!s.view) return scanView(s)
  if (s.mode === 'select' && ((s.view.needs_selection != null ? s.view.needs_selection : [])).length > 0) return selectView(s)
  return mainView(s) + washLabelSheet(s.finishedInbound)
}
