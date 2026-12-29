// case_ids: BM-014, BM-015, BM-025
/**
 * 工人**扫码报工**页（issue #7812 P2a）—— 小程序原生页（也随 `/b/` H5 一起编译）。
 *
 * ## 这一页回答什么
 *
 * 「我这一件该报哪道工序、报了多少」。流程 = **扫一扫（或手输码）→ 一屏 → 报工 → 回执**，
 * 记账/工序推断/完工判定**全在服务端**（`/api/worker/production/scan[/complete]`），端侧只做三件事：
 * 把码递上去、把服务端说的一屏摆出来、把工人点的这一下递回去。
 *
 * ## 四条硬约束（判据在 `src/utils/reportState.ts`，本页只按它渲染）
 *
 * ① 旧码（`granularity:'order'`）⇒ 进「选一件」态，**绝不默认取第 1 件**；
 * ② 工序未确定（`operation == null`）⇒ **不出报工按钮**；
 * ③ 未登录 ⇒ **不出报工按钮**，**就地**给与终端 `/w/` 逐字一致的登录表单（issue #8194：
 *    不再跳三角色登录页 —— 手里那个码不绕路、扫码这一步不被别的页面打断）；
 * ④ 回执 ⇒ 只显示服务端给的「下一道 / 本套已完成」，**前端不猜下一道**。
 *
 * ## 微信 A 档「扫普通链接二维码打开小程序」（issue #8196）
 *
 * 纸上的码 `https://app.migaozn.com/s/<短码>` 永不变（已印出去不可重印）。H5 靠服务端 302 落到
 * `/b/?t=<token>`；小程序里微信把整条链接放进 `getEnterOptionsSync().query.q`，而**小程序不跟随
 * 302** ⇒ `/s/<短码>` 这一支先经短链 JSON 面（`GET /s/<短码>/json`）换 token，再走本页既有流程
 * （未登录 ⇒ 就地登录，登录后继续手里的码）。未知 / 已撤销的码**明确报错**、不重试；读不到时
 * 退回既有行为（短码原样交给工人扫码端点 —— `ProductionScanService` 本来就认短码）。
 *
 * ## 与 H5 `/w/` 的关系（收口方向 = #7806）
 *
 * 本页是纸上的码的**落地面**（issue #7879：`/s/` `/o/` 302 → `/b/?t=<token>` ⇒ h5 启动器把 token
 * 交给本页），语义与 H5 `/w/` 逐条对齐；`/w/` 转入兼容期（静态面可直连，但不再是任何 302 的目标，
 * 退役属 #7806 P3）。**记账口径一字未动**（扫码 = 开工/领活、单价在报工那刻固化）。
 *
 * ## 不做（照实登记）
 *
 * 机台/裁高、质检区块属于 `/w/` 的其它面（P2b），本页不渲染；
 * **成品入库卡 + 入库标签（50×70）打印**已随 issue #8287 搬到本页（服务端随扫码 / 报工回执
 * 下发 `finished_inbound`，端侧不拼字段）；发货/入库的其它入口仍走工作台。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { fetchCurrentWorker, fetchWorkerPages, workerLogin } from '../../../services/workerService'
import { completeByScan, handoverCandidates, scanResolve, transferClaim, type HandoverCandidate } from '../../../services/productionService'
import { searchBatchCandidates } from '../../../services/workerProductionBatchService'
import { reportRework } from '../../../services/workerReworkService'
import {
  clearWorkerSession,
  hasWorkerSession,
  type CurrentWorker,
} from '../../../utils/workerSession'
import { useWorkerReadyOnShow } from '../../../utils/useWorkerReadyOnShow'
import DeliveryHint from '../../../components/DeliveryHint'
import {
  BATCH_GATE_HINT,
  MISSING,
  applyReceipt,
  applyOverviewRefresh,
  applyScan,
  autoReportable,
  batchBlocked,
  canReport,
  canReportRework,
  currentBatchNo,
  hasReworkRecords,
  initialState,
  kindText,
  legacyPieces,
  legacySelection,
  openReworkRecord,
  operationName,
  pickPiece,
  progressText,
  qtyText,
  REWORK_STATUS_LABELS,
  reworkLocated,
  reworkRecordRows,
  reworkRecords,
  titleText,
  tokensFromScanResult,
  type ReportBatchCandidate,
  type ReportState,
  type ReportView,
} from '../../../utils/reportState'
import { REWORK_PAGE_ROUTE, WORKER_HOME_ROUTE } from '../../../utils/inbound/gaps'
import { menuVisible, REWORK_PAGE_KEY } from '../../../utils/workerMenu'
// 🔴 入口参数的提取**不在本页判平台**（issue #7879）：h5 读 URL search、小程序读
// `getEnterOptionsSync()` / 页面参数，两条都收口到 `utils/scanInput.ts` 的同一个解析器
import {
  currentEntryLanding,
  rememberReportReturn,
  takeReportReturn,
} from '../../../utils/reportEntry'
import { cutBatchLandingUrl } from '../../../utils/inbound/deepLink'
// 🔴 未登录**就地**登录（issue #8194）：表单 = 与终端 `/w/` 逐字一致的共享组件
// （判据 tests/worker-login-parity.test.ts）。本页不再跳三角色登录页。
import WorkerLoginForm, {
  WORKER_LOGIN_FAILED_FALLBACK,
  type WorkerLoginSubmitResult,
  type WorkerLoginValues,
} from '../../../components/WorkerLoginForm'
// 🔴 短链 JSON 面（issue #8196）：A 档「扫普通链接二维码打开小程序」里微信把整条链接放进 `q`，
// 而**小程序不跟随 302** ⇒ `/s/<短码>` 这一支要先换 token（服务端 `GET /s/{短码}/json`）。
// 只有这一份调用点（前端不许再拼第二份「短码 ⇒ token」的映射）。
import {
  WORKER_SHORT_LINK_INVALID_HINT,
  resolveWorkerShortLink,
} from '../../../services/workerShortLinkService'
// 成品入库卡 + 50×70 入库标签（issue #8287）：数据只来自服务端 `finished_inbound`；
// 打印走「行式标签」通道（与入库标签的「必留痕」通道分开，见 labelPrint.ts 文件头）。
import {
  finishedInboundBinText,
  finishedInboundQualityText,
  finishedInboundRows,
  finishedInboundShipped,
  finishedInboundSpec,
} from '../../../utils/labels/finishedInbound'
// 本套工序（全量只读展示，issue #10022）：形状归一在自己的纯函数里，页面只摆
import { overviewGroups, overviewTotalCount } from '../../../utils/reportOverview'
import { currentPositionSpecRows } from '../../../utils/workerPositionInfo'
import { ROWS_LABEL_MISSING, renderRowsLabel } from '../../../utils/labels/rowsLabel'
import { createH5CanvasFactory, SDK_UNAVAILABLE_HINT } from '../../../utils/inbound/labelPageKit'
import { printRowsLabel } from '../../../utils/inbound/labelPrint'
import { probePrintCapability } from '../../../utils/inbound/printCapability'
import { createPrintTransport } from '../../../utils/inbound/terminalTransport'
import { useNativeScanState } from '../../../utils/useNativeScanState'
import { useFontScale } from '../../../hooks/useFontScale'
import { fontScaleClass } from '../../../utils/fontScale'
import './index.scss'
import { WorkerBackLink } from '../../../components/WorkerBackLink'
import { FontScaleButton } from '../../../components/FontScaleButton'
import { WorkerScanBar } from '../../../components/WorkerScanBar'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'

/** 读面失败兜底（技术原文留在请求层）。 */
export const RESOLVE_FAILED_HINT = '扫码结果读取失败，请重试'

/** 手输提示。 */
export const MANUAL_HINT = '输码（加工单号 / 订单号）'

/** 报工按钮文案（issue #6868 用户裁定「工人屏全部统一到『报』」）。 */
export const REPORT_BUTTON_TEXT = '报工'

/** 提交中（涉计件正确性：置真期间按钮 disabled + 改文案，防连点记两笔）。 */
export const REPORTING_TEXT = '提交中…'

let requestSeq = 0

/** 一次提交一个幂等键（重试同一次提交时**复用**它 —— 否则重试会记成两笔）。 */
export function newRequestId(): string {
  requestSeq += 1
  return `wr-${Date.now().toString(36)}-${requestSeq}`
}

/**
 * 工人档案绑定的工序集合（V235 / issue #9822；单值口径 #7749 的扩展）。
 *
 * <p>真相源 = `worker_operations`（数组，按管理员勾选顺序）；兼容期旧响应只有单值
 * `worker_operation`（恰好 1 道时服务端仍会下发）⇒ 读成单元素集合。空集合 = 不设工序。</p>
 */
function boundOperationNames(view: ReportView | null): string[] {
  const list = Array.isArray(view?.worker_operations)
    ? (view!.worker_operations as string[]).filter(
      (name) => typeof name === 'string' && name.trim() !== '',
    )
    : []
  if (list.length > 0) return list
  return view?.worker_operation ? [view.worker_operation] : []
}

export default function WorkerReportPage() {
  const fontScale = useFontScale()
  useWorkerReadyOnShow()
  const workerReady = hasWorkerSession()
  const { terminalCamera } = useNativeScanState()
  const [state, setState] = useState<ReportState>(() =>
    initialState(null),
  )
  const [manual, setManual] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  /** 页内错误（只用于「读不到 / 失败」这类非状态机的临时提示） */
  const [phaseError, setPhaseError] = useState('')
  /** 成品入库标签的打印态（置真期间按钮 disabled，防连点送两张） */
  const [printBusy, setPrintBusy] = useState(false)
  const [labelNotice, setLabelNotice] = useState('')
  /**
   * 入口解码后的码（issue #8196）：A 档 `q=/s/<短码>` ⇒ **token**；其余入口形态原样。
   * 入口效果只写它，页面别的分支只读 —— 免得每处都自己再看一遍入口参数（两处推导必然漂）。
   */
  const [entryCode, setEntryCode] = useState('')
  /** 入口本身不可用（未知 / 已撤销的码）：明确上屏，不进报工流程、不重试 */
  const [entryError, setEntryError] = useState('')
  const requestIdRef = useRef('')
  /** 幂等键对应的输入指纹：批次 / 工序 / 三态 / 数量 / 选择任一变化 ⇒ 必须换新键。 */
  const requestKeyRef = useRef('')
  /** 扫码解析成功后待自动提交的一笔（issue #10197：对齐终端 H5 #7845 的扫码即自动报工）。 */
  const autoReportPendingRef = useRef(false)
  /** 工人端页面集（issue #10139）：返工记录入口按 `rework` 键显隐（与工作台同一把尺子）。 */
  const [pages, setPages] = useState<string[] | null>(null)
  const [pagesUnread, setPagesUnread] = useState(false)
  /** 报返工表单（展开中才非空；说明必填，提交在飞期间禁用防重复提交）。 */
  const [reworkForm, setReworkForm] = useState<{
    reason: string
    submitting: boolean
    error: string | null
  } | null>(null)
  /** 刚占工（报工）的那道工序：报工=占工，工人可把它直接移交给同工序权限的工人（V279，issue #10813）。 */
  const [lastClaimed, setLastClaimed] = useState<{
    orderId: string
    operationId: string
    operationName: string
  } | null>(null)
  const [handoverTarget, setHandoverTarget] = useState<{
    orderId: string
    operationId: string
    operationName: string
  } | null>(null)
  const [handoverCandidatesList, setHandoverCandidatesList] = useState<HandoverCandidate[]>([])
  const [handoverLoading, setHandoverLoading] = useState(false)
  const [handoverSubmitting, setHandoverSubmitting] = useState(false)
  const [handoverTo, setHandoverTo] = useState('')
  const [handoverError, setHandoverError] = useState('')
  const [handoverNotice, setHandoverNotice] = useState('')
  /**
   * 裁剪批次候选列表（issue #10798）：
   *  · 点输入框（focus）⇒ 先展示服务端给的「余量够裁剪」的同 SKU 前 8 条；
   *  · 输入关键词 ⇒ 在满足条件的批次里做模糊匹配（批次号包含关键词，忽略大小写）；
   *  · 点选候选 / 失焦 / 换屏即收起。
   */
  const [batchListOpen, setBatchListOpen] = useState(false)
  /** 当前搜索词（'' = 未输入，展示前 8 条满足条件的批次） */
  const [batchSearch, setBatchSearch] = useState('')
  /** 搜索回执（服务端只在同一 SKU 且余量够裁剪的批次里找；null = 还在搜） */
  const [batchResults, setBatchResults] = useState<ReportBatchCandidate[] | null>(null)
  const [batchSearchFailed, setBatchSearchFailed] = useState(false)
  const batchSearchSeqRef = useRef(0)
  const batchBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (batchBlurTimerRef.current) clearTimeout(batchBlurTimerRef.current)
  }, [])

  // 换屏（新的解析结果 / 报工回执推进到下一道）⇒ 收起上一屏的批次候选与结果
  useEffect(() => {
    batchSearchSeqRef.current += 1
    setBatchListOpen(false)
    setBatchSearch('')
    setBatchResults(null)
    setBatchSearchFailed(false)
  }, [state.view])

  // 列表打开 / 输入关键词 ⇒ 服务端按同一 SKU 找（空关键词 = 前 8 条够裁批次）；旧响应按序号丢弃
  useEffect(() => {
    const query = batchSearch.trim()
    const operationId = state.view?.operation?.operation_id
    batchSearchSeqRef.current += 1
    const seq = batchSearchSeqRef.current
    setBatchSearchFailed(false)
    if (!batchListOpen || !operationId) {
      setBatchResults(null)
      return
    }
    setBatchResults(null)
    void searchBatchCandidates(operationId, query).then((res) => {
      if (seq !== batchSearchSeqRef.current) return
      if (!res.success) {
        setBatchResults(null)
        setBatchSearchFailed(true)
        return
      }
      setBatchResults((res.data?.batch_candidates ?? []) as ReportBatchCandidate[])
    })
  }, [batchListOpen, batchSearch, state.view?.operation?.operation_id])

  // ① 身份：本机没有工人身份 ⇒ 直接给登录引导（不出任何报工按钮）
  useEffect(() => {
    if (!workerReady) {
      setState({ ...initialState(null), mode: 'unauthorized' })
      return
    }
    void fetchCurrentWorker().then((res) => {
      if (res.success && res.data) {
        const worker = res.data as CurrentWorker
        setState((prev) => ({ ...prev, worker, mode: prev.view ? prev.mode : 'scan' }))
        return
      }
      // 身份读不到（401 / 闲置超时）⇒ 清本机并回到未登录（绝不按上一个人的身份报工）
      clearWorkerSession()
      setState({ ...initialState(null), mode: 'unauthorized' })
    })
  }, [workerReady])

  // 页面集：只决定「返工记录」入口显不显示（不是访问拦截）；读不到 ⇒ fail-open 全开 + 提示
  useEffect(() => {
    if (!state.worker) return
    void fetchWorkerPages().then((res) => {
      if (res.unauthorized) {
        clearWorkerSession()
        setState({ ...initialState(null), mode: 'unauthorized' })
        return
      }
      setPages(res.pages)
      setPagesUnread(res.unread)
    })
  }, [state.worker])

  useDidShow(
    useCallback(() => {
      // 从登录页回来 ⇒ 本机已有身份时补一次读取（登录后直接能扫）
      if (hasWorkerSession() && !state.worker) {
        void fetchCurrentWorker().then((res) => {
          if (res.success && res.data) {
            setState((prev) => ({ ...prev, worker: res.data as CurrentWorker, mode: 'scan' }))
          }
        })
      }
    }, [state.worker]),
  )

  /** 解析：token（+ 可选工序 / 旧码选择）→ 一屏。 */
  const resolve = useCallback(
    async (
      value: string,
      options: { operationId?: string | null; selection?: any; auto?: boolean } = {},
    ) => {
      const code = String(value ?? '').trim()
      if (code === '') return
      setBusy(true)
      setPhaseError('')
      setMessage('')
      const res = await scanResolve(code, options.operationId ?? undefined, options.selection ?? null)
      setBusy(false)
      if (res.success && res.data) {
        setToken(code)
        setReworkForm(null)
        setState((prev) => {
          const next = applyScan(prev, res.data as unknown as ReportView)
          if (options.auto === true && autoReportable(next, next.view)) {
            autoReportPendingRef.current = true
          }
          return next
        })
        return
      }
      if (res.statusCode === 401) {
        clearWorkerSession()
        setState({ ...initialState(null), mode: 'unauthorized' })
        return
      }
      setPhaseError(res.message || RESOLVE_FAILED_HINT)
      setState((prev) => ({ ...prev, error: res.message || RESOLVE_FAILED_HINT }))
    },
    [],
  )

  /**
   * 🔴 **入口解码**（issue #8196）：A 档「扫码」在小程序里拿到的是 `getEnterOptionsSync().query.q`
   * （整条链接 URL-encoded），而**小程序不跟随服务端 302** ⇒ `/s/<短码>` 这一支必须先用短链 JSON
   * 面换回 token（`GET /s/{短码}/json`）。
   *
   * 三种结局，都是**有界**的（`entryResolvedRef` 保证只读一次入口、只解析一次，错误态不重试）：
   * ① 换到 token ⇒ 走下面的既有报工流程（未登录则先就地登录，登录后继续）；
   * ② 未知 / 已撤销（404 / 410）⇒ 明确错误上屏（不必等工人填完 PIN 才说「码坏了」）；
   * ③ 读不到（离线 / 旧后端没有这条路径）⇒ 退回既有行为：短码原样交给工人扫码端点
   *    （`ProductionScanService` 本来就认短码）—— **已印出去的码不能因为新版前端而作废**。
   *
   * 其余入口形态（`…/b/report/?t=<token>`、页面参数 `t`、无码）**原样**，行为与改前逐字一致。
   */
  const entryResolvedRef = useRef(false)
  useEffect(() => {
    if (entryResolvedRef.current) return
    entryResolvedRef.current = true
    const landing = currentEntryLanding()
    // 🔴 整单批量裁剪码（issue #10453）：`/s/b/<加工单短码>` 与部位码共用 `/s/` 微信规则，
    // 但落地面是小程序“本单批量裁剪”页。这里只做入口分流——扫码后不自动报工，也不把
    // 加工单短码当报工 token 交给报工接口（那会把整单错当一件）。
    if (landing.kind === 'cut_batch' && landing.code !== '') {
      Taro.redirectTo({ url: cutBatchLandingUrl(landing.code) })
      return
    }
    if (landing.kind !== 'report' || landing.code === '') return
    if (landing.from !== 'link-qr-short') {
      setEntryCode(landing.code)
      return
    }
    void resolveWorkerShortLink(landing.code).then((res) => {
      if (res.success && res.data) {
        setEntryCode(res.data.token)
        return
      }
      if (res.statusCode === 404 || res.statusCode === 410) {
        setEntryError(WORKER_SHORT_LINK_INVALID_HINT)
        return
      }
      setEntryCode(landing.code)
    })
  }, [])

  /**
   * 🔴 **入口即解析**（issue #7879）：h5 启动器 `redirectTo` 带 `?t=<token>`、小程序冷启动的
   * `query.q`（A 档「扫普通链接二维码打开小程序」）/ `query.scene`（B 档小程序码）—— 三条都经
   * `currentEntryLanding()` 归一 ⇒ 工人扫码后**不必再手输一次**。
   *
   * 只消费返回值（页面里**不判平台**）；身份未就绪时先等（上面的身份 effect 会把它设成
   * `scan` / `unauthorized`）。未登录时**就地**登录（下面的 `signIn`），登录成功后由它接着解析。
   * 手里的码 = `entryCode`（A 档已换过 token；其余形态原样）。
   */
  const entryDoneRef = useRef(false)
  useEffect(() => {
    if (entryDoneRef.current) return
    if (entryCode === '') return
    if (state.mode === 'unauthorized' || !state.worker) return
    entryDoneRef.current = true
    void resolve(entryCode, { auto: true })
  }, [entryCode, state.mode, state.worker, resolve])

  /**
   * 🔴 **未登录 + 手里有码 ⇒ 先记下「登录后接着报这个码」**（issue #8194）：走
   * `utils/reportEntry.ts` 的**同一份**一次性记录（不是第二套待报码通道）——
   * 工人填 PIN 期间页面被系统回收 / 刷新，码不会丢；登录成功后由下面的 `signIn` 读回（读到即清）。
   *
   * issue #8196：记的是**入口解码后的码**（A 档 = token）—— 死码（404 / 410）不记，
   * 免得登录成功后白解析一次、再给一遍同样的错误。
   */
  useEffect(() => {
    if (state.mode !== 'unauthorized') return
    if (entryCode === '') return
    rememberReportReturn(entryCode)
  }, [state.mode, entryCode])

  /**
   * 未登录 ⇒ **就地**登录（issue #8194；不再跳三角色登录页）。
   *
   * 表单 = 共享组件 `WorkerLoginForm`（与终端 `/w/` 逐字一致，判据 `tests/worker-login-parity.test.ts`）。
   * 成功后**留在本页**继续手里的那个码；无码 ⇒ 回工人首页（不在报工页留一个空壳）。
   */
  const signIn = useCallback(
    async (values: WorkerLoginValues): Promise<WorkerLoginSubmitResult> => {
      // 设备标签不传：`/w/` 没有那一格
      const res = await workerLogin(
        values.workerNo,
        values.pin,
        undefined,
        values.enterpriseCode,
      )
      if (!res.success) {
        return { ok: false, message: res.message || WORKER_LOGIN_FAILED_FALLBACK }
      }
      // 登录已签发工人 session ⇒ 读回服务端认定的身份（页头的「当前工人」是计件凭证，不自己拼）
      const current = await fetchCurrentWorker()
      if (!current.success || !current.data) {
        clearWorkerSession()
        return { ok: false, message: '登录已成功，但没能读到工人身份，请再试一次' }
      }
      setState(initialState(current.data as CurrentWorker))
      // 一次性记录读回（读到即清）；存储写失败时退回入口解码后的码（码不能因为记不住就丢）
      const back = takeReportReturn()
      // 手输码在解析前遇 401 时 token 还没落 state ⇒ 退回 manual，登录后继续手里的码（#10317）。
      const code = back.code || entryCode || token || manual.trim()
      // 上面那条入口 effect 不得再解析一次（同一个码只递一次服务端）
      entryDoneRef.current = true
      if (code) {
        await resolve(code, { auto: true })
      } else {
        Taro.redirectTo({ url: WORKER_HOME_ROUTE })
      }
      return { ok: true, workerName: res.data?.worker_name ?? null }
    },
    [entryCode, manual, resolve, token],
  )

  const submit = useCallback(async (auto = false) => {
    const view = state.view
    if (state.submitting || !canReport(state, view) || !view) return
    const operation = view.operation!
    const selection = legacySelection(state)
    const qtyRaw = operation.qty
    const qty = qtyRaw === null || qtyRaw === undefined ? null : Number(qtyRaw)
    // issue #10137：工人没改输入框时也要提交服务端预填的分配批次（改前只在 state.batchNo 非空时带
    // batch_no ⇒ 预填值不提交 ⇒ 裁剪报工 422 BATCH_REQUIRED）。issue #10197 起统一走
    // `currentBatchNo`（与 H5 同一份），且 `completeByScan` 不再丢弃 payload.batch_no。
    const batchNo = currentBatchNo(state, view)
    // 🔴 幂等键只服务「同一输入的重试」：改批次 / 换工序 / 改三态 / 改数量 / 改选择 ⇒ 换新键。
    //    否则首次已成功但响应丢失时，改完输入再提交会被服务端回放旧结果（显示成功、新输入没记上）。
    const requestKey = JSON.stringify([token, operation.operation_id, qty, batchNo, state.workType, selection])
    if (!requestIdRef.current || requestKeyRef.current !== requestKey) {
      requestIdRef.current = newRequestId()
      requestKeyRef.current = requestKey
    }
    // 强提示要说的「这一笔报了什么」——在发请求前就定下来（回执里没有这些字段）
    const submitted = {
      name: operationName(operation),
      qty: operation.qty,
      unit: operation.unit,
      workType: state.workType,
      auto,
    }
    setState((prev) => ({ ...prev, submitting: true, error: null, submitError: null }))
    // 🔴 单写入口复用：`completeByScan` 是 bmini 报工写面的**唯一实现**
    // （守卫 tests/production-single-write-entry.test.ts）；本页只补「旧码选择」与三态两件事。
    const res = await completeByScan(
      token,
      operation.operation_id,
      requestIdRef.current,
      {
        ...(Number.isFinite(qty as number) ? { qty: qty as number } : {}),
        // 非「正常」一律显式 0 合格（服务端缺省 = qty，会把报废记成满额合格）
        ...(state.workType === 'normal' ? {} : { qualified_qty: 0, work_type: state.workType }),
        ...(batchNo !== '' ? { batch_no: batchNo } : {}),
      },
      selection,
    )
    if (res.success && res.data) {
      requestIdRef.current = ''
      requestKeyRef.current = ''
      const claimedOrderId = String((state.view as any)?.order_id ?? '')
      const claimedOperationId = String(res.data.operation_id ?? '')
      if (claimedOrderId && claimedOperationId) {
        setLastClaimed({
          orderId: claimedOrderId,
          operationId: claimedOperationId,
          operationName: operationName(operation),
        })
      }
      setState((prev) =>
        applyReceipt(
          prev,
          {
            nextOperation: (res.data?.next_operation as any) ?? null,
            nextAlternatives: Array.isArray(res.data?.next_alternatives)
              ? (res.data.next_alternatives as any)
              : [],
            setCompleted: res.data?.set_completed ?? null,
            orderCompleted: res.data?.order_completed === true,
            setNo: res.data?.set_no ?? null,
            position: (res.data?.position as any) ?? null,
            setProgress: res.data?.set_progress ?? null,
            nextBatchRequired: res.data?.next_batch_required === true,
            nextBatchNo: typeof res.data?.next_batch_no === 'string' ? res.data.next_batch_no : null,
            nextBatchCandidates: Array.isArray(res.data?.next_batch_candidates)
              ? (res.data.next_batch_candidates as unknown[])
              : [],
            finishedInbound: res.data?.finished_inbound ?? null,
          },
          undefined,
          submitted,
        ),
      )
      setMessage('')
      // 大字成功卡在卡内（见 render），toast 只是第二提示 —— 工人一眼能判「报上了」
      Taro.showToast({ title: auto ? '已自动报工' : '报工成功', icon: 'success' })
      // 🔴 回执里的 `set_overview` 是**写入前**那一份（后端正样透传）⇒ 若直接上屏，刚报的那道仍「待报工」。
      //    成功后再读一次（只读、幂等）合并进度；读不到就保留原样 —— 已报上的事实不被读面失败推翻。
      const submittedSetNo = view.set_no
      void scanResolve(token).then((fresh) => {
        if (!fresh.success || !fresh.data) return
        if (fresh.data.set_no !== submittedSetNo) return
        setState((prev) => applyOverviewRefresh(prev, fresh.data as unknown as ReportView))
      })
      return
    }
    if (res.statusCode === 401) {
      requestIdRef.current = ''
      requestKeyRef.current = ''
      clearWorkerSession()
      setState({ ...initialState(null), mode: 'unauthorized' })
      return
    }
    // 失败：保留幂等键（重试同一笔不重复计件）；成功 / 失败**各有各的横幅**（不互相冒充）
    const reason = res.message || '报工失败，请重试'
    setState((prev) => ({ ...prev, submitting: false, error: reason, submitError: reason }))
  }, [state, token])

  /**
   * 扫码解析完成后**自动提交一次**（issue #10197：对齐终端 H5 #7845）。
   * 准入判据全在 `autoReportable`（绑定工序唯一确定 / 非已完成 / 非质检 / 需批次的裁剪由工人确认）；
   * 不满足时只清掉待办标记，保留【报工】按钮让工人手点。失败也不循环重试（避免弱网里反复写）。
   */
  useEffect(() => {
    if (!autoReportPendingRef.current) return
    autoReportPendingRef.current = false
    if (!autoReportable(state, state.view)) return
    void submit(true)
  }, [state, submit])

  /** 提交报返工（issue #10139）：与 H5 `/w/` 同一份写端点 + 成功后重解析同一张码刷新屏。 */
  const submitRework = useCallback(async () => {
    if (!reworkForm || reworkForm.submitting) return
    const reason = reworkForm.reason.trim()
    if (reason === '') {
      setReworkForm((prev) => prev ? {
        ...prev,
        error: '报返工要写明问题（例如：布面污渍 / 尺寸偏差 / 缝线开裂）。',
      } : prev)
      return
    }
    const code = token.trim()
    if (code === '') return
    const selection = legacySelection(state)
    setReworkForm((prev) => prev ? { ...prev, submitting: true, error: null } : prev)
    const res = await reportRework(code, reason)
    if (res.statusCode === 401) {
      clearWorkerSession()
      setReworkForm(null)
      setState({ ...initialState(null), mode: 'unauthorized' })
      return
    }
    if (!res.success) {
      setReworkForm((prev) => prev ? {
        ...prev,
        submitting: false,
        error: res.message || '报返工失败，请重试',
      } : prev)
      return
    }
    // 进度被服务端退回 ⇒ 用同一张码重解析一次，返工记录随之刷新；读失败不影响返工已成立。
    const fresh = await scanResolve(code, undefined, selection)
    if (fresh.success && fresh.data) {
      setState((prev) => ({
        ...applyScan(prev, fresh.data as unknown as ReportView),
        notice: null,
        error: null,
      }))
    }
    setReworkForm(null)
    setMessage('返工已登记')
  }, [reworkForm, state, token])

  /** 打印能力（动手前就说清本机能不能打；不把"点了才知道失败"留给工人）。 */
  const printCapability = useMemo(() => probePrintCapability(), [])

  /**
   * 打印成品入库标签（50×70）。
   *
   * 数据只取服务端 `finished_inbound`；版面 / 渲染 / 送打印三段都走共享件，
   * 这两类纸**没有**入库标签那样的服务端留痕端点（与 `/w/` 行为一致，见 labelPrint.ts）。
   */
  const printFinishedLabel = useCallback(async () => {
    const finished = state.finishedInbound
    if (!finished) return
    if (finishedInboundShipped(finished)) return
    setLabelNotice('')
    if (!printCapability.ok) {
      setLabelNotice(printCapability.hint)
      return
    }
    setPrintBusy(true)
    try {
      const transport = await createPrintTransport()
      if (!transport) {
        setLabelNotice(SDK_UNAVAILABLE_HINT)
        return
      }
      const result = await printRowsLabel({
        capability: printCapability,
        transport,
        render: () => renderRowsLabel(finishedInboundSpec(finished), createH5CanvasFactory()),
      })
      setLabelNotice(result.ok ? `已送出打印（${result.transportLabel}）` : result.hint)
    } catch {
      // 通道加载 / 连接异常：给可行动文案，不把未捕获异常留给工人
      setLabelNotice(SDK_UNAVAILABLE_HINT)
    } finally {
      setPrintBusy(false)
    }
  }, [state.finishedInbound, printCapability])

  const candidates = useMemo(() => {
    const op = state.view?.operation
    const list = [op, ...(state.view?.alternatives ?? [])].filter((c) => c && c.operation_id)
    return list as NonNullable<ReportView['operation']>[]
  }, [state.view])

  /**
   * 工序选择器（issue #9822）：
   *  · 单道绑定 ⇒ **永不**出选择器（与改前逐字相同：自动选中、不让工人改报别人的活）；
   *  · 多道绑定 ⇒ 候选只含他自己那几道（服务端下发），多道都有活时由他选；
   *  · 未绑定 ⇒ 改前行为（本套/本部位的全部待领工序）。
   */
  const boundNames = boundOperationNames(state.view)
  const showPicker = boundNames.length !== 1 && !state.view?.completed && candidates.length > 1
  const legacy = state.mode === 'select'
  const pieces = legacyPieces(state.view)
  // 本套工序（**全量**只读，issue #10022）：2026-10-28 #7965 的“只显示自己那道”已被
  // 2026-12-17 用户裁定反转 —— 工人要看得到整套还有哪几道；能不能报仍由服务端决定。
  const overview = overviewGroups(state.view, boundNames)
  const overviewCount = overviewTotalCount(overview)
  // 本部位生产信息（issue #10194；旧 H5 报工屏迁移）：当前部位取 position 对应的 set_overview 行；
  // 本套工序里同一部位由下方按 currentItemId 排掉 —— 同一事实一屏只出现一次。
  const currentItemId = String(state.view?.position?.order_item_id ?? '')
  // issue #10216：自动/手动报工成功后 operation 变为 null，但本部位规格仍在；
  // 是否渲染只由规格行是否存在决定（终端 H5 也没有 operation 门禁）。
  const currentSpecRows = currentPositionSpecRows(state.view)
  /** 打开占工移交：读同工序权限的候选工人（V279，issue #10813）。 */
  const openHandover = useCallback(async (target: { orderId: string; operationId: string; operationName: string }) => {
    setHandoverTarget(target)
    setHandoverCandidatesList([])
    setHandoverTo('')
    setHandoverError('')
    setHandoverNotice('')
    setHandoverLoading(true)
    const res = await handoverCandidates(target.operationId)
    if (res.success && res.data) {
      setHandoverCandidatesList(res.data)
    } else {
      setHandoverError(res.message || '读取可接手工人失败，请重试')
    }
    setHandoverLoading(false)
  }, [])

  const submitHandover = useCallback(async () => {
    if (!handoverTarget || !handoverTo || handoverSubmitting) return
    setHandoverSubmitting(true)
    setHandoverError('')
    const res = await transferClaim(handoverTarget.orderId, handoverTarget.operationId, handoverTo)
    if (res.success) {
      const picked = handoverCandidatesList.find((c) => c.worker_id === handoverTo)
      setHandoverNotice(`已移交给 ${picked?.worker_name || picked?.worker_no || '对方'}`)
      setHandoverTarget(null)
      setLastClaimed(null)
    } else {
      setHandoverError(res.message || '移交失败，请重试')
    }
    setHandoverSubmitting(false)
  }, [handoverTarget, handoverTo, handoverSubmitting, handoverCandidatesList])

  // 候选批次（issue #10798）：点输入框先出前 8 条够裁批次，输入关键词再模糊匹配
  const batchQuery = batchSearch.trim()
  // 返工（issue #10139）：入口按 `rework` 页面键显隐；报返工任一工序工人可点（已定位到件 +
  // 没有未完结返工单时）；件级记录区块只在服务端给了 `rework_records` 时渲染。
  const showReworkEntry = menuVisible(pages, pagesUnread, REWORK_PAGE_KEY)
  // 旧后端没有 `rework_records` 键 ⇒ 不渲染入口（避免点了页面毫无变化）。
  const reworkHere = reworkLocated(state.view) && hasReworkRecords(state.view)
  const openRework = openReworkRecord(state.view)
  const reworkRows = reworkRecordRows(reworkRecords(state.view))
  const showReworkBlock = hasReworkRecords(state.view) && reworkHere
  const orderNo = String(state.view?.order_no ?? '').trim()
  const customerName = String(state.view?.customer_name ?? '').trim()
  const processingOrderNo = String(state.view?.processing_order_no ?? '').trim()
  const reworkFormOpen = reworkForm !== null

  useEffect(() => {
    // 报返工入口在页头、表单位于整页末尾 ⇒ 点开后把表单滚进视口，别让工人以为没反应。
    if (!reworkFormOpen || typeof Taro.pageScrollTo !== 'function') return
    try {
      void Taro.pageScrollTo({ selector: '#worker-report-rework-form', duration: 200 })
    } catch {
      /* 滚动失败不影响表单已展开 */
    }
  }, [reworkFormOpen])

  return (
    <View className={`worker-report ${fontScaleClass(fontScale)}`}>
      {/* 🔴 未登录**不渲染页头**（2026-10-31 用户裁定，issue #8194）：终端 `/w/` 的登录屏只有
          一张卡片（`loginView()` = `.wh5-card`），页头是**登录后**的页面身份 —— 若这里照样印
          「扫码报工」，小程序扫码进入时就变成「扫码报工」+「工人报工」两层标题，与 APK / `/w/` 不一致。
          登录成功（`state.worker` 就绪）后页头出现。 */}
      {state.mode === 'unauthorized' ? null : (
        <View className='worker-report__header' data-testid='worker-report-header'>
          <View className='worker-report__topbar'>
            <WorkerBackLink />
            {/* 字体大小（issue #10256）：字号小的那一页就地可调，不必先退回首页找设置 */}
            <FontScaleButton testId='worker-report-font-scale' />
          </View>
          <Text className='worker-report__title'>扫码报工</Text>
          {state.worker ? (
            <Text className='worker-report__worker' data-testid='worker-report-worker'>
              当前工人：{state.worker.worker_name || MISSING}
            </Text>
          ) : null}
        </View>
      )}

      {/* 交付提示（#10465 / #10710）：紧贴页头、在工序之前；不可关闭、不阻断报工 */}
      {state.mode !== 'unauthorized' && state.view ? (
        <DeliveryHint
          source={state.view}
          testId='worker-report-delivery'
          lineTestId='worker-report-delivery-line'
        />
      ) : null}

      {/* 报工页入口栏（issue #10139，对齐手持标签机 /w/）：返工记录按 `rework` 键显隐；
          报返工任一工序工人可点（已定位到件；本件有未完结返工单时只显示状态、不给再报）。 */}
      {state.mode !== 'unauthorized' && state.worker && (showReworkEntry || reworkHere) ? (
        <View className='worker-report__entries' data-testid='worker-report-entries'>
          {showReworkEntry ? (
            <Button
              className='worker-report__entry'
              data-testid='worker-report-rework-entry'
              onClick={() => {
                void Taro.navigateTo({ url: REWORK_PAGE_ROUTE })
              }}
            >
              返工记录
            </Button>
          ) : null}
          {reworkHere ? (
            openRework ? (
              <Text className='worker-report__entry is-blocked' data-testid='worker-report-rework-blocked'>
                返工处理中
              </Text>
            ) : canReportRework(state.view) ? (
              <Button
                className='worker-report__entry'
                data-testid='worker-report-rework-action'
                onClick={() => setReworkForm({ reason: '', submitting: false, error: null })}
              >
                报返工
              </Button>
            ) : null
          ) : null}
        </View>
      ) : null}

      {/* 🔴 入口本身不可用（issue #8196：未知 / 已撤销的短码）⇒ **明确**说清「码没了、下一步怎么办」。
          未登录时它与登录表单同屏（回到工人登录，不白屏）；登录后它与手输码同在（还能手输别的单号）。
          错误态**不重试**（`entryResolvedRef` 保证入口只解析一次）。 */}
      {entryError ? (
        <View className='worker-report__notice' data-testid='worker-report-entry-error'>
          <Text className='worker-report__error'>{entryError}</Text>
        </View>
      ) : null}

      {state.mode === 'unauthorized' ? (
        <View className='worker-report__login' data-testid='worker-report-login-required'>
          <WorkerLoginForm onSubmit={signIn} />
        </View>
      ) : null}

      {state.mode !== 'unauthorized' && !state.view && !terminalCamera ? (
        <View className='worker-report__scan' data-testid='worker-report-scan'>
          <Text className='worker-report__hint'>{MANUAL_HINT}</Text>
          <Input
            className='worker-report__input'
            data-testid='worker-report-manual'
            value={manual}
            placeholder={MANUAL_HINT}
            onInput={(event) => setManual((event as any)?.detail?.value ?? '')}
          />
          <Button
            className='worker-report__ghost'
            data-testid='worker-report-manual-submit'
            disabled={busy || manual.trim() === '' ? true : undefined}
            onClick={() => {
              void resolve(manual, { auto: true })
            }}
          >
            确定
          </Button>
        </View>
      ) : null}

      {state.view?.order_modified_notice ? (
        <View className='worker-report__notice' data-testid='worker-report-order-modified'>
          <Text className='worker-report__notice'>{state.view.order_modified_notice}</Text>
        </View>
      ) : null}

      {state.view && (orderNo !== '' || customerName !== '' || processingOrderNo !== '') ? (
        <View className='worker-report__order' data-testid='worker-report-order'>
          {orderNo !== '' ? (
            <Text className='worker-report__order-line' data-testid='worker-report-order-no'>
              订单号：{orderNo}
            </Text>
          ) : null}
          {customerName !== '' ? (
            <Text className='worker-report__order-line' data-testid='worker-report-customer'>
              客户：{customerName}
            </Text>
          ) : null}
          {processingOrderNo !== '' ? (
            <Text className='worker-report__order-line' data-testid='worker-report-processing-order-no'>
              加工单号：{processingOrderNo}
            </Text>
          ) : null}
        </View>
      ) : null}

      {legacy ? (
        <View className='worker-report__legacy' data-testid='worker-report-legacy'>
          <Text className='worker-report__notice' data-testid='worker-report-legacy-notice'>
            {state.notice || '这是一张旧码：请选择要报工的一件'}
          </Text>
          {/* V273 / issue #10643：选择单位 = 一件（商品行 + 件类型）；套号/帘种只随行展示 */}
          <View className='worker-report__sets' data-testid='worker-report-pieces'>
            {pieces.map((piece, index) => (
              <Button
                key={piece.order_item_id}
                className='worker-report__set'
                data-testid={`worker-report-piece-${index}`}
                onClick={() => {
                  const next = pickPiece(state, piece.order_item_id)
                  setState(next)
                  const selection = legacySelection(next)
                  if (selection) void resolve(token, { selection })
                }}
              >
                {piece.position_name || piece.position_kind || MISSING}
                {piece.set_no == null || piece.set_no === '' ? '' : ` · 第 ${piece.set_no} 套`}
              </Button>
            ))}
          </View>
        </View>
      ) : null}

      {state.mode === 'main' && state.view ? (
        <View className='worker-report__card worker-report__block' data-testid='worker-report-card'>
          <Text className='worker-report__set-title' data-testid='worker-report-title'>
            {titleText(state.view)}
          </Text>
          <Text className='worker-report__line' data-testid='worker-report-kind'>
            帘种：{kindText(state.view)}
          </Text>
          <Text className='worker-report__line' data-testid='worker-report-progress'>
            {progressText(state.view)}
          </Text>

          {boundNames.length > 1 ? (
            <Text className='worker-report__line' data-testid='worker-report-worker-operation'>
              你的工序：{boundNames.join(' / ')}
            </Text>
          ) : null}

          {state.view.operation ? (
            <>
              <Text className='worker-report__op' data-testid='worker-report-operation'>
                {operationName(state.view.operation)}
              </Text>
              <Text className='worker-report__line' data-testid='worker-report-qty'>
                应做 {qtyText(state.view.operation.qty)} {state.view.operation.unit || ''}
              </Text>
            </>
          ) : (
            // 多道都有活（select）⇒ 下面就是选择器，不再另印「没有可报工序」（那是假陈述）
            showPicker ? null : (
              <Text className='worker-report__notice' data-testid='worker-report-no-operation'>
                {state.view.completed
                  ? '本套工序都已报工'
                  : boundNames.length > 0
                    ? `你的工序是「${boundNames.join(' / ')}」：本件的这道${
                      state.view.worker_operation_state === 'done' ? '已经做完' : '没有这道工序'
                    }，不用报工。`
                    : '这道工序还没确定，先找车间主管确认由谁做（现在不会记账）'}
              </Text>
            )
          )}

          {state.view.batch_required ? (
            <View className='worker-report__batch' data-testid='worker-report-batch'>
              <Text className='worker-report__hint'>
                分配批次：{(state.view.batch_no ?? '').trim() || '未分配（请照卷上批次填写）'}
              </Text>
              <Text className='worker-report__hint'>
                实际裁剪批次（默认按分配批次；实际用另一卷时改成实际批次再确认报工）
              </Text>
              <Input
                className='worker-report__input'
                data-testid='worker-report-batch-input'
                placeholder='输入批次号搜索'
                value={state.batchNo ?? state.view.batch_no ?? ''}
                onFocus={() => {
                  if (batchBlurTimerRef.current) {
                    clearTimeout(batchBlurTimerRef.current)
                    batchBlurTimerRef.current = null
                  }
                  setBatchSearch('')
                  setBatchListOpen(true)
                }}
                onBlur={() => {
                  if (batchBlurTimerRef.current) clearTimeout(batchBlurTimerRef.current)
                  batchBlurTimerRef.current = setTimeout(() => setBatchListOpen(false), 150)
                }}
                onInput={(event) => {
                  const value = (event as any)?.detail?.value ?? ''
                  setBatchSearch(String(value))
                  setBatchListOpen(true)
                  setState((prev) => ({ ...prev, batchNo: String(value) }))
                }}
              />
              {batchListOpen ? (
                batchSearchFailed ? (
                  <Text className='worker-report__hint' data-testid='worker-report-batch-search-failed'>
                    搜索失败，可直接照卷上批次号填写
                  </Text>
                ) : batchResults === null ? (
                  <Text className='worker-report__hint' data-testid='worker-report-batch-searching'>
                    搜索中…
                  </Text>
                ) : batchResults.length > 0 ? (
                  <View
                    className='worker-report__picker'
                    data-testid='worker-report-batch-candidates'
                  >
                    <Text className='worker-report__hint'>候选批次（点选填入实际批次）：</Text>
                    {batchResults.map((candidate, index) => {
                      const batchNo = String(candidate?.batch_no ?? '').trim()
                      if (batchNo === '') return null
                      const selected = (state.batchNo ?? state.view?.batch_no ?? '').trim() === batchNo
                      const remaining = typeof candidate.remaining_meters === 'number'
                        && Number.isFinite(candidate.remaining_meters)
                        ? ` · 余 ${candidate.remaining_meters.toFixed(2)} 米`
                        : ''
                      const short = candidate.enough === false ? ' · 余量不足' : ''
                      return (
                        <Button
                          key={`${batchNo}-${index}`}
                          className={selected ? 'worker-report__choice is-on' : 'worker-report__choice'}
                          data-testid={`worker-report-batch-candidate-${index}`}
                          onClick={() => {
                            if (batchBlurTimerRef.current) {
                              clearTimeout(batchBlurTimerRef.current)
                              batchBlurTimerRef.current = null
                            }
                            setState((prev) => ({ ...prev, batchNo }))
                            setBatchListOpen(false)
                            setBatchSearch('')
                          }}
                        >
                          {batchNo}{remaining}{short}
                        </Button>
                      )
                    })}
                  </View>
                ) : (
                  <Text className='worker-report__hint' data-testid='worker-report-batch-no-match'>
                    {batchQuery === ''
                      ? '没有余量够裁剪的候选批次（照卷上批次号填写即可）'
                      : '没有匹配的候选批次（照卷上批次号填写即可）'}
                  </Text>
                )
              ) : null}
              {(state.view.batch_no ?? '').trim() !== '' &&
              (state.batchNo ?? state.view.batch_no ?? '').trim() !== '' &&
              (state.batchNo ?? state.view.batch_no ?? '').trim() !== (state.view.batch_no ?? '').trim() ? (
                <Text className='worker-report__hint' data-testid='worker-report-batch-mismatch'>
                  与分配批次不一致：将按实际裁剪批次{' '}
                  {(state.batchNo ?? state.view.batch_no ?? '').trim()} 记账并记录审计
                </Text>
              ) : null}
              {batchBlocked(state, state.view) ? (
                <Text className='worker-report__hint' data-testid='worker-report-batch-gate'>
                  {BATCH_GATE_HINT}
                </Text>
              ) : null}
            </View>
          ) : null}

          {currentSpecRows.length > 0 ? (
            <View className='worker-report__spec' data-testid='worker-report-current-spec'>
              <Text className='worker-report__spec-title'>本部位生产信息</Text>
              {currentSpecRows.map((row) => (
                <View className='worker-report__spec-row' key={row.key}>
                  <Text className='worker-report__spec-label'>{row.label}</Text>
                  <Text className='worker-report__spec-value'>{row.text}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {state.receipt ? (
            <Text className='worker-report__receipt' data-testid='worker-report-receipt'>
              {state.receipt}
            </Text>
          ) : null}

          {showPicker ? (
            <View className='worker-report__picker' data-testid='worker-report-picker'>
              <Text className='worker-report__hint'>选工序（点哪道就报哪道）</Text>
              {candidates.map((candidate, index) => (
                <Button
                  key={candidate!.operation_id}
                  className={
                    candidate!.operation_id === state.view?.operation?.operation_id
                      ? 'worker-report__choice is-on'
                      : 'worker-report__choice'
                  }
                  data-testid={`worker-report-choice-${index}`}
                  onClick={() => {
                    if (candidate!.operation_id === state.view?.operation?.operation_id) return
                    void resolve(token, { operationId: candidate!.operation_id })
                  }}
                >
                  {operationName(candidate!)}
                </Button>
              ))}
            </View>
          ) : null}

          {/* 🔴 报工成功的**强提示**（issue #10022，用户逐字「让工人一眼能知道是否报工成功了」）：
              放在报工按钮上方（工人刚点完的位置），绿色大块 + 本笔内容 + 记在谁名下。
              下一步不再自造（issue #10203；终端 H5 的回执行仍只来自服务端，且顺序已移除）。 */}
          {state.lastSuccess ? (
            <View className='worker-report__success' data-testid='worker-report-success'>
              <Text className='worker-report__success-title'>
                {state.lastSuccess.auto ? '✓ 自动报工成功' : '✓ 报工成功'}
              </Text>
              <Text className='worker-report__success-main' data-testid='worker-report-success-main'>
                {state.lastSuccess.workTypeLabel && state.lastSuccess.workTypeLabel !== '正常'
                  ? `${state.lastSuccess.workTypeLabel} · `
                  : ''}
                {state.lastSuccess.operationName} · {state.lastSuccess.qtyText}
                {state.lastSuccess.unit ? ` ${state.lastSuccess.unit}` : ''}
              </Text>
              <Text className='worker-report__success-meta' data-testid='worker-report-success-meta'>
                {state.lastSuccess.workerName || '当前工人'} · {state.lastSuccess.reportedAt} 已记上
              </Text>
              {lastClaimed ? (
                <Button
                  className='worker-report__handover-button'
                  data-testid='worker-report-handover-entry'
                  onClick={() => void openHandover(lastClaimed)}
                >
                  移交给他人
                </Button>
              ) : null}
            </View>
          ) : null}

          {handoverTarget ? (
            <View className='worker-report__handover' data-testid='worker-report-handover'>
              <Text className='worker-report__handover-title'>
                移交「{handoverTarget.operationName}」给同工序权限的工人
              </Text>
              {handoverLoading ? (
                <Text className='worker-report__handover-hint'>正在读取可接手工人…</Text>
              ) : handoverCandidatesList.length === 0 ? (
                <Text className='worker-report__handover-hint'>没有可接手的工人（需先绑定同一工序权限）</Text>
              ) : (
                <View className='worker-report__handover-list'>
                  {handoverCandidatesList.map((candidate) => (
                    <Button
                      key={candidate.worker_id}
                      className={`worker-report__handover-candidate${handoverTo === candidate.worker_id ? ' is-picked' : ''}`}
                      data-testid={`worker-report-handover-candidate-${candidate.worker_id}`}
                      onClick={() => setHandoverTo(candidate.worker_id)}
                    >
                      {candidate.worker_name || candidate.worker_no || '未命名工人'}
                      {candidate.worker_no ? `（${candidate.worker_no}）` : ''}
                    </Button>
                  ))}
                </View>
              )}
              {handoverError ? (
                <Text className='worker-report__handover-error' data-testid='worker-report-handover-error'>
                  {handoverError}
                </Text>
              ) : null}
              <View className='worker-report__handover-actions'>
                <Button
                  className='worker-report__handover-confirm'
                  data-testid='worker-report-handover-confirm'
                  disabled={!handoverTo || handoverSubmitting ? true : undefined}
                  onClick={() => void submitHandover()}
                >
                  {handoverSubmitting ? '移交中…' : '确认移交'}
                </Button>
                <Button
                  className='worker-report__handover-cancel'
                  data-testid='worker-report-handover-cancel'
                  disabled={handoverSubmitting ? true : undefined}
                  onClick={() => setHandoverTarget(null)}
                >
                  取消
                </Button>
              </View>
            </View>
          ) : null}
          {handoverNotice ? (
            <Text className='worker-report__handover-notice' data-testid='worker-report-handover-notice'>
              {handoverNotice}
            </Text>
          ) : null}

          {/* 报工失败 = 独立的红块（「这一笔没有记上」）—— 与扫码失败的临时提示分开，不互相冒充 */}
          {state.submitError ? (
            <View className='worker-report__failure' data-testid='worker-report-failure'>
              <Text className='worker-report__failure-title'>报工失败 · 这一笔没有记上</Text>
              <Text className='worker-report__error' data-testid='worker-report-error'>
                {state.submitError}
              </Text>
              <Text className='worker-report__failure-hint'>
                请检查网络后点下面「报工」重试（同一笔不会重复计件）
              </Text>
            </View>
          ) : state.error ? (
            <Text className='worker-report__error' data-testid='worker-report-error'>
              {state.error}
            </Text>
          ) : null}

          {canReport(state) ? (
            <Button
              className='worker-report__primary'
              data-testid='worker-report-submit'
              disabled={state.submitting || batchBlocked(state, state.view) ? true : undefined}
              onClick={() => {
                void submit()
              }}
            >
              {state.submitting ? REPORTING_TEXT : REPORT_BUTTON_TEXT}
            </Button>
          ) : null}

          {/* 本套工序（issue #10022）：**全量**只读展示（本套 → 部位 → 每道工序的应做 / 已报 / 状态），
              「我的报工」= 工人档案绑定的那几道（服务端 `worker_operations`；issue #10258 文案改判）。
              放在动作区**之后**：先把这一笔报完，再看整套还有哪几道 —— 不抢主按钮的位置。
              旧码降级 / 服务端没给 `set_overview` ⇒ 整块不渲染（不摆空壳）。 */}
          {overviewCount > 0 ? (
            <View className='worker-report__overview' data-testid='worker-report-overview'>
              <Text className='worker-report__overview-title'>
                本套工序 · 共 {overviewCount} 道
              </Text>
              {overview.map((group, groupIndex) => (
                <View
                  className='worker-report__overview-group'
                  key={group.key}
                  data-testid={`worker-report-overview-position-${groupIndex}`}
                >
                  <Text className='worker-report__overview-position'>{group.name}</Text>
                  {group.specs.length > 0 && !(currentItemId !== '' && group.key === currentItemId) ? (
                    <View
                      className='worker-report__spec'
                      data-testid={`worker-report-overview-spec-${groupIndex}`}
                    >
                      <Text className='worker-report__spec-title'>本部位生产信息</Text>
                      {group.specs.map((spec) => (
                        <View className='worker-report__spec-row' key={spec.key}>
                          <Text className='worker-report__spec-label'>{spec.label}</Text>
                          <Text className='worker-report__spec-value'>{spec.text}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {group.operations.map((row, rowIndex) => (
                    <View
                      className={
                        row.done
                          ? 'worker-report__overview-row is-done'
                          : 'worker-report__overview-row'
                      }
                      key={row.key}
                      data-testid={`worker-report-overview-op-${groupIndex}-${rowIndex}`}
                    >
                      <View className='worker-report__overview-name'>
                        <Text className='worker-report__overview-op'>{row.name}</Text>
                        {row.mine ? (
                          <Text
                            className='worker-report__overview-mine'
                            data-testid={`worker-report-overview-mine-${groupIndex}-${rowIndex}`}
                          >
                            我的报工
                          </Text>
                        ) : null}
                      </View>
                      <Text className='worker-report__overview-qty'>
                        应做 {row.qtyText}
                        {row.unit ? ` ${row.unit}` : ''}
                      </Text>
                      <Text className='worker-report__overview-status'>{row.statusText}</Text>
                      <Text className='worker-report__overview-done'>
                        已报 {row.doneQtyText}
                        {row.unit ? ` ${row.unit}` : ''}
                      </Text>
                      {/* 报工人 / 报工时间（issue #10247）：整行（grid-column: 1 / -1）完整显示，
                          不折叠、不截断 —— 报工人名字多也换行显示全；两者都缺 ⇒ 整行不渲染。 */}
                      {row.workersText || row.reportedAtText ? (
                        <View
                          className='worker-report__overview-meta'
                          data-testid={`worker-report-overview-meta-${groupIndex}-${rowIndex}`}
                        >
                          {row.workersText ? (
                            <Text
                              className='worker-report__overview-workers'
                              data-testid={`worker-report-overview-workers-${groupIndex}-${rowIndex}`}
                            >
                              {row.workersText}
                            </Text>
                          ) : null}
                          {row.reportedAtText ? (
                            <Text
                              className='worker-report__overview-time'
                              data-testid={`worker-report-overview-time-${groupIndex}-${rowIndex}`}
                            >
                              {`报工时间：${row.reportedAtText}`}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 返工记录（布料）（issue #10139，对齐 H5 `/w/`）：任一工序工人的件级记录 + 报返工表单。 */}
      {showReworkBlock ? (
        <View className='worker-report__rework' data-testid='worker-report-rework'>
          <View className='worker-report__rework-head'>
            <Text className='worker-report__rework-title'>返工记录（布料）</Text>
            {openRework ? (
              <Text className='worker-report__rework-state' data-testid='worker-report-rework-state'>
                {REWORK_STATUS_LABELS[String(openRework.status ?? '')] ?? ''}
              </Text>
            ) : null}
          </View>
          {reworkRows.length > 0 ? (
            <View className='worker-report__rework-list' data-testid='worker-report-rework-records'>
              {reworkRows.map((row) => (
                <View key={row.key} className='worker-report__rework-record'>
                  <View className='worker-report__rework-record-top'>
                    <Text className='worker-report__rework-op'>{row.title}</Text>
                    {row.time ? (
                      <Text className='worker-report__rework-time'>{row.time}</Text>
                    ) : null}
                  </View>
                  {row.reason ? (
                    <Text className='worker-report__rework-reason'>{row.reason}</Text>
                  ) : null}
                  {row.meta ? (
                    <Text className='worker-report__rework-meta'>{row.meta}</Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : (
            <Text className='worker-report__hint' data-testid='worker-report-rework-empty'>
              本件没有返工记录 · 布料/来料有问题点页头「报返工」
            </Text>
          )}
          {openRework ? (
            <Text className='worker-report__hint' data-testid='worker-report-rework-open'>
              {String(openRework.rework_no ?? '').trim()
                ? `返工单 ${String(openRework.rework_no).trim()}：`
                : ''}
              处理完后才能再报（车间在「返工单」里完成或取消）。
            </Text>
          ) : null}
          {reworkForm ? (
            <View id='worker-report-rework-form' className='worker-report__rework-form' data-testid='worker-report-rework-form'>
              <Text className='worker-report__hint'>
                写明问题（例如：布面污渍 / 尺寸偏差 / 缝线开裂）
              </Text>
              <Input
                className='worker-report__input'
                data-testid='worker-report-rework-reason'
                value={reworkForm.reason}
                placeholder='写清哪件、什么问题'
                onInput={(event) => {
                  const value = (event as any)?.detail?.value ?? ''
                  setReworkForm((prev) => prev ? { ...prev, reason: String(value) } : prev)
                }}
              />
              {reworkForm.error ? (
                <Text className='worker-report__error' data-testid='worker-report-rework-error'>
                  {reworkForm.error}
                </Text>
              ) : null}
              <View className='worker-report__rework-actions'>
                <Button
                  className='worker-report__primary'
                  data-testid='worker-report-rework-submit'
                  disabled={reworkForm.submitting ? true : undefined}
                  onClick={() => {
                    void submitRework()
                  }}
                >
                  {reworkForm.submitting ? '提交中…' : '提交返工'}
                </Button>
                <Button
                  className='worker-report__ghost'
                  data-testid='worker-report-rework-cancel'
                  disabled={reworkForm.submitting ? true : undefined}
                  onClick={() => setReworkForm(null)}
                >
                  取消
                </Button>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {state.finishedInbound ? (
        finishedInboundShipped(state.finishedInbound) ? (
          <View className='worker-report__finished' data-testid='worker-report-finished-inbound'>
            <Text className='worker-report__set-title' data-testid='worker-report-finished-shipped'>
              已出库
            </Text>
            <Text className='worker-report__line' data-testid='worker-report-finished-shipped-note'>
              这件成品已随订单发货出库，不可再次入库。
            </Text>
          </View>
        ) : (
        <View className='worker-report__finished' data-testid='worker-report-finished-inbound'>
          <Text className='worker-report__set-title' data-testid='worker-report-finished-bin'>
            成品入库 · 仓位 {finishedInboundBinText(state.finishedInbound)}
          </Text>
          <Text className='worker-report__line' data-testid='worker-report-finished-quality'>
            质检：{finishedInboundQualityText(state.finishedInbound)}
          </Text>
          {state.finishedInbound.inbound_no ? (
            <Text className='worker-report__line' data-testid='worker-report-finished-no'>
              入库单 {state.finishedInbound.inbound_no}
            </Text>
          ) : null}
          <View className='worker-report__label-rows' data-testid='worker-report-finished-rows'>
            {finishedInboundRows(state.finishedInbound).map((row) => (
              <View key={row.key} className='worker-report__label-row'>
                <Text className='worker-report__label-key'>{row.label}</Text>
                <Text className='worker-report__label-value'>
                  {String(row.value ?? '').trim() === '' ? ROWS_LABEL_MISSING : row.value}
                </Text>
              </View>
            ))}
          </View>
          <Text className='worker-report__hint' data-testid='worker-report-finished-label-hint'>
            {printCapability.ok ? printCapability.readyHint : printCapability.hint}
          </Text>
          <Button
            className='worker-report__primary'
            data-testid='worker-report-finished-print'
            disabled={!printCapability.ok || printBusy ? true : undefined}
            onClick={() => {
              void printFinishedLabel()
            }}
          >
            {printBusy ? '打印中…' : '打印入库标签（50×70）'}
          </Button>
          {labelNotice ? (
            <Text className='worker-report__notice' data-testid='worker-report-finished-label-notice'>
              {labelNotice}
            </Text>
          ) : null}
        </View>
        )
      ) : null}

      {phaseError && state.mode === 'scan' ? (
        <View className='worker-report__notice' data-testid='worker-report-phase-error'>
          <Text className='worker-report__error'>{phaseError}</Text>
        </View>
      ) : null}
      {message ? <Text className='worker-report__line'>{message}</Text> : null}
      {/* 全局悬浮「扫一扫」（issue #10063）：报工页只保留手输码 + 这个统一入口，不再摆第二个扫码按钮 */}
      <WorkerScanBar />
      {/* 微信隐私授权弹窗：本页会（直接或经工具模块）触发隐私接口，弹窗挂在本页才显示得出来 */}
      <PrivacyPopup />
    </View>
  )
}
