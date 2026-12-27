// case_ids: PG-018, BM-006, DF-017
//
// 工人端 H5 报工页 —— API 客户端（设计 #4716 §2.1 / §3.1~§3.3）。
//
// 四条纪律（每条都有对应断言，见 tests/worker-h5-api.test.mjs）：
//   ① 登录 = **工号 + PIN + 企业编码**（复用 #4733 的 `POST /api/worker/login`），**不依赖微信**（裁定③）；
//      🔴 租户**只由服务端解析**（issue #6564）：body 送 `enterpriseCode`，**不再**送 `tenantId`
//      （前端默认租户曾把租户 25 的工人登录判成租户 1 ⇒ 恒 401）；
//   ② 🔴 身份只由服务端解：报工 body **不含** `worker_id`/`worker_name`，
//      身份载体 = `X-Worker-Session-Id`（前端可被改，工资凭证不能信前端）；
//   ③ 🔴 401 ⇒ **回落未登录 + 清本地缓存**（闲置超时/被切换后**绝不**静默重试或按上一个人记账）；
//   ④ 🔴 **唯一写入口 = `POST /api/worker/production/scan/complete`**（#4792）：它按 `token` 定位部位、
//      由**服务端**推断工序。既有 `/orders/{orderId}/operations/{operationId}/report` 把
//      `orderId` + `operationId` 写进 **URL** ⇒「哪道工序」由**客户端**定、且**不携带码** ⇒
//      防呆④（非本部位码）/ 防呆⑤（工序必须确定）/ 一次事务 / `done_at` 在工人页**全都不生效**。
//
// 零依赖（不用 axios / 不用 Taro）：同一份 `.mjs` 直接给浏览器 `<script type="module">` 用，
// 也给 `node --test` 用 ⇒ 无需构建步骤（最少代码阶梯：标准库 → 原生特性 → 已装依赖）。

/** 工人 session 的请求头（与后端 `WorkerSessionService.SESSION_HEADER` **逐字同名**）。 */
export const SESSION_HEADER = 'X-Worker-Session-Id'

/** 幂等键请求头（与后端 `ClientRequestIdService.HEADER` 逐字同名）。 */
export const CLIENT_REQUEST_ID_HEADER = 'X-Client-Request-Id'

/** 本地登录态键（设备记住登录；401 时整键清除）。 */
export const STORAGE_KEY = 'migao:worker-h5:session'

/**
 * 手持标签机：工人先在 `/b/` 小程序工人首页登录，再扫码进 `/w/` 报工 —— 两份页面同 origin，
 * 共用一份 `X-Worker-Session-Id`，只是存储键不同。这两个键与 bmini 的
 * `utils/constants.ts`（`worker_session_id` / `worker_current`）**逐字相同**；
 * Taro H5 的 `setStorageSync` 落盘形态是 `{"data": ...}`。
 */
export const BIMINI_SESSION_KEY = 'worker_session_id'
export const BIMINI_WORKER_KEY = 'worker_current'

/** session 过期/失效的错误码（页面据此回落「未登录」）。 */
export const SESSION_EXPIRED = 'SESSION_EXPIRED'

/** `GET /api/worker/me` 读不到（非 401）⇒ 页面按「全开」运行并**显式**提示（见 `readMe`）。 */
export const PAGES_UNREAD = 'PAGES_UNREAD'

/** 默认 baseUrl：同源（页面与 API 同在 app.migaozn.com ⇒ 无跨域）。 */
const SAME_ORIGIN = ''

/**
 * 传输层失败 ⇒ 给工人一句**人话**（issue #6667 第 5 条；#6642 收口了主路径的 429，
 * 这里是 `resolveScan` / `login` / `currentWorker` 等**残留路径**）。
 *
 * 🔴 为什么必须映射：`请求失败（HTTP 429）` 是**内部实现细节**（状态码 = 摆内部标识），
 *    而且它**不说该干什么** —— 现场实测（#6642）用户截图里就这一行，工人唯一的动作是来问人。
 * 🔴 技术原文**不丢**：原样留在 `err.technical`（日志面），屏上只出现人话。
 * 🔴 服务端给了业务 message 时**一律优先**（业务语义比兜底话术有用，如「这张码已作废」）。
 */
const HTTP_KIND = {
  408: '网络超时，请再按一次',
  425: '请求太频繁，请过几秒再按一次',
  429: '网络繁忙，请再按一次',
  500: '系统忙不过来，请过一会儿再按一次',
  502: '系统暂时联系不上，请过一会儿再按一次',
  503: '系统正在忙，请过一会儿再按一次',
  504: '系统响应超时，请再按一次',
}

/** 认证失败的错误码（后端：企业不存在 / 工号不存在 / PIN 错 ⇒ **同一个** 401、**同一句**）。 */
export const AUTH_FAILED = 'AUTH_FAILED'

/**
 * 认证失败的屏上文案（issue #6747）：**服务端已给的确定原因 + 一句可行动作**。
 *
 * <p>病灶（真机读数，2026-10-11 生产 `/api/worker/login`）：改前 401 只有服务端那句判定
 * （`工号或 PIN 不正确`，**不说该干什么**），响应体缺 message 时落到
 * 「登录已失效，请重新用工号 + PIN 登录」（对**刚按下登录按钮**的工人是错的归因：他没"失效"，他是**打错了**），
 * 更泛的形态是「操作没成功（请再试一次；若反复如此请找管理员）」⇒ 打了错 PIN 的工人**反复重试**，
 * 而不是去核对工号 / PIN（现场表现为"点不动 / 是不是坏了"，最后来问人）。</p>
 *
 * <p>取值顺序（与 #6738 的 `shapeMessage` 同口径：**服务端点名的原因优先**）：</p>
 * <ol>
 *   <li><b>服务端 message 可读</b> ⇒ **逐字保留那句判定**（`[^。；;!?！？]+` 到句读为止）+ 动作。
 *       🔴 "保留"同时是**反枚举**要求：企业不存在 / 工号不存在 / PIN 错三种原因，屏上**逐字相同** ——
 *       一个字都不许分辨"是哪一项错了"。</li>
 *   <li><b>服务端没写 message</b>（或只是一个内部标识）⇒ 用兜底判定「工号或 PIN 不正确」+ 动作
 *       —— **绝不**回落到泛化重试（那正是本条要治的形态）。</li>
 *   <li>服务端 message 里**已经**带「请核对」⇒ 不再叠一句（同一句话说两遍 = 噪音）。</li>
 * </ol>
 *
 * @param {object} error 响应体里的 `error`
 * @returns {string} 屏上文案
 */
export function authFailureMessage(error) {
  const m = typeof (error == null ? void 0 : error.message) === 'string' ? error.message.trim() : ''
  const notice = '请核对工号与 PIN 后重试'
  if (!m || /请核|核对|重新输入|重输/.test(m) || !/数字?\s*PIN/.test(m)) return `工号或 PIN 不正确，${notice}`
  const determination = m.match(/^[^。；;!?！？]+/)[0]
  return `${determination}，${notice}`
}

/** 传输层错误的屏上文案：先看服务端业务 message，再按状态码给一句可行动作。 */
function transportMessage(status, serverMessage) {
  if (serverMessage) return serverMessage
  return (HTTP_KIND[status] != null ? HTTP_KIND[status] : '操作没成功（请再试一次；若反复如此请找管理员）')
}

/**
 * **形状校验失败**（422 / `VALIDATION_ERROR`）的屏上文案 —— issue #6738 要求 2。
 *
 * <p>🔴 病灶（真机读数，2026-10-11 生产 `/api/worker/login` 实测）：`@Valid` 形状失败时，服务端的
 * 顶层 `error.message` 是**写死的开发术语** `参数校验失败`（`GlobalExceptionHandler` 的
 * `MethodArgumentNotValidException` / `ConstraintViolationException` 两个分支），而**真正可行动**的
 * 逐字段理由在 `error.details[].message` 里（实测 `{"field":"pin","message":"PIN 不能为空"}`）。
 * 前端改前只读顶层 message ⇒ 工人看到「参数校验失败」，**不知道该改哪一格**。</p>
 *
 * <p>取值顺序（每一档都有实测依据）：</p>
 * <ol>
 *   <li><b>`details[].message`</b> —— 逐字段、已经写给人看（`工号不能为空` / `PIN 不能为空`）。
 *       有它就**一律用它**：这种响应的顶层 message **按构造**就是那句内部术语，
 *       所以「有 details ⇒ 顶层那句无论写成什么都不会上屏」（判据钉的就是这个不变量，不是某一句话）。</li>
 *   <li><b>服务端 `error.message`</b> —— 无 details 时它来自 `BusinessException`，
 *       本身就有信息量且可行动（实测：「无法识别租户：请填写企业编码（向商家索取，例如 migao）」）。
 *       🔴 反枚举口径**不经这里**：企业不存在/工号不存在/PIN 错走的是 `AUTH_FAILED`（401），
 *       本函数不碰它 ⇒ 不泄露企业是否存在。</li>
 *   <li><b>兜底</b> —— 两档都空时的可行动话（指到该核对的那几格）。</li>
 * </ol>
 *
 * @param {object} error 响应体里的 `error`
 * @returns {string} 屏上文案
 */
function shapeMessage(error) {
  const fields = (Array.isArray((error == null ? void 0 : error.details)) ? error.details : [])
    .map((d) => (typeof (d == null ? void 0 : d.message) === 'string' ? d.message.trim() : ''))
    .filter(Boolean)
  if (fields.length) return [...new Set(fields)].join('；')
  const serverMessage = typeof (error == null ? void 0 : error.message) === 'string' ? error.message.trim() : ''
  return serverMessage || '登录信息有缺项或格式不对：请核对企业编码（小写字母、数字、- 和 _）、工号与 PIN'
}

function readStore(storage) {
  try {
    const own = JSON.parse((_v1 => _v1 != null ? _v1 : 'null')(storage.getItem(STORAGE_KEY)))
    if ((own == null ? void 0 : own.sessionId)) return own
  } catch {}
  // 手持机：`/b/` 已经登录过 ⇒ `/w/` 直接复用，不让工人扫完码再登一次。
  const sessionId = readTaroStorage(storage, BIMINI_SESSION_KEY)
  if (!sessionId) return null
  const worker = readTaroStorage(storage, BIMINI_WORKER_KEY) || {}
  return {
    sessionId: String(sessionId),
    workerId: worker.worker_id,
    workerNo: worker.worker_no,
    workerName: worker.worker_name,
    idleMinutes: worker.idle_minutes,
    idleExpiresAt: worker.idle_expires_at,
  }
}

/** 读 Taro H5 落的键（`{"data": ...}`）；兼容非该形态（旧版本 / 手写）。 */
function readTaroStorage(storage, key) {
  try {
    const raw = storage.getItem(key)
    if (raw == null) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed
  } catch {
    return null
  }
}

/** 按 Taro H5 的落盘形态写（bmini 的 `Taro.getStorageSync` 才读得到）。 */
function writeTaroStorage(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify({ data: value }))
  } catch {}
}

/**
 * 造一个工人端 API 客户端。
 *
 * @param {object} [opts]
 * @param {Function} [opts.fetchImpl] `fetch` 替身（测试注入）
 * @param {object}   [opts.storage]   `localStorage` 替身（测试注入）
 * @param {string}   [opts.baseUrl]   API 前缀（默认同源）
 * @param {string}   [opts.deviceLabel] 设备标签（PAD-车间-01 之类）
 */
export function createApi(opts = {}) {
  const fetchImpl = (opts.fetchImpl != null ? opts.fetchImpl : ((...a) => globalThis.fetch(...a)))
  const storage = (opts.storage != null ? opts.storage : globalThis.localStorage)
  const baseUrl = (opts.baseUrl != null ? opts.baseUrl : SAME_ORIGIN)
  const deviceLabel = (opts.deviceLabel != null ? opts.deviceLabel : 'H5')

  let session = readStore(storage)

  const persist = (s) => {
    session = s
    if (s) {
      storage.setItem(STORAGE_KEY, JSON.stringify(s))
      // 同一台手持机：`/w/` 登录后也让 `/b/` 工人首页看到这份身份（否则切过去还要再登）。
      writeTaroStorage(storage, BIMINI_SESSION_KEY, s.sessionId)
      writeTaroStorage(storage, BIMINI_WORKER_KEY, {
        session_id: s.sessionId,
        worker_id: s.workerId,
        worker_no: s.workerNo,
        worker_name: s.workerName,
        idle_minutes: s.idleMinutes,
        idle_expires_at: s.idleExpiresAt,
      })
    } else {
      storage.removeItem(STORAGE_KEY)
      storage.removeItem(BIMINI_SESSION_KEY)
      storage.removeItem(BIMINI_WORKER_KEY)
    }
  }

  const clear = () => persist(null)

  const headers = (extra = {}) => {
    const h = { 'Content-Type': 'application/json', ...extra }
    if ((session == null ? void 0 : session.sessionId)) h[SESSION_HEADER] = session.sessionId
    return h
  }

  /**
   * 统一请求 + 统一错误面。
   *
   * 🔴 401 ⇒ 抛 `SESSION_EXPIRED` 并**清本地**（不静默续期、不重试）。
   * 🔴 **形状校验失败**（422 / `VALIDATION_ERROR`）走 {@link shapeMessage}（issue #6738）：
   *    优先服务端逐字段理由，**绝不**把顶层那句内部术语「参数校验失败」端给工人。
   * 其余失败 ⇒ 带服务端 `error.message` 的普通 Error（页面直接显示给工人）。
   */
  async function request(path, { method = 'GET', body, extraHeaders, credentials = false } = {}) {
    let res
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: headers(extraHeaders),
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch (cause) {
      // 断网 / DNS / 连接被拒：fetch 抛的是 TypeError('Failed to fetch') 这类英文技术串，
      // 工人看不懂。统一转人话；技术原因留在 cause 供排障。
      const err = new Error('网络连不上，请检查网络后再试')
      err.cause = cause
      throw err
    }
    let payload = null
    try {
      payload = await res.json()
    } catch {
      payload = null
    }
    if (res.status === 401) {
      clear()
      // 🔴 401 里 **`AUTH_FAILED` 单独一条通道**（issue #6747）：服务端已经给了确定原因
      //    （`工号或 PIN 不正确`）⇒ 透那句判定 + 一句动作；缺 message 时也不许落到泛化重试。
      //    其余 401（闲置超时 / 已被切换 / 读面 token 失效）**逐字保持**改前的会话过期口径
      //    （连兜底那句也不动 —— 本单的口径是"服务端**点名的**原因才走认证通道"）。
      //    🔴 401 且**响应体什么都没说**时，靠调用方带上来的语境（`credentials`）分辨：
      //    送凭据的请求（登录）= 凭据不对；其余（读面 / 报工）= 会话没了。
      const authFailure = (payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.code)) === AUTH_FAILED || (!(payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.message)) && credentials)
      const err = new Error(
        authFailure ? authFailureMessage((payload == null ? void 0 : payload.error)) : ((_v1 => _v1 != null ? _v1 : '登录已失效，请重新用工号 + PIN 登录')((payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.message)))),
      )
      err.code = SESSION_EXPIRED
      err.status = 401
      throw err
    }
    if (!res.ok || (payload == null ? void 0 : payload.success) === false) {
      const code = (_v2 => _v2 != null ? _v2 : 'REQUEST_FAILED')((payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.code)))
      // 形状校验失败（422 / VALIDATION_ERROR）**单独一条通道**：顶层那句开发术语不上屏（issue #6738）
      const shape = code === 'VALIDATION_ERROR' || res.status === 422
      const err = new Error(shape ? shapeMessage((payload == null ? void 0 : payload.error)) : transportMessage(res.status, (payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.message))))
      err.code = code
      err.status = res.status
      // 技术原文只进日志面（诊断/上报用），**不上屏**
      err.technical = (_v3 => _v3 != null ? _v3 : `HTTP ${res.status}`)((payload == null ? void 0 : (payload.error == null ? void 0 : payload.error.message)))
      throw err
    }
    return (_v4 => _v4 != null ? _v4 : {})((payload == null ? void 0 : payload.data))
  }

  return {
    /** 当前本地登录态（未登录 ⇒ null）。 */
    sessionId: () => (_v5 => _v5 != null ? _v5 : null)((session == null ? void 0 : session.sessionId)),
    /** 当前工人（**页头必须改用 `currentWorker()` 的服务端结果**，这里只作首屏占位）。 */
    worker: () => (session != null ? session : null),

    /**
     * 工号 + PIN + 企业编码登录（腿 A：**主路径**，任何浏览器可用，不依赖微信）。
     *
     * @param {{workerNo: string, pin: string, enterpriseCode?: string}} input 企业编码 = 租户的**唯一**来源（issue #6564）
     */
    async login({ workerNo, pin, enterpriseCode }) {
      const data = await request('/api/worker/login', {
        method: 'POST',
        // 🔴 `credentials: true` = 「这一次请求送的是凭据」⇒ 401 时 100% 是凭据不对
        //    （issue #6747：让「刚按下登录按钮」这一语境能分辨 401 的两种语义）
        credentials: true,
        body: { workerNo, pin, deviceLabel, enterpriseCode },
      })
      const s = {
        sessionId: data.session_id,
        workerId: data.worker_id,
        workerNo: data.worker_no,
        workerName: data.worker_name,
        idleMinutes: data.idle_minutes,
        idleExpiresAt: data.idle_expires_at,
      }
      persist(s)
      return s
    },

    /** 主动登出（幂等；无论服务端结果如何都清本地）。 */
    async logout() {
      const id = (session == null ? void 0 : session.sessionId)
      try {
        if (id) await request('/api/worker/session/logout', { method: 'POST' })
      } catch {
        // 登出是「清理本地」优先：服务端失败也必须把设备上的登录态清掉
      } finally {
        clear()
      }
    },

    /**
     * 扫码解析 + 工序推断（消费切片① 的 `ProductionScanService`，**不在前端兜底**）。
     *
     * 🔴 旧码收口（#4794）：`selection` 是**可选**入参，只在旧码（`granularity:"order"`）
     * 「选完套 + 部位」后带上 ⇒ 服务端据此重新解析出部位级视图（工序仍由**服务端**推断）。
     * 不带 ⇒ 与改前逐字一致（旧码仍是降级形态，新码一个字节都不变）。
     *
     * @returns 一屏数据；旧码 ⇒ `granularity:"order"` + `needs_selection`（**页面必须强制选**）
     */
    async resolveScan({ token, operationId, selection }) {
      const qs = new URLSearchParams({ token })
      if (operationId) qs.set('operation_id', operationId)
      // V273 / issue #10643：件 = 商品行 —— 有 order_item_id 就带；set_id 仅展示/旧后端兼容（可缺）
      if (selection == null ? void 0 : selection.orderItemId) {
        if (selection.setId) qs.set('set_id', selection.setId)
        qs.set('order_item_id', selection.orderItemId)
      }
      return request(`/api/worker/production/scan?${qs.toString()}`)
    },

    // 🔴 扫水洗唛「出库」不再由报工页发起（issue #7845：用户 2026-10-26 裁定
    //    「只有打包工序绑定了成品帘入库」⇒ 打包 = **入库**，报工页只出「成品入库」卡 + 打印入库标签）。
    //    服务端 `POST /api/worker/stock/finished-outbound` 保留（发货/商家侧口径不变，另单决定是否复用）。

    /** 页头「当前工人」——**服务端**来源（PAD 共用时前端 state 不可信）。 */
    async currentWorker() {
      const d = await request('/api/worker/production/current-worker')
      return { workerId: d.worker_id, workerNo: d.worker_no, workerName: d.worker_name }
    },

    /**
     * 自助读面（V141，母单 #5161）：`GET /api/worker/me` ⇒ 我是谁 + **本租户给我开了哪几个工人端页面**。
     *
     * 🔴 `pages` 只决定「页面上看不看得见」，**不是**权限码（后端 `WorkerProfileController` 的类注释
     * 有完整理由）：真正的准入仍在服务端（`/api/worker/**`）—— 前端拿不到、也不该拿它当授权。
     *
     * 🔴 读取失败**必须可分辨**（调用方据此 fail-open + 在页面上显式说出来）：这里把所有非 401 失败
     * （5xx / 断网 / 响应形状不对）**统一**抛成 `code = PAGES_UNREAD`，由 `app.mjs::refreshPages()`
     * 转成「按全开运行」+ 显式提示。
     * <p>刻意**不**在这里 fail-open：把「读不到」伪装成「读到了全开」，页面就没法把「这是降级态」
     * 说出来（后端只对**成功**的读面回非空数组 ⇒ 两种情况在此可分）。</p>
     */
    async readMe() {
      try {
        const d = await request('/api/worker/me')
        return {
          workerId: d.worker_id,
          workerName: d.worker_name,
          // `pages` 缺失 / 不是数组 ⇒ **原样**回 `null`（由调用方按 fail-open 处置），这里不补默认值
          pages: Array.isArray(d.pages) ? d.pages : null,
        }
      } catch (e) {
        if ((e == null ? void 0 : e.code) === SESSION_EXPIRED) throw e // 会话过期是身份面的事，原样上抛（调用方据此回落未登录）
        const err = new Error((_v6 => _v6 != null ? _v6 : '未能读取页面权限')((e == null ? void 0 : e.message)))
        err.code = PAGES_UNREAD
        err.status = (e == null ? void 0 : e.status)
        throw err
      }
    },

    /**
     * 一体机**裁高读面**（母单 #5161）：扫一次水洗唛 ⇒ 一屏（订单详情 + 逐部位裁剪高度）。
     *
     * 🔴 **只读**：`GET /api/worker/production/cutting-height?token=…` —— 本包**不写机器**
     * （不开串口、不发 Modbus、不写下发；用户 2026-09-29 裁定①）。页面终点 = 大字给出
     * 「请在机器屏输入 X.XXX 米」，由人在机器屏上输入。
     *
     * 计算全在**服务端**（复用 `CuttingHeightConfigService.preview` ⇒ 与商家端配置页预演同一份口径）：
     * 前端只渲染 `base` / `cutting_height` / `rounding` / `hits[]` / `misses[]` / `missing[]`，
     * **不自己算**命中、不猜缺值（缺 ⇒ `null`，页面显示「—」）。
     *
     * @param {string} token 码值（短码 / 裸 token / 整条印刷 URL —— 归一在服务端）
     */
    async readCuttingHeight(token) {
      const qs = new URLSearchParams({ token })
      return request(`/api/worker/production/cutting-height?${qs.toString()}`)
    },

    /**
     * 我的计件（issue #6767；issue #10162 起支持 `range=today|this_month|last_month` 明细）：
     * `GET /api/worker/piecework[?range=…|?month=YYYY-MM]` —— **只读**。
     *
     * 🔴 **零入参能指定看谁**：请求里**没有** `worker_id` / `worker_name`（身份只由
     * `X-Worker-Session-Id` 解，服务端作用域）。金额、件数、逐笔、未定价块**全部**来自服务端
     * （与商家端同一份聚合实现）—— 前端**不求和**、不推算期间边界（日期由服务端算）。
     *
     * @param {{range?: string, month?: string}} [p] 缺省 = 服务端按业务当前自然月（Asia/Shanghai）
     */
    async readPiecework({ range, month } = {}) {
      const qs = new URLSearchParams()
      if (range) qs.set('range', range)
      if (month) qs.set('month', month)
      const suffix = qs.toString() ? `?${qs.toString()}` : ''
      return request(`/api/worker/piecework${suffix}`)
    },

    /**
     * 扫码完成 —— **工人页唯一的写入口**（切片② 的 `POST /api/worker/production/scan/complete`）。
     *
     * 一次事务（明细 + CAS 推进 + `done_at` + 完工判定）+ 未确定工序拒绝记账（422，零写入）
     * + 幂等（同键 ⇒ 回放首次结果，不重复计件）**都在服务端**：前端不做推断、不猜工序、不定数量。
     *
     * 🔴 无 session ⇒ **抛错且一个请求都不发**（fail-closed；未登录不能报工）。
     *
     * @param {object} p
     * @param {string} p.token 码值（新码 ⇒ 套 × 部位由码给出）
     * @param {string} [p.operationId] 一键改：工人显式指定的工序（服务端校验**归属本次扫码部位**，
     *        不属于 ⇒ 422 —— 防呆④ 在服务端，不在前端）
     * @param {object} [p.selection] 旧码收口（#4794）：工人从降级清单里选的 `{setId, orderItemId}`。
     *        **只在旧码路径**由 `render.mjs` 的 `legacySelection()` 给出（新码恒 null ⇒ body 只带
     *        token）。它**不**决定工序：工序仍由服务端推断（防呆⑤）。
     * @param {number} [p.qty] 省略 = 服务端取「剩余应做」（A 模式：做完扫一次 = 完工）
     * @param {string} [p.batchNo] 裁剪批次（issue #7647）：**只有** `batch_required` 为真的屏才传，
     *        trim 后非空才进请求体；合法性与归属（该批次是否属于本行商品 / SKU）由服务端硬闸（422）。
     * @param {string} [p.clientRequestId] 幂等键（**同一次提交必须复用同一个**）
     */
    async completeByScan({ token, operationId, qty, qualifiedQty, workType, batchNo, selection, clientRequestId } = {}) {
      // 🔴 白名单式构造（**不是**把入参展开）：默认**只带 token** —— 调用方硬塞
      // `unit_price` / `factor` / `worker_id` / 顶层 `setId`/`orderItemId` 也进不去请求体。
      // 历史计件单价在**报工那一刻**由服务端固化（§3.6 W6 红线），前端永远不参与定价。
      if (!(session == null ? void 0 : session.sessionId)) {
        const err = new Error('尚未登录工人身份，请先用工号 + PIN 登录')
        err.code = SESSION_EXPIRED
        throw err
      }
      const body = { token }
      if (operationId) body.operation_id = operationId
      // 旧码收口（#4794）：只从**具名的** `selection` 通道取（顶层 setId/orderItemId 仍被忽略）；
      // V273 / issue #10643：件 = 商品行（order_item_id 必须有；set_id 仅展示/旧后端兼容）
      if (selection == null ? void 0 : selection.orderItemId) {
        if (selection.setId) body.set_id = selection.setId
        body.order_item_id = selection.orderItemId
      }
      if (qty !== undefined && qty !== null) body.qty = qty
      if (qualifiedQty !== undefined && qualifiedQty !== null) body.qualified_qty = qualifiedQty
      if (workType) body.work_type = workType
      // 🔴 裁剪批次（issue #7647）：同样**白名单式**——只有 trim 后非空才进 body。
      //    非裁剪工序调用方根本不传 ⇒ 请求体与改前**逐字节相同**；批次号是否合法 / 属于本行由服务端硬闸。
      if (typeof batchNo === 'string' && batchNo.trim()) body.batch_no = batchNo.trim()
      const data = await request('/api/worker/production/scan/complete', {
        method: 'POST',
        // 刻意**不含** worker_id / worker_name：身份由 X-Worker-Session-Id 解（设计 §3.1）
        body,
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
      return {
        operationId: data.operation_id,
        doneQty: data.done_qty,
        status: data.status,
        orderCompleted: data.order_completed,
        replayed: data.replayed === true,
        // 切片② 追加的「一屏闭环回执」（`ProductionScanCompleteService.enrichRemainingOperations`）
        setNo: data.set_no,
        position: data.position,
        setProgress: data.set_progress,
        setCompleted: data.set_completed,
        nextOperation: data.next_operation,
        nextAlternatives: Array.isArray(data.next_alternatives) ? data.next_alternatives : [],
        // 裁剪批次回执（issue #7647）：三键**可能缺键**（老后端 / 非裁剪工序）⇒ 原样透出，
        // 由渲染层按「缺键就缺」处理（绝不把 `undefined` / `NaN` 印上屏）。
        batchNo: data.batch_no,
        batchRemaining: data.batch_remaining,
        batchShortageMeters: data.batch_shortage_meters,
        // 打包工序的成品入库块（issue #7845）：服务端随回执下发（入库单 / 仓位 / 标签 / 质检结论）；
        // 缺键（非打包工序 / 未接线）⇒ null（页面按「没有入库卡」处理，不编造）。
        finishedInbound: (data.finished_inbound != null ? data.finished_inbound : null),
        // issue #10365：入库失败的原因也要透出来（旧版只映射 finished_inbound ⇒ 工人只看到「已报工」）
        finishedInboundError: (typeof data.finished_inbound_error === 'string' && data.finished_inbound_error)
          ? data.finished_inbound_error : null,
        // 下一屏的批次判据（issue #7647）：服务端已经用**同一次重解析**算好（报「裁剪」后下一道通常是
        // 「打包」⇒ 不需要批次；报废不推进进度 ⇒ 下一道仍是「裁剪」⇒ 仍需要）。页面据此渲染下一屏，
        // **不沿用上一屏的旧值**（那会让打包屏多出输入框、或让裁剪屏填不了批次）。缺键 ⇒ false/null/[]。
        nextBatchRequired: data.next_batch_required === true,
        nextBatchNo: typeof data.next_batch_no === 'string' ? data.next_batch_no : null,
        nextBatchCandidates: Array.isArray(data.next_batch_candidates) ? data.next_batch_candidates : [],
        // 本套工序明细（回执里的最新一份，issue #10337 F-05）：报工后列表行必须跟着刷新
        setOverview: (data.set_overview != null ? data.set_overview : null),
      }
    },

    // ════════════════════════════════════════════════════════════════════════════════
    // 质检（issue #7162）：扫水洗唛后读「这一件」的最新判定 / 录判定（生成质检单）。
    //
    // 🔴 走 `/api/worker/quality/**`（**不是** `/api/admin/quality-inspections`）：
    //    工人 session 恒无 RBAC 权限码、`/api/admin/**` 对 worker 一律 403；
    //    服务端把「工人档案里有 inspect 页」当写准入（见 WorkerQualityController）。
    // 🔴 身份只由 `X-Worker-Session-Id` 解：body 里不带 worker_id / inspector_id。

    /**
     * 这一件成品帘的最新质检判定（无记录 ⇒ `latest = null` = 「未检」，**不是**「合格」）。
     *
     * @param {string} orderItemId 成品帘（`order_items.id`）—— 水洗唛扫码结果里的 `position.order_item_id`
     */
    async qualityLatest(orderItemId, setNo) {
      const q = new URLSearchParams({ order_item_id: orderItemId })
      // set_no 仅展示快照 / 旧后端兼容（V273 / #10643：件 = 商品行；新后端忽略 set_no）
      if (setNo !== null && setNo !== undefined && String(setNo).trim() !== '') q.set('set_no', String(setNo).trim())
      const data = await request(`/api/worker/quality/latest?${q.toString()}`)
      return {
        orderItemId: (_v7 => _v7 != null ? _v7 : orderItemId)((data == null ? void 0 : data.order_item_id)),
        latest: (_v8 => _v8 != null ? _v8 : null)((data == null ? void 0 : data.latest)),
        // 记录列表（最新在前）：页面「质检记录（做工）」块 + 待复检门禁都读它（服务端口径，前端不聚合）
        records: Array.isArray((data == null ? void 0 : data.records)) ? data.records : [],
        // 问题类型字典（issue #10604 W1）：服务端随读面下发 `reasons`，此前只映射了三键
        // ⇒ `state.quality.reasons` 恒空、表单永显「问题类型读取中…」且无法提交（要求 reasonCode）。
        // 缺键 / 非数组 ⇒ 空数组（由渲染层说「读取中」）。
        reasons: Array.isArray((data == null ? void 0 : data.reasons)) ? data.reasons : [],
      }
    },

    /**
     * 录一条质检判定 ⇒ 生成一张**质检单**（`POST /api/worker/quality/inspections`）。
     *
     * 判定 ≠ 合格时服务端要求原因（缺 ⇒ 422，零写入）；前端先拦一次只为不白跑网络。
     * 闭环（issue #7973）：同一件最新判定 = 返工且未复检 ⇒ 普通「记返工」被服务端 409 拒；
     * 复检【仍有问题】必须带 `recheck:true`（显式的新一轮判定）。
     */
    async createQuality({ orderItemId, result, reason, reasonCode, setNo, recheck, clientRequestId } = {}) {
      if (!(session == null ? void 0 : session.sessionId)) {
        const err = new Error('尚未登录工人身份，请先用工号 + PIN 登录')
        err.code = SESSION_EXPIRED
        throw err
      }
      const body = { order_item_id: orderItemId, result }
      // 展示快照 / 旧后端兼容（V273 / #10643：件 = 商品行 order_item_id；新后端忽略 set_no）
      if (setNo) body.set_no = setNo
      // 原因字典项（issue #7197 ①）：判定 ≠ 合格时的**必填**键；自由补充另走 `reason`
      if (reasonCode) body.reason_code = reasonCode
      if (reason) body.reason = reason
      // 复检回路（issue #7973）：只有从「待复检」点的【复检仍有问题】才带 true ——
      // 普通「记返工」在待复检状态下会被服务端 409 拒（不靠前端自觉）。
      if (recheck === true) body.recheck = true
      return request('/api/worker/quality/inspections', {
        method: 'POST',
        body,
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
    },

    // ════════════════════════════════════════════════════════════════════════════════
    // 返工（issue #7860）：**任一工序工人**都能报返工 + 手机端「报返工的加工单列表」。
    //
    // 🔴 与质检（`/api/worker/quality/**`）不是一件事：返工 = 报工三态里的 `work_type='rework'`。
    //    服务端把该工人这道工序**最近一笔 `normal` 报工改记为返工**（回退 `done_qty` / `done_at` /
    //    加工单完成态，计件随之归零）并生成一张 `source='worker'` 的**返工单**。
    // 🔴 报返工的准入 = 有效工人 session（不看打包工序、不看 `inspect` 页）；
    //    列表读面才按工人档案的页面键 `rework` 判 403（逐人开，默认不含）。
    // ════════════════════════════════════════════════════════════════════════════════

    /**
     * 报返工（`POST /api/worker/production/rework`）。
     *
     * @param {{token:string, operationId?:string, reason:string, qty?:number, clientRequestId?:string}} p
     * @returns {Promise<{reworkNo:string, operationName:string, qty:number|null, doneQty:number|null,
     *   status:string|null, orderCompleted:boolean}>}
     */
    async reportRework({ token, operationId, reason, qty, clientRequestId } = {}) {
      if (!(session == null ? void 0 : session.sessionId)) {
        const err = new Error('尚未登录工人身份，请先用工号 + PIN 登录')
        err.code = SESSION_EXPIRED
        throw err
      }
      // 🔴 白名单式 body：**不含** worker_id / worker_name（身份只由 X-Worker-Session-Id 解）
      const body = { token }
      if (operationId) body.operation_id = operationId
      if (reason) body.reason = reason
      if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) body.qty = qty
      const data = await request('/api/worker/production/rework', {
        method: 'POST',
        body,
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
      return {
        reworkNo: (_v9 => _v9 != null ? _v9 : null)((data == null ? void 0 : data.rework_no)),
        operationName: (_v10 => _v10 != null ? _v10 : null)((data == null ? void 0 : data.operation_name)),
        qty: (_v11 => _v11 != null ? _v11 : null)((data == null ? void 0 : data.qty)),
        doneQty: (_v12 => _v12 != null ? _v12 : null)((data == null ? void 0 : data.done_qty)),
        status: (_v13 => _v13 != null ? _v13 : null)((data == null ? void 0 : data.status)),
        orderCompleted: (data == null ? void 0 : data.order_completed) === true,
      }
    },

    /**
     * 「报返工的加工单列表」（`GET /api/worker/production/rework-orders`）。
     *
     * 行内全部字段由服务端聚合（本页不筛不排不补算）；行形状见 `src/rework.mjs` 的注释。
     */
    async listReworkOrders() {
      return request('/api/worker/production/rework-orders')
    },

    // ════════════════════════════════════════════════════════════════════════════════
    // 发货面（issue #5648）：拍照识别 → 打包 / 发货 / 撤销 → 读实发
    //
    // 🔴 与报工**同一份**客户端、同一套纪律：身份只由 `X-Worker-Session-Id` 解，
    //    body 里**没有** worker_id / worker_name（发货留痕是责任凭证，不能由前端自称）。
    // 🔴 也**没有**商家权限码：这四个端点在 `/api/worker/shipment/**` 上，
    //    准入判据 = 有效工人 session（后端 `WorkerShipmentController` 的类注释有完整理由）。
    // ════════════════════════════════════════════════════════════════════════════════

    /**
     * **全完工待发货列表**（issue #7761）：工人端发货页的第一屏。
     *
     * 只回「可发货状态 + **多套全部完工** + 作业单已完工」的订单（判据全在服务端，前端不筛）——
     * 行内带收货信息（收货人 / 电话 / 地址）与物流类型 / 公司，成品出库单直接读它，不再逐单回查。
     */
    async listReadyShipments() {
      return request('/api/worker/shipment/orders')
    },

    /**
     * 拍照识别：图 → 订单行 / 商品标签上的**文字**候选（**不落库、不提交**）。
     *
     * 识别不确定 ⇒ 服务端**不预填**（那一格 `value` 为 null + 给 reason）⇒
     * 页面用 `prefillFromRecognition()` 把它显示成**空框 + 「请手工填写」**，绝不猜。
     *
     * @param {string[]} images 已上传图片的 URL 列表
     */
    async recognizeShipment(images) {
      return request('/api/worker/shipment/recognize', {
        method: 'POST',
        body: { images: [...((images != null ? images : []))] },
      })
    },

    /** 打包：`confirmed|producing → packed`（用户裁定：打包与发货都是工人的动作）。 */
    async packOrder(orderId, clientRequestId) {
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}/pack`, {
        method: 'POST',
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
    },

    /**
     * 发货：记**实发**明细 + 物流 + 原子流转 `shipped`（一次事务，一个入口）。
     *
     * 🔴 无 session ⇒ **抛错且一个请求都不发**（fail-closed，与报工同口径）。
     * 🔴 body 由 `shipment.mjs` 的 `buildShipBody()` **白名单**构造后传入 ——
     *    本方法不再展开入参（避免调用方硬塞 `worker_id` 之类）。
     */
    async shipOrder(orderId, body, clientRequestId) {
      if (!(session == null ? void 0 : session.sessionId)) {
        const err = new Error('尚未登录工人身份，请先用工号 + PIN 登录')
        err.code = SESSION_EXPIRED
        throw err
      }
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}/ship`, {
        method: 'POST',
        body,
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
    },

    /**
     * 整单出库完成（issue #10135）：成品出库单预览里的「出库完成」按钮。
     * 与 shipOrder 同一套会话头 + 幂等键；无 session ⇒ 不发请求（fail-closed）。
     */
    async completeOutboundOrder(orderId, clientRequestId) {
      if (!(session == null ? void 0 : session.sessionId)) {
        const err = new Error('尚未登录工人身份，请先用工号 + PIN 登录')
        err.code = SESSION_EXPIRED
        throw err
      }
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}/outbound-complete`, {
        method: 'POST',
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
    },

    /** 撤销打包：`packed → producing`（**必带理由** —— 已打包是涉责任状态，不留痕不给撤）。 */
    async unpackOrder(orderId, reason, clientRequestId) {
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}/unpack`, {
        method: 'POST',
        body: { reason },
        extraHeaders: clientRequestId ? { [CLIENT_REQUEST_ID_HEADER]: clientRequestId } : {},
      })
    },

    /** 发货读面：状态 + 发货单（照片引用 / 识别留痕 / 撤销留痕）+ **实发套/件/卷**。 */
    async readShipment(orderId) {
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}`)
    },

    /** 出库页面单订单详情（issue #10270）：订单详情 / 成品帘明细 + 仓位 / 已完成套数。 */
    async readOutboundView(orderId) {
      return request(`/api/worker/shipment/orders/${encodeURIComponent(orderId)}/outbound-view`)
    },
  }
}
