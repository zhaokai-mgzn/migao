// case_ids: PG-018, BM-006, DF-017
//
// 一体机「裁高计算」（母单 #5161；设计 docs/design/cutting-height-config-and-terminal.md §2.6）。
// 文案（2026-10-10 用户裁定，issue #6635）：屏上/入口一律叫「裁高计算」——「机台模式」是内部叫法。
// 🔴 2026-11-05（issue #8683）：**屏上标题也去掉端名「（一体机）」** —— 手持标签机现在也能进这页
// （终端仓 #56 / #57），入口与页面标题必须同一句话（否则点之前一个词、点之后两个词，落差更显眼）。
// 类级判据 = frontend/bmini-app/report-h5/tests/worker-h5-no-device-name-copy.test.mjs。
//
// 形态（用户 2026-09-29 逐字裁定）：机器旁一块屏 + 一把**有线扫码枪**（= HID 键盘楔）。
//   扫生意管家自己的水洗唛（部位级码 `/s/<短码>` 或 token）⇒ **同一屏**给出
//   ①订单详情 ②裁高值大字「请在机器屏输入 X.XXX 米」③ 扫码自动报工（不满足自动条件时保留【完成】手点）；
//   另可进「裁高计算器」看命中项明细并手改**本次显示**。
//
// 🔴 本包**不写机器**（裁定①「下发先不做」）：不开串口、不发 Modbus、不写下发 —— 任何路径都不
//    产出「下发」这个动作面（判据 = tests/worker-h5-machine.test.mjs 的写面守卫）。
// 🔴 本包**不做**手机 ↔ 一体机联动（裁定②）：没有 SSE / 轮询 / 工位焦点。
// 🔴 裁高值**由服务端算**（复用 CuttingHeightConfigService.preview）：
//    本文件只做「渲染 + 本次显示的手改合计」，**不重算命中**（命中口径只有服务端一份）。
//    手改按裁定⑧**只改本次显示**：不落库、不留痕，刷新即回规则值。
// 🔴 **报工**（2026-09-29 追加裁定「一体机本期要做报工，且是一条链」）：扫水洗唛 ⇒ 同一屏出
//    ①订单详情 ②裁高值（大字）③ 满足 #7845 判据时扫码自动报工；否则保留【完成】手点。落法**照既有实现**：
//    调既有 `POST /api/worker/production/scan/complete`（工人页现用入口），**工序由服务端推断**。
//    前端**只发 token + 幂等键**：数量 / 工序 / 身份（计件归属）一律由服务端定 ——
//    手改的裁高取舍**不进**报工请求（报工与「给机器输值」是两件事）。
//
// 零依赖、零构建：纯函数（可被 `node --test` 直接钉住，无需 DOM）。

// 工序显示名走**唯一**口径（issue #4963）；模块位置在 issue #6306 迁进树内（`src/shared/`）——
// 原先住仓根 `frontend/shared/`（发布集之外）⇒ 线上被 SPA 兜底接成 `200 text/html` ⇒ 整页白屏。
import { operationDisplayName } from './shared/operation-display.mjs'
// 部位规格的标签 / 单位 / 格式化口径走**唯一一份**（母单 #6901）：报工屏（`render.mjs`）与机台屏
// （本文件）共用 `position-spec.mjs`，两屏各写一份必然漂移（本仓反复复发的形态）。
// `EMPTY` / `fmtNumber` / `dataOr` / `digitsOf` 由本模块**原样转出**（既有 import 点一字不动）。
import {
  dataOr,
  DEFAULT_DIGITS,
  digitsOf,
  EMPTY,
  esc,
  fmtNumber,
  formatSpecValue,
  POSITION_SPEC_KEYS,
} from './position-spec.mjs'

export { dataOr, DEFAULT_DIGITS, digitsOf, EMPTY, fmtNumber } from './position-spec.mjs'

/**
 * 「去报工页」出口（issue #6635）：机台那台屏被本机预设钉在裁高页（`?page=cut_calc`）后，
 * 工人临时要报普通工时得有**一条**出路 —— `keep=1` = **只本次**，绝不把机台的预设改掉
 * （改掉 ⇒ 这台屏下次开机就不再是机台模式了）。见 frontend/bmini-app/report-h5/src/scan-input.mjs。
 */
export const MACHINE_REPORT_HREF = './?page=report&keep=1'



/**
 * 登录页出口（issue #6667 第 1 条，P0）：机台那台屏**没有登录面**，未登录时只显示
 * 「请先用工号 + PIN 登录」而屏上**没有任何可点的登录入口** ⇒ 车间里盯着这块屏的人无路可走。
 *
 * 修法 = 给一条**真的**链接（`/w/` 才是登录那一页；机台页是同一静态根下的另一张页）。
 * 🔴 不把登录表单搬进机台页：本页刻意零文本输入元素（扫码枪的字符不被输入法吃掉，
 * 见 `createScanBuffer` 与 machine.html 的头注释）—— 搬进来等于把那条护栏拆掉。
 */
export const MACHINE_LOGIN_HREF = './'

/**
 * 本次显示值 = 成品高 + Σ(勾选项 × direction)。
 *
 * 🔴 **只影响本次显示**（裁定⑧：不落库、不留痕；刷新回规则值）—— 权威值永远是服务端的
 * `cutting_height`（页面同时显示「规则值」）。不做勾选（默认全勾）时本函数必须与服务端值相等
 * （判据见 tests：`不勾选 ⇒ 本次值 == 服务端值`）。
 *
 * 实现按**显示精度做整数运算**（每个加数先按 digits 定点），避免二进制浮点把 2.700+0.0625+…
 * 算成 3.0274999999999994 而显示成 3.027（服务端 BigDecimal 给的是 3.028）。
 */
export function machineTotal(position, unchecked = []) {
  const base = (position == null ? void 0 : position.base)
  if (base === null || base === undefined) return null
  const unit = 10 ** digitsOf(position)
  const scale = (v) => Math.round(Number(v) * unit)
  let scaled = scale(base)
  for (const hit of (_v1 => _v1 != null ? _v1 : [])((position == null ? void 0 : position.hits))) {
    if (unchecked.includes((hit == null ? void 0 : hit.key))) continue
    const value = Number((hit == null ? void 0 : hit.value))
    if (!Number.isFinite(value)) continue
    scaled += ((hit == null ? void 0 : hit.direction) === 'subtract' ? -1 : 1) * scale(value)
  }
  return scaled / unit
}

/** 手改过没有（勾选状态 ≠ 服务端的全命中）。 */
export function isEdited(position, unchecked = []) {
  return unchecked.length > 0
}

/** 命中项行（服务端预勾 = 全部命中项；`unchecked` = 工人本次取消的）。 */
export function hitRows(position, unchecked = []) {
  return ((_v2 => _v2 != null ? _v2 : [])((position == null ? void 0 : position.hits))).map((hit) => ({
    key: (hit == null ? void 0 : hit.key),
    name: dataOr((hit == null ? void 0 : hit.name)),
    value: (hit == null ? void 0 : hit.value),
    direction: (hit == null ? void 0 : hit.direction) === 'subtract' ? 'subtract' : 'add',
    heightJoin: (hit == null ? void 0 : hit.height_join) === true,
    checked: !unchecked.includes((hit == null ? void 0 : hit.key)),
  }))
}

/** 未配置取值的项（服务端 `misses[].reason='unresolved'`）—— **标黄、不计入**（不按 0 算）。 */
export function unresolvedRows(position) {
  return ((_v3 => _v3 != null ? _v3 : [])((position == null ? void 0 : position.misses))).filter((miss) => (miss == null ? void 0 : miss.reason) === 'unresolved')
}

export function positionsOf(data) {
  return Array.isArray((data == null ? void 0 : data.positions)) ? data.positions : []
}

export function selectedPosition(state) {
  const positions = positionsOf((state == null ? void 0 : state.data))
  if (!positions.length) return null
  const index = Number.isInteger((state == null ? void 0 : state.positionIndex)) ? state.positionIndex : 0
  return positions[Math.min(Math.max(index, 0), positions.length - 1)]
}

// ══════════════════════════════════════════════════════════════════════════════
// 常驻扫码枪缓冲（HID 键盘楔）
//
// 🔴 **不依赖 `focus()`**：监听挂在 `document` 上（见 machine-app.mjs），
//    HID 楔的按键直接进全局 `keydown` 流 —— 车间里没人会先去点一下输入框。
// 🔴 **输入法**：机台页**没有任何文本输入元素**（无 `input[type=text]` / `textarea` / `contenteditable`，
//    只有按钮与勾选框）⇒ IME 根本没有合成目标；再加两道兜底：
//    `event.isComposing === true` 与 `compositionstart/end` 之间的按键**一律不进食**
//    （中文输入法把字符吃掉/换成候选的过程不会污染缓冲）。
//    为什么不用 `keypress` / `beforeinput`：`beforeinput` 只对**可编辑目标**触发（本页没有，
//    所以它永远不会 fire，用它 = 空断言）；`keypress` 已废弃且同样以「有输入目标」为前提。
//    `keydown` 是唯一「无焦点也能收到、且带 Enter」的通道。
// 🔴 **后缀兼容**：枪的 `CR` / `LF` / `CR+LF` 到了浏览器都是 `key === 'Enter'`（个别固件给 '\r' / '\n'）
//    ⇒ 遇终结符就交出缓冲；**空缓冲时的终结符直接忽略**（双 Enter / CR+LF 的第二下不会交出空码）。
// ══════════════════════════════════════════════════════════════════════════════

/**
 * 造一个扫码枪缓冲。
 *
 * @param {object} opts
 * @param {(code: string) => void} opts.onCode 交出一次完整码（非空）
 * @param {number} [opts.idleMs] 枪没配后缀时的兜底：静默这么久就交出（0 = 关闭）
 * @param {Function} [opts.schedule] 定时器（测试注入，保证判定与真实时钟无关）
 * @param {Function} [opts.cancel] 定时器取消
 */
export function createScanBuffer({ onCode, idleMs = 120, schedule = (fn, ms) => setTimeout(fn, ms), cancel = (id) => clearTimeout(id) } = {}) {
  let buffer = ''
  let composing = false
  let timer = null

  const stopIdle = () => {
    if (timer !== null) {
      cancel(timer)
      timer = null
    }
  }

  const clear = () => {
    stopIdle()
    buffer = ''
  }

  /** 交出缓冲并清空；**空缓冲 ⇒ 什么都不做**（忽略「空缓冲时的 Enter」）。 */
  const emit = () => {
    const code = buffer
    clear()
    if (code) (onCode == null ? void 0 : onCode(code))
  }

  const armIdle = () => {
    stopIdle()
    if (!idleMs) return
    timer = schedule(() => {
      timer = null
      emit()
    }, idleMs)
  }

  return {
    /** 键盘事件入口（挂 document；**不要求任何元素有焦点**）。 */
    handleKeyDown(event) {
      if (!event) return
      // 输入法合成中的按键不进食（两种判据：标准 isComposing + 我们自己记的 composition 区间）
      if (composing || event.isComposing === true) return
      const key = event.key
      if (key === 'Enter' || key === '\r' || key === '\n') {
        // 机台页没有表单 ⇒ 吃掉默认行为既安全、又**必须**：
        // 枪的后缀是 CR+LF（两下 Enter），而工人刚点过的按钮/勾选框仍带着焦点
        // ⇒ 留下默认行为时第二下会「再点一次」它（屏自己跳走）。
        (event.preventDefault == null ? void 0 : event.preventDefault())
        // 空缓冲时的 Enter 直接忽略（双 Enter / CR+LF 的第二下）；非空 ⇒ 一次完成的扫码
        if (!buffer) return
        emit()
        return
      }
      if (typeof key !== 'string' || key.length !== 1) return
      buffer += key
      armIdle()
    },
    handleCompositionStart() {
      composing = true
    },
    /** 合成结束：合成产生的文本**不**当码（那多半是有人在用中文输入法，不是扫码枪）。 */
    handleCompositionEnd() {
      composing = false
      clear()
    },
    /** 当前缓冲（诊断/测试用）。 */
    peek: () => buffer,
    clear,
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 状态机（纯函数）
// ══════════════════════════════════════════════════════════════════════════════

export function initialMachineState() {
  return {
    mode: 'scan',
    worker: null,
    token: null,
    data: null,
    positionIndex: 0,
    unchecked: [],
    notice: null,
    error: null,
    // 失败类型分流（issue #10604 W12）：'auth'（未登录/登录失效）/ 'network' / 'code'（码本身无效）/
    // 'input'（没扫到码）；retryToken = 网络失败时保留的那张码（供「重试这次扫码」重放）。
    errorKind: null,
    retryToken: null,
    // 报工（2026-09-29 追加裁定：一体机本期**要做报工**）—— 与裁高值同屏，但**两件事**：
    // 报工 = 推进工序/记计件（服务端推断工序、服务端解身份）；「请在机器屏输入 X 米」= 给人一个数。
    reporting: false,
    receipt: null,
    reportError: null,
    // 报返工（issue #7992）：与报工同屏，但它是**次要**动作 —— 原因条默认**收起**，
    // 常驻面不随条数增长（§31 P1）；收起态下原因按钮**一个都不渲染**（不是 CSS 隐藏）。
    reworkOpen: false,
    reworkSubmitting: false,
    reworkReceipt: null,
    reworkError: null,
  }
}

/**
 * 状态转移。`mode`：`scan`（等扫码）· `detail`（屏一 订单详情 + 裁高值 + 自动报工/【完成】兜底）·
 * `calc`（屏二 裁高计算器）· `error`。
 */
export function reduceMachine(state, action) {
  switch ((action == null ? void 0 : action.type)) {
    case 'worker':
      return { ...state, worker: (action.worker != null ? action.worker : null) }
    case 'scanned':
      // 扫一次 ⇒ **直接**进屏一；默认选中「扫到的那个部位」（水洗唛就在手上那件帘上）
      return {
        ...state,
        mode: 'detail',
        token: (action.token != null ? action.token : null),
        data: (action.data != null ? action.data : null),
        positionIndex: scannedIndex(action.data),
        unchecked: [],
        notice: (action.notice != null ? action.notice : null),
        error: null,
        errorKind: null,
        retryToken: null,
        // 新的一张码 = 新的一次报工：回执/报错不能跨码携带（返工同理 —— 返的是**这一件**）
        reporting: false,
        receipt: null,
        reportError: null,
        reworkOpen: false,
        reworkSubmitting: false,
        reworkReceipt: null,
        reworkError: null,
      }
    case 'openCalc':
      return { ...state, mode: 'calc', notice: null, error: null }
    case 'back':
      return { ...state, mode: 'detail', notice: null }
    case 'pick': {
      const index = Number(action.index)
      if (!Number.isInteger(index)) return state
      // 换部位 ⇒ 手改重置（手改是「这一个部位的本次显示」，跨部位带着走会把上一件帘的取舍算进来）
      return { ...state, positionIndex: index, unchecked: [], notice: (action.notice != null ? action.notice : null) }
    }
    case 'toggleHit': {
      const key = action.key
      if (!key) return state
      const unchecked = state.unchecked.includes(key)
        ? state.unchecked.filter((k) => k !== key)
        : [...state.unchecked, key]
      return { ...state, unchecked }
    }
    case 'reportStart':
      return { ...state, reporting: true, reportError: null, notice: null }
    case 'reported':
      return {
        ...state,
        reporting: false,
        receipt: (action.receipt != null ? action.receipt : null),
        reportError: null,
        notice: reportNotice(action.receipt),
      }
    case 'reportFailed':
      // 🔴 失败**显式**：屏上大字报错，并且**绝不**留下一个看起来像成功的回执
      return { ...state, reporting: false, receipt: null, reportError: (action.error != null ? action.error : '报工失败') }
    // ── 报返工（issue #7992）─────────────────────────────────────────────────
    case 'reworkOpen':
      return { ...state, reworkOpen: true, reworkError: null }
    case 'reworkClose':
      return { ...state, reworkOpen: false, reworkSubmitting: false, reworkError: null }
    case 'reworkStart':
      return { ...state, reworkSubmitting: true, reworkError: null }
    case 'reworkDone':
      // 成功 ⇒ 收起原因条、把返工单号摆出来（收据由**服务端**给，前端不拼单号）
      return {
        ...state,
        reworkOpen: false,
        reworkSubmitting: false,
        reworkReceipt: (action.receipt != null ? action.receipt : {}),
        reworkError: null,
      }
    case 'reworkFailed':
      // 🔴 与报工同口径：失败**大字显式**，原因条保持展开（人可以换一个原因重试）
      return { ...state, reworkSubmitting: false, reworkError: (action.error != null ? action.error : '报返工失败') }
    case 'failed':
      return {
        ...state,
        mode: 'error',
        error: (action.error != null ? action.error : '未知错误'),
        data: null,
        unchecked: [],
        // 失败分流（issue #10604 W12）：认证态 / 网络 / 码无效各有各的出口
        errorKind: (action.errorKind != null ? action.errorKind : null),
        retryToken: (action.retryToken != null ? action.retryToken : null),
      }
    case 'notice':
      return { ...state, notice: (action.notice != null ? action.notice : null) }
    default:
      return state
  }
}

/** 报工回执 → 一句人话（待报工序由**服务端**给，前端不猜工序）。 */
export function reportNotice(receipt) {
  if (!receipt) return null
  const next = receipt.nextOperation
  const nextLabel = next ? operationDisplayName(next) : null
  const alternatives = Array.isArray(receipt.nextAlternatives) ? receipt.nextAlternatives : []
  const tail = nextLabel
    ? `待报工序 = ${nextLabel}`
    : receipt.setCompleted
      ? '本套工序都已报工'
      : alternatives.length > 0
        ? '还有多道待报，请回工人页选一道'
        : '本套已无待做工序'
  return `已报工 · ${tail}${receipt.replayed === true ? '（系统按同一次提交处理，未重复计件）' : ''}`
}

/**
 * 本次提交可复用的幂等键（与手机报工页**同一份判据**：同一张码 + 同一工人）。
 *
 * 🔴 为什么必须跨刷新复用：`X-Client-Request-Id` 只活在内存里时，「已发出、答复丢了」这段窗口
 * 一刷新就没了 ⇒ 重扫同一张码会带**新键** ⇒ 服务端当成**新的一次报工**（多给钱）。
 * 任一条件不成立（换码 / 换工人 / 工人未知）⇒ `null`（fail-closed，退回新键）。
 */
export function resumePending(pending, { token, workerId } = {}) {
  if (!pending || !token || !workerId) return null
  return pending.token === token && pending.workerId === workerId ? pending.requestId : null
}


function scannedIndex(data) {
  const positions = positionsOf(data)
  const index = positions.findIndex((p) => (p == null ? void 0 : p.scanned) === true)
  return index >= 0 ? index : 0
}

// ══════════════════════════════════════════════════════════════════════════════
// 渲染（HTML 字符串；机台页零可编辑元素）
// ══════════════════════════════════════════════════════════════════════════════

/** 屏一 订单详情：收货人 / 商品 / 套数 / 宽高 / 加工类型 / 安装工艺 / 褶倍 / 用料 / 部位备注。
 *
 * <p>「品牌」已于 2026-11-04 按用户要求下线（一行 16 字里它占一格却从不参与裁床判断，
 * 而一屏要放下 15 格 —— 让位给真正要读的东西）。</p> */
export function detailRows(data, position) {
  return [
    ['收货人', (data == null ? void 0 : (data.order == null ? void 0 : data.order.customer_name)), ''],
    // 商品行名（issue #7000 裁定，2026-11-02）：本行原标签是「款式」、装的是 `product_name` ——
    // 与共享表 `style`（工艺款式）的标签**逐字重名** ⇒ 同一屏两行「款式」装两件不同的事。
    // 裁定 = `style` **保留**「款式」（工艺款式），商品名这一行改标签「商品」。
    ['商品', dataOr((position == null ? void 0 : position.product_name)) === EMPTY ? (position == null ? void 0 : position.curtain_type) : (position == null ? void 0 : position.product_name), ''],
    // 第 4 位 = 显示口径：'m' 三位小数（机器精度）· 'int' 整数 · 缺省原样（不替人四舍五入）
    ['套数', (data == null ? void 0 : (data.order == null ? void 0 : data.order.set_count)), '套', 'int'],
    ['宽', (position == null ? void 0 : position.width), '米', 'm'],
    ['高', (position == null ? void 0 : position.height), '米', 'm'],
    ['加工类型', (position == null ? void 0 : position.cutting_mode), ''],
    ['开数', (position == null ? void 0 : position.open_count), '', 'int'],
    ['安装工艺', (position == null ? void 0 : position.craft), ''],
    ['褶倍', (position == null ? void 0 : position.fullness), '倍'],
    ['用料', (position == null ? void 0 : position.fabric_meters), '米', 'm'],
    // 部位备注（issue #6667 第 9 条）：备注是**商家挂在某个商品行上**的自由文本，多部位单里
    // 只印备注 ⇒ 工人不知道说的是哪一幅帘 ⇒ 印成「商品行名 · 备注」。缺商品行名 ⇒ 只印备注（不塞占位）。
    ['部位备注', remarkText(position), ''],
    // ── 商品身份（母单 #6901 组 1）──────────────────────────────────────────────
    // 货号 = **商品货号**（`products.sku_code`，issue #7636）—— 此前读 `sku`（= SKU 码
    // `{货号}-{色序}-{门幅}`），屏上印成了 2659-01-28；用户 2026-10-24 逐字「货号实际是2659」。
    ['货号', (position == null ? void 0 : position.product_code), ''],
    ['颜色', (position == null ? void 0 : position.color_name), ''],
    ['门幅', (position == null ? void 0 : position.door_width), ''],
    // ── 加工信息 / 派工（母单 #6901 组 3 / 组 5）────────────────────────────────
    // 🔴 标签 / 单位 / 格式化**逐字来自共享表** `position-spec.mjs::POSITION_SPEC_KEYS`
    //    （与报工屏同一份；本文件**不**再写第二份标签）。数值形态 = 机台屏既有口径（`m` 三位小数 /
    //    `int` 整数 / 缺值 `—`）⇒ 既有断言（`定高买宽` / `韩褶` / `8.100` / `—`…）逐字不变。
    ...POSITION_SPEC_KEYS
      .filter((spec) => !MACHINE_DETAIL_COVERED.has(spec.key))
      .map((spec) => [spec.label, (position == null ? void 0 : position[spec.key]), (spec.unit != null ? spec.unit : ''), (spec.format != null ? spec.format : '')]),
  ]
}

/**
 * 机台屏**已单独印过**的规格键（上面那 11 行）。
 *
 * <p>不排除 ⇒ 同一件事实在一屏上印两遍（`米` 单位也会重复）。这是**排除**而不是改上面那 11 行：
 * 那 11 行的顺序与文案是机台屏的既有真值（`worker-h5-machine.test.mjs` 逐字断言），
 * 共享表只**追加**它多出来的键。</p>
 */
const MACHINE_DETAIL_COVERED = new Set([
  'width', 'height', 'craft', 'curtain_type', 'open_count', 'cutting_mode',
  // `fullness` 仍有两层含义：机台屏手写行「褶倍」读它（**本单不动**那一行 —— 它是机器屏既有真值）；
  // 共享表登记的是 `fullness_actual`（实际褶倍）—— issue #7842 起**它也不在表里了**（工人屏不印褶倍），
  // 故本屏只剩这行手写的「褶倍」。
  'fullness', 'fabric_meters',
  // 货号手写行改读 `product_code`（issue #7636）⇒ 共享表这一格也必须排除，否则一屏印两遍
  'product_code',
  // issue #7000（机台屏屏一同一标签各印两遍）：上面那几行手写行已经印过颜色 / 门幅，
  // 共享表再展开一次 ⇒ 同一屏**两个同名标签**（`migao-dev-flow` §31 P2 信息不重复）。
  'color_name', 'door_width',
  // 部位备注：`remarkText()` 合成行（「商品行名 · 备注」）才是工人要的读数 —— 共享表这条只装备注
  // 原文、**标签也叫「部位备注」** ⇒ 一屏两行同名，第二行多数时候还是缺值「—」。
  // 裁定（issue #7000）：**只留合成行**；共享表本身不动（报工屏的 `remark` 照旧），机台屏排除。
  'remark',
])

/** 「商品行名 · 部位备注」；两者都缺 ⇒ `null`（由 `dataOr` 兜成「—」）。 */
function remarkText(position) {
  const remark = dataOr((position == null ? void 0 : position.position_remark))
  const product = dataOr((position == null ? void 0 : position.product_name))
  if (remark === EMPTY) return product === EMPTY ? null : product
  return product === EMPTY ? remark : `${product} · ${remark}`
}

/**
 * 单屏改造（issue #7990）：裁床最常看的三格**放大**，其余等宽密排 ——
 * 一屏内先看到「裁多长」，再看到「哪一单」。
 */
const MACHINE_KEY_ROWS = new Set(['宽', '高', '用料'])

/**
 * 单屏版**主屏只印这些**（issue #7990，2026-10-28 用户逐字「要一个屏幕把关键信息都放下」）。
 *
 * <p>详情面服务端给的字段有 **38 个**（母单 #6901 之后还在长），一屏装不下 —— 主屏只放裁床当下要读的 15 格；
 * 其余（售卖方式 / 卷数 / 数量单位 / 是否定型 / 幅数 / 是否对花 / 花距 / 算料公式 / 加工费米数 / 指派米数 /
 * 组件 …）仍由 `detailRows` 提供、在**报工页**可见，不在机台主屏铺开。</p>
 *
 * <p>顺序 = 既有 11 行原序（`worker-h5-position-spec.test.mjs` 的负控按此逐字比较）+ 4 行裁剪口径。</p>
 */
const MACHINE_MAIN_ROWS = [
  // 🔴 第 3 格是**商品名**（`product_name`），标签「商品」—— issue #7000 裁定前它叫「款式」，
  //    而「款式」在 `detailRows` 里同时还是共享表 `style`（工艺款式）的标签 ⇒ 两行同名。
  '收货人', '商品', '套数', '宽', '高', '加工类型', '开数', '安装工艺', '褶倍', '用料', '部位备注',
  '总褶数', '每片褶数', '特殊选项', '加工费组合',
]

function kvRows(rows) {
  return rows
    .map(([label, value, unit, format]) => {
      // 值 → 文本走**共享**口径（`position-spec.mjs::formatSpecValue`）—— 机台屏的 `m` / `int` / 缺值 `—`
      // 读数逐字不变，只是不再在第二处各写一份（母单 #6901）。
      const shown = formatSpecValue(value, format)
      // 放大标记放 `<dd>` 上（不是 `<div>`）：既有判据按 `<div class="wh5-machine__kv">` 精确切行，
      // 往外层加类名会把它们全部打断（worker-h5-position-spec 的负控当场红）。
      const ddClass = MACHINE_KEY_ROWS.has(label) ? ' class="is-key"' : ''
      return `<div class="wh5-machine__kv"><dt>${esc(label)}</dt><dd${ddClass}>${esc(shown)}${shown === EMPTY ? '' : esc((unit != null ? unit : ''))}</dd></div>`
    })
    .join('')
}

function positionTabs(state) {
  const selected = Number.isInteger((state == null ? void 0 : state.positionIndex)) ? state.positionIndex : 0
  return positionsOf(state.data)
    .map((position, index) => {
      // 不再给扫到的那一叶加「（扫到的）」后缀（2026-11-04 用户：「把（扫到的）文字移除，不要这样口语化的文案」）。
      // 哪一叶是扫到的，靠 tab 的选中态（is-active）表达，不靠括号里的口语标注。
      const label = dataOr((_v4 => _v4 != null ? _v4 : (position == null ? void 0 : position.position_kind))((position == null ? void 0 : position.position_name)))
      // 选中语义（issue #10604 W17）：选中项 aria-pressed=true（读屏能听出「当前部位」）
      return `<button type="button" class="wh5-machine__tab${index === selected ? ' is-active' : ''}" data-machine-pick="${index}" aria-pressed="${index === selected ? 'true' : 'false'}">${esc(label)}</button>`
    })
    .join('')
}

function noticeBlock(notice) {
  return notice ? `<p class="wh5-machine__notice" role="status" aria-live="polite">${esc(notice)}</p>` : ''
}

/** 机台页头的工人身份 + 切换出口（issue #10604 W7）：**所有机台屏**都常驻（共用机台换班不必刷新）。 */
function workerHead(state) {
  const hasWorker = Boolean(state.worker)
  return `${hasWorker ? `<span class="wh5-machine__worker">${esc(dataOr((state.worker == null ? void 0 : state.worker.workerName)))}</span>` : ''}
        ${hasWorker ? '<button type="button" class="wh5-machine__back" id="wh5-machine-switch-worker">切换工人</button>' : ''}`
}

/** 机台读面缺项的内部字段名 → 工人看得懂的名字（issue #10315；未知字段原样保留）。 */
const MISSING_FIELD_LABELS = {
  position: '部位',
  finished_height: '成品高',
  cutting_height: '裁高值',
}

function missingFieldLabel(field) {
  const key = dataOr(field)
  return MISSING_FIELD_LABELS[key] || key
}

/** 服务端 missing_reason 里可能带内部字段名，一并换成人话；面向商家的指令换成工人可执行的一步（W14）。 */
function missingReasonText(reason) {
  let text = dataOr(reason)
  for (const [key, label] of Object.entries(MISSING_FIELD_LABELS)) {
    text = text.split(key).join(label)
  }
  // 「先在订单行补上…」是商家视角（工人没有订单编辑入口）⇒ 改成「请联系管理员在订单里补上…」
  return text.replace(/先在订单行补上/g, '请联系管理员在订单里补上').replace(/订单行/g, '订单')
}

/** 缺项 → 一句人话（不印 finished_height 这类内部字段名）。 */
function missingText(missing) {
  const fields = (Array.isArray(missing) ? missing : []).map(missingFieldLabel)
  return fields.length ? `缺少${fields.join(' / ')}` : '缺少必需取值'
}

/**
 * 本次报工是否必须确认批次（issue #7647）—— 判据**只**取服务端下发的 `batch_required`
 * （机台页不许按工序名猜：哪一行要不要批次是业务判定，例外见 issue 的「边界」）。
 */
export function machineBatchRequired(data) {
  return (data == null ? void 0 : data.batch_required) === true
}

/** 派工指定的批次（机台页的**唯一**来源）：缺键 / 非字符串 / 空串 ⇒ `''`（绝不把 undefined 印上屏）。 */
export function machineBatchNo(data) {
  const raw = (data == null ? void 0 : data.batch_no)
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 本屏「要批次却没有派工批次」—— 机台页**没有文本输入元素**（刻意的 IME 护栏）⇒ 只能指路到报工页。 */
export function machineBatchBlocked(data) {
  return machineBatchRequired(data) && machineBatchNo(data) === ''
}

/** 机台页的批次阻断文案（大字、可行动、不责备；`reportBlock` 与测试共用同一句，两处不会漂）。 */
const MACHINE_BATCH_BLOCKED_HINT = '本单未指派批次：请到报工页填写批次后再报工'

/**
 * 报返工的原因短语（issue #7992，壁达「工序返修」的对位功能）。
 *
 * 🔴 **为什么是短语按钮而不是文本框**：本页刻意**没有任何文本输入元素**
 * （`machine.html` 头注释 = IME 兜底那道保险；扫码枪是唯一输入面）—— 搬一个 textarea 进来
 * 等于把那条护栏拆掉。⇒ 一点即中，工人戴着手套也能按。
 * 🔴 短语与报工页表单的 placeholder **同源**（`render.mjs` 的「例如：布面污渍 / 布料破洞 / 色差」），
 * 不另造一套问题 vocabular；服务端只要求「写明原因」，不枚举。
 */
export const MACHINE_REWORK_REASONS = ['布面污渍', '布料破洞', '色差']

/**
 * 返工对象（「哪一单的哪一件」）—— 屏上**没有**印订单号（issue #7990 一屏只放 16 格），
 * 而返工必须让人先确认对象 ⇒ 原因条上补这一行。
 *
 * 🔴 这**不是** §31 P2 的重复：本屏没有第二处承载单号（`MACHINE_MAIN_ROWS` 里没有它）。
 * 🔴 上下文即当前这张码（`state.token`）：写请求由 token 定位工单/部位/套号 —— 工人**不**再选一次机器。
 */
export function reworkTargetLine(state) {
  const position = selectedPosition(state)
  const order = (_v5 => _v5 != null ? _v5 : {})((state == null ? void 0 : (state.data == null ? void 0 : state.data.order)))
  const no = dataOr(order.processing_order_no) === EMPTY ? order.order_no : order.processing_order_no
  const what = dataOr((_v6 => _v6 != null ? _v6 : (position == null ? void 0 : position.position_kind))((position == null ? void 0 : position.position_name)))
  const parts = [no, what].map((x) => dataOr(x)).filter((x) => x !== EMPTY)
  return parts.length ? `返工对象：${parts.join(' · ')}` : null
}

/** 报返工区：收起时**零 DOM**；展开 = 一行对象 + 原因按钮 + 取消；成功 = 服务端给的返工单号。 */
function reworkBlock(state) {
  const done = state.reworkReceipt
  if (done) {
    const no = dataOr(done.reworkNo)
    return `<p class="wh5-machine__done" role="status" aria-live="polite" data-machine-rework-done>✅ 返工已登记${no === EMPTY ? '' : ` · 返工单 ${esc(no)}`}</p>`
  }
  if (!state.reworkOpen) return ''
  const target = reworkTargetLine(state)
  const disabled = state.reworkSubmitting ? ' disabled' : ''
  const reasons = MACHINE_REWORK_REASONS.map((reason) => `<button type="button" class="wh5-machine__back" data-machine-rework-reason="${esc(reason)}"${disabled}>${esc(reason)}</button>`).join('')
  return `<div data-machine-rework-open>
      ${target ? `<p class="wh5-machine__hint" id="wh5-machine-rework-target">${esc(target)}</p>` : ''}
      <div class="wh5-machine__actions wh5-machine__rework-actions">${reasons}<button type="button" class="wh5-machine__back" data-machine-rework-cancel${disabled}>取消</button></div>
      ${state.reworkError ? `<p class="wh5-machine__big wh5-machine__big--error" role="alert">报返工失败：${esc(dataOr(state.reworkError))}</p>` : ''}
      <p class="wh5-machine__hint">点原因即提交（本页只有扫码枪，不弹输入框）</p>
    </div>`
}

/** 取整方式的人话（issue #10604 W14）：half_up / up / down 是配置面内部枚举，不上工人屏。 */
const ROUNDING_MODE_LABELS = { half_up: '四舍五入', up: '进位（向上取整）', down: '去尾（向下取整）' }

function roundingModeLabel(mode) {
  const raw = mode == null ? '' : String(mode).trim()
  if (raw === '') return EMPTY
  return ROUNDING_MODE_LABELS[raw] || '按规则取整'
}

/**
 * 报工区（**与裁高值同屏**，但两件事）：
 *   ① 大字「请在机器屏输入 X.XXX 米」（值 = 调用方给的显示值：屏一 = 服务端规则值；屏二 = 本次合计）
 *   ② 报工（满足自动条件时扫码即提交，否则【完成】手点；`POST /api/worker/production/scan/complete`）：**工序由服务端推断**，
 *      前端只发 token + 幂等键 ⇒ 屏上这个数**不会**被写进报工请求（给机器的值与报工是两件事）
 *   ③ 失败**大字显式**（不假装成功）；成功 ⇒「已报工 · 下一道 = X」（下一道也由服务端给）
 *   ④ 🔴 裁剪批次（issue #7647）：后端对「裁剪」缺 `batch_no` 一律 422 ⇒ 有派工批次就**自动带**
 *      （屏面一字不变）；没有 ⇒ 按钮禁用 + 大字指路到报工页（本页刻意**不**加文本输入框，
 *      IME 兜底依赖「机台页没有任何文本输入元素」这一条）。
 */
function reportBlock(state, { value, digits, missingNote }) {
  const ready = value !== null && value !== undefined && Number.isFinite(Number(value))
  const big = ready
    ? `<p class="wh5-machine__big">请在机器屏输入 <b>${esc(fmtNumber(value, digits))}</b> 米</p>`
    : `<p class="wh5-machine__missing">⚠ ${esc(dataOr(missingNote))} ⇒ <b>算不出裁剪高度</b>，请在机器上按工艺复核（本页不猜数）</p>`
  const batchBlocked = machineBatchBlocked(state.data)
  const batchNote = batchBlocked
    ? `<p class="wh5-machine__big wh5-machine__big--error" id="wh5-machine-batch-blocked">${esc(MACHINE_BATCH_BLOCKED_HINT)}</p>
      <p class="wh5-machine__hint"><a class="wh5-machine__back" id="wh5-machine-to-report" href="${MACHINE_REPORT_HREF}">去报工页（本机不记住）</a></p>`
    : ''
  const button = state.receipt
    ? '<button type="button" class="wh5-machine__cta" disabled>已报工</button>'
    : `<button type="button" class="wh5-machine__cta" data-machine-report${state.reporting || batchBlocked ? ' disabled' : ''}>${state.reporting ? '报工中…' : '完成'}</button>`
  // 报返工（issue #7992）：**次要**动作 —— 与【完成】**同一行但不抢主位**：
  // 它是 `.wh5-machine__back`（浅底描边那一档），主按钮仍然是**唯一**的 `.wh5-machine__cta`。
  const reworkEntry = state.reworkReceipt
    ? '<button type="button" class="wh5-machine__back" data-machine-rework disabled>返工已登记</button>'
    : '<button type="button" class="wh5-machine__back" data-machine-rework>报返工</button>'
  return `
    <div class="wh5-machine__report">
      ${big}
      ${state.reportError ? `<p class="wh5-machine__big wh5-machine__big--error" role="alert">报工失败：${esc(dataOr(state.reportError))}</p>` : ''}
      ${state.receipt ? `<p class="wh5-machine__done" role="status" aria-live="polite">✅ ${esc(dataOr(reportNotice(state.receipt)))}</p>` : ''}
      ${batchNote}
      <div class="wh5-machine__actions">${button}${reworkEntry}</div>
      ${reworkBlock(state)}
      ${state.receipt ? '<p class="wh5-machine__hint">继续下一件请再扫一次水洗唛（同一张码再扫 = 继续报工）</p>' : ''}
    </div>`
}

/** 屏二 裁高计算器：命中项（预勾 + 可手改）+ 未配置取值标黄 + 实时合计 + 大字。 */
export function renderCalc(state) {
  const position = selectedPosition(state)
  if (!position) return renderError('没有可算的部位：请重新扫码')

  const digits = digitsOf(position)
  const total = machineTotal(position, state.unchecked)
  const serverValue = (position == null ? void 0 : position.cutting_height)
  const edited = isEdited(position, state.unchecked)
  const missing = Array.isArray((position == null ? void 0 : position.missing)) ? position.missing : []

  const hitList = hitRows(position, state.unchecked)
    .map((hit) => `<label class="wh5-machine__hit${hit.checked ? '' : ' is-off'}">
        <input type="checkbox" data-machine-hit="${esc(hit.key)}"${hit.checked ? ' checked' : ''} />
        <span class="wh5-machine__hit-name">${esc(hit.name)}</span>
        <span class="wh5-machine__hit-value">${hit.direction === 'subtract' ? '−' : '+'}${esc(fmtNumber(hit.value, digits))}</span>
      </label>`)
    .join('')

  const unresolved = unresolvedRows(position)
    .map((miss) => `<li class="wh5-machine__warn">${esc(dataOr((miss == null ? void 0 : miss.name)))}：<b>未配置取值</b> ⇒ 不计入、也不按 0 算（请商家在「裁高配置」里补值）</li>`)
    .join('')

  return `
    <section class="wh5-machine__panel" data-machine-screen="calc">
      <header class="wh5-machine__head">
        <button type="button" class="wh5-machine__back" data-machine-back>◀ 订单详情</button>
        <h1>裁高计算器</h1>
        ${workerHead(state)}
      </header>
      <nav class="wh5-machine__tabs">${positionTabs(state)}</nav>
      <div class="wh5-machine__body">
        <div class="wh5-machine__col">
          <h2>命中项（系统预勾，可手改本次显示）</h2>
          <div class="wh5-machine__hits">${hitList || '<p class="wh5-machine__empty">本部位没有任何命中的增量项</p>'}</div>
          ${unresolved ? `<h2>未配置取值（标黄：不计入）</h2><ul class="wh5-machine__warns">${unresolved}</ul>` : ''}
        </div>
        <div class="wh5-machine__col">
          <dl class="wh5-machine__sum">
            <div><dt>成品高</dt><dd>${esc(fmtNumber((position == null ? void 0 : position.base), digits))}</dd></div>
            <div><dt>本次合计${edited ? '（手改）' : ''}</dt><dd>${esc(fmtNumber(total, digits))}</dd></div>
            <div><dt>规则值（系统）</dt><dd>${esc(fmtNumber(serverValue, digits))}</dd></div>
            <div><dt>取整</dt><dd>${esc(roundingModeLabel((position == null ? void 0 : (position.rounding == null ? void 0 : position.rounding.mode))))} · ${esc(dataOr(digits))} 位</dd></div>
          </dl>
          ${edited ? '<p class="wh5-machine__edited">本次手改只影响本屏显示：不会写进订单，刷新即回到规则值</p>' : ''}
          ${reportBlock(state, { value: total, digits, missingNote: missingText(missing) })}
        </div>
      </div>
      ${noticeBlock(state.notice)}
    </section>`
}

/** 主屏行 = 白名单顺序（未在白名单里的字段不上主屏，见 {@link MACHINE_MAIN_ROWS}）。 */
function mainDetailRows(data, position) {
  const all = detailRows(data, position)
  return MACHINE_MAIN_ROWS.map((label) => all.find((row) => row[0] === label)).filter(Boolean)
}

/** 详情屏内联参数 chips（issue #7990）：与计算器同一份命中项与勾选状态，工人不用换屏就能改。 */
function detailChips(state, position) {
  const digits = digitsOf(position)
  const rows = hitRows(position, state.unchecked)
  if (!rows.length) return '<p class="wh5-machine__empty">本部位没有命中的增量项 ⇢ 裁高 = 成品高</p>'
  return rows
    .map((hit) => `<label class="wh5-machine__chip${hit.checked ? '' : ' is-off'}">
        <input type="checkbox" data-machine-hit="${esc(hit.key)}"${hit.checked ? ' checked' : ''} />
        <span class="wh5-machine__chip-name">${esc(hit.name)}</span>
        <b class="wh5-machine__chip-value">${hit.direction === 'subtract' ? '−' : '+'}${esc(fmtNumber(hit.value, digits))}</b>
      </label>`)
    .join('')
}

/** 屏一 订单详情。 */
export function renderDetail(state) {
  const position = selectedPosition(state)
  if (!position) return renderError('这次扫码没有解析出任何部位：请重新扫码')
  const missing = Array.isArray((position == null ? void 0 : position.missing)) && position.missing.length
    ? `<p class="wh5-machine__missing">⚠ 本部位缺 ${esc(position.missing.map(missingFieldLabel).join(' / '))}：${esc(missingReasonText(position.missing_reason))}</p>`
    : ''
  return `
    <section class="wh5-machine__panel" data-machine-screen="detail">
      <header class="wh5-machine__head">
        <h1>订单详情</h1>
        ${workerHead(state)}
      </header>
      <nav class="wh5-machine__tabs">${positionTabs(state)}</nav>
      <div class="wh5-machine__body">
        <dl class="wh5-machine__kv-list">${kvRows(mainDetailRows(state.data, position))}</dl>
        <div class="wh5-machine__col">
          <div class="wh5-machine__chips">${detailChips(state, position)}</div>
          ${isEdited(position, state.unchecked) ? '<p class="wh5-machine__edited">已手改：只改本次显示与下发值，不写订单、不留痕</p>' : ''}
          ${reportBlock(state, {
            value: machineTotal(position, state.unchecked),
            digits: digitsOf(position),
            missingNote: missingText((position == null ? void 0 : position.missing)),
          })}
          <div class="wh5-machine__actions">
            <button type="button" class="wh5-machine__back" data-machine-open-calc>裁高计算器 ▶（明细 / 手改）</button>
          </div>
        </div>
      </div>
      ${missing}
      ${noticeBlock(state.notice)}
    </section>`
}

/**
 * 等扫码 / 报错两态（大字 + 常驻扫码提示）。
 *
 * 🔴 两条现场出口（issue #6667）：
 *   ① **未登录时有登录入口**：改前这块屏只写「请先用工号 + PIN 登录」而**全文件零 `<a>`**
 *      ⇒ 车间里盯着屏的人无路可走（他连登录那一页都回不去）。修法见 {@link MACHINE_LOGIN_HREF}。
 *   ② **有工人时有「切换工人」**：机台与手机页共享同一份 `migao:worker-h5:session`，上一班登出后
 *      下一班扫自己的码，报工可能仍记在上一个人头上（**计件归属错 = 涉钱**）⇒ 给一个人人都会按的出口。
 *      ⚠️ **未做（如实登记）**：空闲超时自动回登录态**不在本包**——机台是常驻屏，「没人动」不等于
 *      「没人用」（工人把料搬过来那几分钟也算空闲），自动踢人会把「活干不了」变成新的现场故障；
 *      本包只落**人主动切**这条最小可行动作，边界与重启条件写在 PR body。
 */
export function renderScan(state) {
  const failed = state.mode === 'error'
  const hasWorker = Boolean(state.worker)
  const errorKind = state.errorKind
  const retryToken = state.retryToken
  // 失败文案按错误类型分流（issue #10604 W12）：
  //   · 未登录 / 登录失效 / 没扫到码 ⇒ 不给「重扫」那条（认证态先把登录入口摆到眼前，别让人反复扫）；
  //   · 网络失败 ⇒ 明说网络 + 保留这次扫到的码给重试按钮；
  //   · 只有码本身无效 ⇒ 才提示重扫（同一张码再扫 = 继续报工）。
  let failedHint = ''
  if (failed) {
    // 认证态 / 没扫到码：不提示重扫；码本身无效（或旧调用没带类型但屏上有工人）才提示重扫
    if (errorKind !== 'auth' && errorKind !== 'input' && (errorKind === 'network' || errorKind === 'code' || hasWorker)) {
      failedHint = errorKind === 'network'
        ? '<p class="wh5-machine__hint">网络连不上：请检查网络后再扫一次水洗唛（同一张码再扫 = 继续报工）</p>'
        : '<p class="wh5-machine__hint">请重新扫一次水洗唛（同一张码再扫 = 继续报工）</p>'
    }
  }
  const retry = failed && errorKind === 'network' && retryToken
    ? `<p class="wh5-machine__hint"><button type="button" class="wh5-machine__back" id="wh5-machine-retry" data-machine-retry>重试这次扫码</button></p>`
    : ''
  return `
    <section class="wh5-machine__panel wh5-machine__panel--idle" data-machine-screen="${failed ? 'error' : 'scan'}">
      <header class="wh5-machine__head">
        <h1>裁高计算</h1>
        ${workerHead(state)}
      </header>
      ${failed
        ? `<p class="wh5-machine__big wh5-machine__big--error" role="alert">${esc(dataOr(state.error))}</p>${failedHint}${retry}`
        : '<p class="wh5-machine__big">请扫水洗唛</p><p class="wh5-machine__hint">扫一次即可看到订单详情与裁剪高度（无需点输入框）</p>'}
      ${hasWorker ? '' : `<p class="wh5-machine__hint">这台屏上扫的活记在<strong>当前工人</strong>名下 ⇒ 请先<a class="wh5-machine__back" id="wh5-machine-login" href="${MACHINE_LOGIN_HREF}">登录</a>（工号 + PIN）</p>`}
      <p class="wh5-machine__hint"><a class="wh5-machine__back" id="wh5-machine-to-report" href="${MACHINE_REPORT_HREF}">去报工页（本机不记住）</a></p>
      ${noticeBlock(state.notice)}
    </section>`
}

/** 整页（按 mode 分派）。 */
export function renderMachine(state) {
  if ((state == null ? void 0 : state.mode) === 'detail') return renderDetail(state)
  if ((state == null ? void 0 : state.mode) === 'calc') return renderCalc(state)
  return renderScan((state != null ? state : initialMachineState()))
}

function renderError(message) {
  return renderScan({ ...initialMachineState(), mode: 'error', error: message })
}
