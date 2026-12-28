'use client'

/**
 * 企业基础设置 `/settings` = **配置目录（首页）+ 域子页**（issue #6580 → #10749 改版；
 * 设计真值源 `docs/design/enterprise-settings-redesign.md` §10）。
 *
 * ## 形态
 *
 * ```
 * 首页 /settings（不传 ?domain=）
 *   配置主线（只算必配） +「想改什么？」搜索
 *   先把生意跑通：报价规则 / 生产规则 / 省料规则（卡片，组内域入口）
 *   门店与经营：企业资料 / 收款与经营 / AI 客服 / 通知（选配卡片）
 *  相关入口：AI 记忆 / 口径学习读数 / 微信客服接入 / 打印站（仅链接）
 *
 * 域子页 /settings?domain=<key>
 *   返回首页 + 页头（这是什么 / 改它会怎样 / 状态徽标）+ 原域面板（只挂当前域）
 * ```
 *
 * 🔴 **本页不重造主线**：第一屏读数与三态判据全部来自 `@/lib/config-readiness` 的 `judge*`
 * （**唯一真值源**，有类级守卫 `tests/unit_ci_workflows/test_config_readiness_single_source.py`）——
 * 页面里**不写第二份判断**。域/组的状态徽标也取自**同一次读数**（与主线同源）。
 *
 * ## URL 兼容（旧深链不 404，仓内口径）
 *
 * | 旧 | 新 |
 * |---|---|
 * | `?tab=basic` | `?domain=enterprise`（企业资料） |
 * | `?tab=ai` | `?domain=ai` |
 * | `?tab=workerPages` | **域已移除**（issue #6828）⇒ `LEGACY_TAB_REDIRECTS` 送到「员工管理」 |
 * | `?tab=notification` | `?domain=notifications` |
 * | `?tab=params` | `?domain=calc`（原「参数总览」面已并入「算料口径」域） |
 *
 * 域子页一律用 `?domain=<key>`（可分享 / 可回退）；没有 / 不可见的域 ⇒ 首页目录。
 *
 * ## 已知 v1 债务（**v2 拆解**，具名登记不粉饰）
 *
 * 0. **区归属的一处取舍**：设计 §2 把「工艺与路线」写进「报价与计费」那一格的合并格里，
 *    而「二 · 生产执行」区问的正是「这一单在车间怎么走」。本实现取**生产执行**
 *    （理由见 `frontend/admin-web/src/lib/config-center-domains.ts` 头部注释）——
 *    放一区会让二区**成为空区**，与「四区」形态相抵。
 * 1. `ProcessingBoard` / `ProcessConfigBoard` **各自带内部 tab**（`加工项 | 加工费组合`、
 *    工艺 / 算料 / 裁高）—— 这是设计 §2「判死线」第 3 条（域内再套一层 tab）的**已知 v1 债务**：
 *    v2 = 由本页左栏**独占表达编排**、两个 board 拆成不带内部导航的域面板。
 * 2. `ProcessConfigBoard` 页内自带一块**配置就绪度**（`process-readiness`）—— 同屏于是有**两个**
 *    就绪面（设计 §2 判死线第 2 条）。v2 随上一条一起拆；v1 **不在本页另造**第三个。
 * 3. 🔴 2026-11-04（issue #6579）**已销账**：主线现在覆盖七步（工序与单价 / 工艺路线 / 默认路线 /
 *    加工项 / 加工费组合 / 余料尺寸 / 算料配置），「加工项」「工艺与路线」「余料尺寸」三个域
 *    与主线步骤一一对应 ⇒ 它们的域徽标**与主线同源**（`config-center-domains.ts` 的 `mainlineSteps`）。
 *    仍未覆盖：企业信息 / AI 客服 / 通知设置（这三个域不显示徽标，宁缺勿滥）。
 *
 * ## 取数为什么在**页面**（不是风格偏好）
 *
 * 仓内口径 = 「页面源码里由 `useEffect` 驱动的可执行面 = 该页第一屏读端点」
 * （`tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `page_first_screen_text`，
 * 再由 `rbac/derive.py` 四跳现取端点码 ⇒ `rbac/manifest.json` 的 `pages[].units`）。
 * 第一屏的读面**全部**在本文的 effect 里发起（不藏进子组件）：
 *
 * - 🔴 **配置主线 = 一个聚合端点**（`GET /api/admin/config-readiness`，issue #6579）——
 *   改前要发五个读面、任一失败只能落 `unknown`，且主线第 ① 步缺「孤儿工序」那一维；
 * - 算料域面板要**整份配置**（聚合端点只给 `source`）⇒ 那一个读面仍在本文（同一个码）。
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, Bot, Building2, Layers, Newspaper, QrCode } from 'lucide-react'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import Link from 'next/link'
import { Button, Input, PageHeader } from '@/components/ui'
import { settingsApi, uploadApi, briefingApi, productionApi } from '@/lib/api'
import { CalcCaliberPanel } from '@/components/settings/CalcCaliberPanel'
import DocHeadersPanel from '@/components/settings/DocHeadersPanel'
import { RemnantItemSizesPanel } from '@/components/settings/RemnantItemSizesPanel'
import OptionCatalogPanel from '@/components/settings/OptionCatalogPanel'
// 物流取号域面板（issue #8698 P0）：承运商注册表 + 租户级配置
import LogisticsDomainPanel from '@/components/settings/LogisticsDomainPanel'
import { ConfigReadinessBar } from '@/components/settings/ConfigReadinessBar'
import ListLoadError from '@/components/common/ListLoadError'
import ProcessingItemsPanel from '@/components/production-config/ProcessingItemsPanel'
import FeeCombinationsPanel from '@/components/production-config/FeeCombinationsPanel'
import { OperationPricePanel } from '@/components/production-config/OperationPricePanel'
import { RoutingsPanel } from '@/components/production-config/RoutingsPanel'
import { CuttingHeightPanel } from '@/components/production-config/CuttingHeightPanel'
import { readImageDimensions } from '@/lib/image-dimensions'
import { trimWhiteMarginFile } from '@/lib/qr-image'
import { primaryPaymentQrcode } from '@/lib/payment-qrcode'
import { usePermission } from '@/lib/permission'
import { useAuthStore } from '@/store/auth'
import { REMNANT_PARAM_COPY } from '@/lib/tenant-params'
import {
  CONFIG_GROUPS,
  domainsOfGroup,
  optionalDomains,
  searchDomains,
  findDomain,
  findGroup,
  type ConfigDomain,
  type ConfigDomainKey,
  domainOfMainlineStep,
  domainHref,
  resolveDomainKey,
  WAYBILL_DOMAIN_ENABLED,
} from '@/lib/config-center-domains'
// 🔴 主线判据的**唯一真值源**（类级守卫：tests/unit_ci_workflows/test_config_readiness_single_source.py）
import {
  statesFromFacts,
  type ReadinessState,
  worstState,
  MAINLINE_STEPS,
} from '@/lib/config-readiness'
// 主线读数 = **一个**聚合读端点（issue #6579）；接口面单开模块（`lib/api.ts` 有行数棘轮）
import { configReadinessApi } from '@/lib/api-config-readiness'
import type {
  SystemSettings,
  PaymentQrcodeMap,
  AiConfig,
  BriefingConfig,
  CraftCalcConfig,
  CraftCalcConfigResponse,
} from '@/types'

/** `request.get` 的返回壳（`{ data: { data: 载荷 } }`）；取不到一律 `null`（**不区分失败与空**） */
type Settled = PromiseSettledResult<{ data?: { data?: unknown } }>

function unwrap(res: Settled): unknown {
  return res.status === 'fulfilled' ? (res.value?.data?.data ?? null) : null
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
}

/**
 * 旧 `?tab=` → 新 `?domain=` 的**逐条**映射（仓内口径：旧深链保留、不 404）。
 *
 * 找不到（含 `?tab=params` 之外的未知值）⇒ `null`（由调用方退回第一个可见域，**不猜**）。
 */
const LEGACY_TAB_TO_DOMAIN: Record<string, ConfigDomainKey> = {
  basic: 'enterprise',
  ai: 'ai',
  notification: 'notifications',
  // 原「参数总览」面已并入本页的「算料口径」域（旧链 → 域，语义等价）
  params: 'calc',
}

/**
 * 已**整域移除**的旧 tab ⇒ 有确定落点（不落空白、也不复活该域，issue #6828）。
 *
 * 「工人端页面」这一层随企业级页面开关一起退场（表 / 端点 / 面板全删），配置入口收敛到
 * 「员工管理 → 工人档案」（那里逐人配菜单）⇒ 把人送到那一页，而不是让他落在「企业信息」上再自己找。
 */
const LEGACY_TAB_REDIRECTS: Record<string, string> = { workerPages: '/employees' }

/**
 * 已整域移除的 `?domain=<key>` ⇒ 同一个落点（issue #6828）。
 *
 * 为什么不能只处理 `?tab=`：`?domain=` 是**本页自己产出**的地址形态（切域时写进 URL，见 `selectDomain`），
 * 被移除的 `worker-pages` 域同样留下过可分享 / 可收藏的链接；不处理 ⇒ `findDomain` 找不到 ⇒ 静默落到
 * **第一个可见域**（算料口径）—— 用户以为打开了「工人端页面」，实际看到的是别的东西。
 */
const REMOVED_DOMAIN_REDIRECTS: Record<string, string> = { 'worker-pages': '/employees' }

/**
 * 算料读面失败的**归因话术**（issue #6580；真实浏览器验收实测的缺陷）。
 *
 * 判据只有一条：**话术说的原因必须是真原因** ——
 * · `403` ⇒ 是权限（终态，给去处：找管理员开权限）；
 * · 其余（服务未起 / 超时 / 5xx）⇒ 是**服务不可用**，必须明说「不是你的权限问题」，
 *   否则商家会去要一个自己已经有的权限（实测形态：本机 ai-agent 未启动，读面 5xx，
 *   而文案写着「可能是当前岗位没有「工艺配置」权限」）。
 *
 * 顺带销账一处**陈旧菜单名**：改前文案里的「工艺配置」菜单在 issue #6580 已被删除。
 */
export function calcReadErrorCopy(err: unknown): string {
  const status =
    (err as { response?: { status?: number } })?.response?.status ??
    (err as { status?: number })?.status
  if (status === 403) {
    return '你没有查看「算料口径」的权限 —— 请联系管理员开「生产配置」权限后重试'
  }
  return '算料口径暂时读不到（读数服务暂时不可用，不是你的权限问题）—— 请稍后重试'
}

/** 三态徽标（**与主线同源**：文字取自这里，三态本身来自 `@/lib/config-readiness` 的判据） */
const STATE_BADGE: Record<ReadinessState, { text: string; className: string }> = {
  done: { text: '已配置', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  todo: { text: '待配置', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  unknown: { text: '读不到', className: 'bg-neutral-100 text-neutral-600 border-neutral-200' },
}

export default function SettingsPage() {
  const searchParams = useSearchParams()
  const urlDomain = searchParams?.get('domain') ?? null
  const urlTab = searchParams?.get('tab') ?? null
  const router = useRouter()
  const { has } = usePermission()

  /** 域按 `requiredCode` 显隐（不持码的域**不渲染也不发请求**，issue #6573 的既定口径）；
   *  物流取号域另受临时隐藏开关控制（issue #9573：功能已开发、暂不开放）。 */
  const domainVisible = (d: ConfigDomain) =>
    has(d.requiredCode) && (d.key !== 'logistics' || WAYBILL_DOMAIN_ENABLED)

  /** 旧深链（`?tab=workerPages` / `?domain=worker-pages`，都已移除的域）⇒ 送到工人档案页 */
  useEffect(() => {
    const target =
      (urlTab ? LEGACY_TAB_REDIRECTS[urlTab] : null) ??
      (urlDomain ? REMOVED_DOMAIN_REDIRECTS[urlDomain] : null)
    if (target) router.replace(target)
  }, [urlTab, urlDomain, router])

  /**
   * 当前域（issue #10749）：
   * `?domain=` 优先（走兼容别名），其次旧 `?tab=` 映射；都没有 / 指向不可见的域 ⇒ **首页**（目录 + 体检）。
   * 域是独立子页（可分享 / 可回退），不再在首页内联渲染某个域的表单。
   */
  const resolvedKey = resolveDomainKey(urlDomain) ?? (urlTab ? LEGACY_TAB_TO_DOMAIN[urlTab] : undefined)
  const resolvedDomain = resolvedKey ? findDomain(resolvedKey) : undefined
  const activeDomain = resolvedDomain && domainVisible(resolvedDomain) ? resolvedDomain : null

  /** 首页「想改什么？」搜索（空串 = 显示分组目录） */
  const [query, setQuery] = useState('')
  const searchHits = query.trim() ? searchDomains(query).filter(domainVisible) : []

  // ============ 配置主线（第一屏读数；判据全部来自 @/lib/config-readiness）============
  const [readinessLoading, setReadinessLoading] = useState(true)
  const [states, setStates] = useState<Record<string, ReadinessState>>({})
  /**
   * 服务端**这一次给回来的步骤键集**（issue #6579）。
   *
   * 为什么不能只靠 `states`：`remnant-sizes` 是**跨码步骤**（读面码 `processing:manage`）——
   * 不持该码时服务端**整个不发这一步**，那是「与你无关」，不是「读不到」。
   * 主线的渲染面按这个键集决定画不画那一行（见 `ConfigReadinessBar` 的 `stepKeys`）。
   * `undefined` = 本次没拿到（请求失败）⇒ 渲染面按全量、全部「读不到」处理（不谎报成「没配」）。
   */
  const [serverStepKeys, setServerStepKeys] = useState<readonly string[] | undefined>(undefined)
  /**
   * 主线读面**这次失败了吗**（issue #8049）。
   *
   * 为什么不能只靠 `states`：失败的那一步会被画成 `unknown`「读不到」—— 那句话说得对
   * （读不到 ≠ 没配置），但它**只描述结果、不给出口**：于是「刷新可重试」成了一句
   * **没有按钮的话**（§31 P4：只陈述事实 + 该做什么）。
   * ⇒ 单独记「读面失败」，由页面给**常驻失败锚 + 真重发出口**（与 `/finance` 的汇总锚同口径）。
   */
  const [readinessFailed, setReadinessFailed] = useState(false)
  const [calc, setCalc] = useState<CraftCalcConfigResponse | null>(null)
  const [calcError, setCalcError] = useState('')
  /**
   * 算料口径的**写面草稿**（issue #6825）：读面给整份配置、写面 `PUT` 是**全量替换**
   * ⇒ 草稿必须持**整份**（缺键会被后端静默回默认值）。
   *
   * 读面落地时用 `useEffect` 同步草稿（**只在读面刚落地 / 保存成功后**同步 —— 编辑中的草稿不许被
   * 读面回写冲掉，那会让商家敲到一半的值自己变回去）。
   */
  const [calcDraft, setCalcDraft] = useState<CraftCalcConfig | null>(null)

  /**
   * 域徽标的三态（设计 G4：**与主线同源**）。
   *
   * 域 → 主线步骤的映射在 `config-center-domains.ts`（`mainlineSteps`）；「多步取最差」的判据在
   * `@/lib/config-readiness` 的 `worstState`（三态的唯一家）—— 本页只做**取值**，不写判断。
   */
  const stateOfDomain = (domain: ConfigDomain): ReadinessState | null =>
    worstState(domain.mainlineSteps.map((k) => states[k]))

  /** 必配组的汇总态（与主线同源；跨码步骤按服务端键集过滤；无已判步骤 ⇒ null 不编读数） */
  const stateOfGroup = (groupKey: string): ReadinessState | null => {
    const steps = domainsOfGroup(groupKey)
      .filter(domainVisible)
      .flatMap((d) => d.mainlineSteps)
      .filter((k) => serverStepKeys === undefined || serverStepKeys.includes(k))
    return worstState(steps.map((k) => states[k]))
  }

  const load = useCallback(async () => {
    setReadinessLoading(true)
    setCalcError('')
    /**
     * 两个读面，**各自独立**（一个失败不该让整块空白）：
     *
     * ① `config-readiness`（issue #6579）—— **主线只发这一个请求**就画出七步；
     * ② `craft-calc-config` —— **算料域面板**要的是**整份配置**（13 键）+ 引擎默认值，
     *    聚合端点只给 `source`（`facts`），面板画不出输入框 ⇒ 这一个读面留在本页，
     *    它的码与主线同一个（`production:view`），不引入第二个第一屏码。
     */
    const [readinessRes, calcRes] = await Promise.allSettled([
      configReadinessApi.get(),
      productionApi.getCraftCalcConfig(true),
    ])

    // ── 算料域读面（面板要的值）
    if (calcRes.status === 'fulfilled') {
      const nextCalc = calcRes.value.data?.data ?? null
      setCalc(nextCalc)
      /**
       * 🔴 草稿必须与读面**同一次提交**落地（issue #7685 / #8043 / #8409，同一机制三张单）。
       *
       * 改前草稿由**后一条** `useEffect(() => setCalcDraft(calc?.config ?? null), [calc])` 回写 ⇒
       * 「输入框可见」与「草稿就绪」被拆成两个提交。中间那一瞬落下的编辑先写进草稿，随后被那条
       * effect 用读面原文**盖回基线**，`CalcCaliberPanel` 的自动保存据此判
       * `calcConfigEqual(draft, baseline)`「没有变更」⇒ 撤掉待发的 `PUT` ⇒ **改动无声消失**
       * （CI 实测：`settings.test.tsx` 的自动保存判据偶发 `Test timed out in 5000ms`；
       * 诊断读数 = `expected "spy" to be called 1 times, but got 0 times` —— 请求一次都没发）。
       * 类级守卫：`tests/unit/inline-edit-persistence-guard.test.ts` 判据 C。
       */
      setCalcDraft(nextCalc?.config ?? null)
    } else {
      setCalc(null)
      // 读面失败 ⇒ 草稿一并清掉（留着上一次的草稿会把写面画成可编辑，而基线是「没读到」）
      setCalcDraft(null)
      // ⚠️ 读面受生产域读码 `production:view` 门控（issue #5291；写面 `PUT` 仍 `processing:manage`）：
      // **权限拒绝是终态**，不是「参数有问题」—— 给可行动话术，不让商家反复重试（同族实证：issue #4103）。
      // 🔴 2026-10-09（issue #6580，真实浏览器验收实测）：改前**一律**说「可能是没有权限」——
      // 可本机 ai-agent 没起时读面同样失败（`[CRAFT_CALC_UNAVAILABLE]`），于是商家被指去找管理员
      // 开一个**本来就有的**权限（白跑一趟，且问题真因被话术掩盖）。按**状态**分流：
      setCalcError(calcReadErrorCopy(calcRes.reason))
    }

    /**
     * ── 配置主线：**只把服务端给的事实翻译成三态**（issue #6579）
     *
     * 翻译在 `@/lib/config-readiness` 的 `statesFromFacts`（唯一真值源）——本页**不写任何判断**
     * （「有没配」「读没读到」的取舍不许有第二个家）。请求失败 ⇒ `steps` 为 `undefined` ⇒
     * 全步落 `unknown`（读不到 ≠ 没配），并置失败锚给真重发出口。
     */
    const payload = readinessRes.status === 'fulfilled' ? rec(unwrap(readinessRes)) : {}
    const steps = payload.steps
    const stepMap =
      steps && typeof steps === 'object'
        ? (steps as Record<string, { facts?: Record<string, unknown> }>)
        : undefined
    setServerStepKeys(stepMap ? Object.keys(stepMap) : undefined)
    setStates(statesFromFacts(stepMap))
    setReadinessFailed(readinessRes.status === 'rejected')
    setReadinessLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 写面草稿的**唯一**写入点 = `load()`（读面落地时与 `setCalc` 同批提交）与 `saveCalcConfig`
  // （保存成功后回填服务端回的整份）。
  //
  // ⚠️ **不许**再用 `useEffect` 从 `calc` 回写草稿（issue #7685 / #8043 / #8409）：那会把
  // 「可编辑面可见」与「草稿就绪」拆成两个提交，窗口里落下的编辑被回写盖掉、自动保存被静默取消。
  // 类级守卫 = `tests/unit/inline-edit-persistence-guard.test.ts` 判据 C。
  /**
   * 保存算料口径（`PUT` = **全量替换**）。
   *
   * 失败 ⇒ **原样抛出**（面板负责把 `error.details[].message` 逐条上屏、且**不回滚草稿**）——
   * 写面的错误归因口径只在这里一处（同 `production-config/features.ts` 的既有形态）。
   */
  const saveCalcConfig = useCallback(async () => {
    const res = await productionApi.updateCraftCalcConfig(calcDraft as CraftCalcConfig)
    const data = res.data?.data ?? null
    setCalc(data)
    setCalcDraft(data?.config ?? calcDraft)
  }, [calcDraft])

  const subtitle = '把这家店的报价、生产与门店规则告诉系统：先看还缺什么，再按类进入配置。'

  // ── 域子页（`?domain=<key>`）：一页一个域，页头给「这是什么 / 改它会怎样 / 状态」──────────
  if (activeDomain) {
    const st = stateOfDomain(activeDomain)
    const badge =
      st !== null
        ? STATE_BADGE[st]
        : activeDomain.group === null
          ? { text: '选配', className: 'bg-neutral-50 text-neutral-600 border-neutral-200' }
          : null
    const groupLabel = activeDomain.group ? findGroup(activeDomain.group)?.label : null
    return (
      <div className="p-6">
        <PageHeader title="企业基础设置" subtitle={subtitle} />
        <div className="mb-4 mt-2">
          <Link
            href="/settings"
            data-testid="settings-back"
            className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700"
          >
            <ArrowLeft className="h-4 w-4" />
            返回企业基础设置
          </Link>
        </div>
        <div
          id={`domain-${activeDomain.key}`}
          data-testid={`config-domain-panel-${activeDomain.key}`}
          className="bg-white border border-neutral-200 rounded-lg p-6"
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <div className="min-w-0">
              <div className="text-xs text-neutral-500">{groupLabel ?? '门店与经营'}</div>
              <h2 className="text-lg font-semibold text-neutral-900 mt-0.5">{activeDomain.label}</h2>
              <p className="text-sm text-neutral-500 mt-1">{activeDomain.summary}</p>
              <p
                className="text-xs text-neutral-500 mt-1"
                data-testid={`config-domain-impact-${activeDomain.key}`}
              >
                改它会影响：{activeDomain.impact}
              </p>
            </div>
            {badge && (
              <span
                data-testid={`config-domain-state-${activeDomain.key}`}
                className={`text-xs px-2 py-0.5 rounded border flex-shrink-0 ${badge.className}`}
              >
                {badge.text}
              </span>
            )}
          </div>

          {activeDomain.key === 'calc' && (
            <div className="space-y-6">
              {/* 算料口径 = 算料配置的**唯一写面**（issue #6825）：8 标量 + 档位 + 拼色 + 公式就地可改。
                  issue #7183 起**变更即保存**（面板内防抖 0.6 秒自动 `PUT`，没有保存按钮）——
                  取数仍在本页（`load` 已读 `craft-calc-config`），草稿与写面分别由本页持有 / 提供
                  —— 设计判死线第 1 条：同一份配置不许两个入口。 */}
              <CalcCaliberPanel
                calc={calc}
                calcError={calcError}
                loading={readinessLoading}
                calcDraft={calcDraft}
                onCalcDraftChange={setCalcDraft}
                onCalcSave={saveCalcConfig}
                // 失败行的重试出口 = 重跑本页那次读面（取数在页面，见 `load`）
                onRetry={() => void load()}
              />
            </div>
          )}
          {activeDomain.key === 'processing-items' && <ProcessingItemsPanel embedded />}
          {activeDomain.key === 'fee-combinations' && <FeeCombinationsPanel embedded />}
          {activeDomain.key === 'special-options' && <OptionCatalogPanel />}
          {activeDomain.key === 'operation-prices' && <OperationPricePanel embedded />}
          {activeDomain.key === 'craft-route' && <RoutingsPanel embedded />}
          {activeDomain.key === 'cutting-height' && <CuttingHeightPanel embedded />}
          {activeDomain.key === 'remnant-sizes' && (
            <RemnantItemSizesPanel copy={REMNANT_PARAM_COPY} />
          )}
          {activeDomain.key === 'logistics' && <LogisticsDomainPanel />}
          {activeDomain.key === 'enterprise' && <EnterpriseDomainPanel />}
          {activeDomain.key === 'business' && <EnterpriseDomainPanel variant="business" />}
          {activeDomain.key === 'ai' && <AiDomainPanel />}
          {activeDomain.key === 'notifications' && <NotificationsDomainPanel />}
        </div>
      </div>
    )
  }

  // ── 首页：体检 + 目录 + 搜索（issue #10749；不渲染任何域表单）──────────────────────────
  const relatedEntries = [
    {
      href: '/settings/memories',
      testId: 'ai-memory-entry',
      label: 'AI 记忆',
      desc: '看 AI 记住了顾客什么、逐条删除；也可整体关闭',
    },
    {
      href: '/knowledge?tab=playbooks',
      testId: 'ai-learning-entry',
      label: '口径学习读数',
      desc: 'AI 从商家纠正里学到了多少条、采纳率、生效与命中次数（近 30 天）',
    },
    {
      href: '/settings/wechat-kf',
      testId: 'kf-onboarding-entry',
      label: '微信客服接入',
      desc: '把企业微信客服账号接过来：顾客在微信里发消息，由 AI 直接接待',
    },
    {
      href: '/settings/print-stations',
      testId: 'print-stations-entry',
      label: '打印站',
      desc: '带打印机的电脑装好「生意管家终端」即可配对，配对后打印预览可选它的打印机出纸',
    },
  ]

  return (
    <div className="p-6">
      <PageHeader title="企业基础设置" subtitle={subtitle} />

      <div data-testid="settings-hub" className="space-y-6">
        {/* 配置主线（设计 G1）：进页第一眼就是「还缺什么、下一步」—— 常驻一行摘要（§31 P1） */}
        <ConfigReadinessBar
          states={states}
          loading={readinessLoading}
          // 跨码步骤（余料尺寸）不持码时服务端整个不发 ⇒ 那一步**整行不画**（不是画成「读不到」）
          stepKeys={serverStepKeys}
          // 「去配置」= 直达承载这一步的域子页（域是可分享 / 可回退的独立地址）
          onGoto={(stepKey) => {
            const target = domainOfMainlineStep(stepKey)
            if (target && domainVisible(target)) router.push(domainHref(target.key))
            else router.push(MAINLINE_STEPS.find((s) => s.key === stepKey)?.href ?? '/settings')
          }}
        />

        {/* 主线读面失败（issue #8049）：**常驻**失败锚 + 真重发出口（读不到 ≠ 没配置，也不是不用管） */}
        {readinessFailed && (
          <ListLoadError
            testId="config-readiness-load-error"
            message="配置状态读取失败 —— 有几步没读到（展开「配置主线」看是哪几步），「读不到」不等于没配置。"
            onRetry={() => void load()}
            retrying={readinessLoading}
          />
        )}

        {/* 想改什么？—— 首页搜索：按域名 / 说明 / 关键词命中，直达域子页 */}
        <div className="max-w-xl">
          <label htmlFor="config-search" className="block text-xs font-medium text-neutral-500 mb-1.5">
            想改什么？
          </label>
          <Input
            id="config-search"
            data-testid="config-search"
            type="search"
            placeholder="例如：收款码、算料、加工费、欢迎语"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {query.trim() ? (
          <section aria-label="搜索结果" data-testid="config-search-results" className="space-y-2">
            {searchHits.length === 0 ? (
              <p className="text-sm text-neutral-500">
                没有找到「{query}」相关的配置 —— 换个叫法试试，例如「收款码」「算料」「加工费」。
              </p>
            ) : (
              searchHits.map((d) => (
                <Link
                  key={d.key}
                  href={domainHref(d.key)}
                  data-testid={`config-search-result-${d.key}`}
                  className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 hover:border-primary-300 hover:bg-primary-50/40"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-neutral-900">{d.label}</span>
                    <span className="block text-xs text-neutral-500 mt-0.5">{d.summary}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-neutral-400 flex-shrink-0 mt-0.5" />
                </Link>
              ))
            )}
          </section>
        ) : (
          <>
            {/* 必配三组：顺序 = 主线顺序；完成度只算必配步骤 */}
            <section aria-label="先把生意跑通">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-neutral-900">先把生意跑通</h2>
                <p className="text-xs text-neutral-500 mt-0.5">不配齐，报价或生产会走不通</p>
              </div>
              <div className="grid gap-4 lg:grid-cols-3">
                {CONFIG_GROUPS.map((g) => {
                  const ds = domainsOfGroup(g.key).filter(domainVisible)
                  if (ds.length === 0) return null
                  const gst = stateOfGroup(g.key)
                  const gbadge = gst ? STATE_BADGE[gst] : null
                  return (
                    <div
                      key={g.key}
                      data-testid={`config-group-${g.key}`}
                      className="rounded-lg border border-neutral-200 bg-white p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-neutral-900">{g.label}</h3>
                          <p className="text-xs text-neutral-500 mt-0.5">{g.question}</p>
                        </div>
                        {gbadge && (
                          <span
                            data-testid={`config-group-state-${g.key}`}
                            className={`text-xs px-1.5 py-0.5 rounded border flex-shrink-0 ${gbadge.className}`}
                          >
                            {gbadge.text}
                          </span>
                        )}
                      </div>
                      <div className="mt-3 divide-y divide-neutral-100 border-t border-neutral-100">
                        {ds.map((d) => (
                          <Link
                            key={d.key}
                            href={domainHref(d.key)}
                            data-testid={`config-domain-entry-${d.key}`}
                            className="flex items-center justify-between gap-2 py-2 text-sm text-neutral-700 hover:text-primary-700"
                          >
                            <span>{d.label}</span>
                            <ArrowRight className="w-3.5 h-3.5 text-neutral-300 shrink-0" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* 选配：各自一张卡片，不计入完成度 */}
            <section aria-label="门店与经营">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-neutral-900">门店与经营</h2>
                <p className="text-xs text-neutral-500 mt-0.5">按需配置，不影响报价与生产</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {optionalDomains().filter(domainVisible).map((d) => (
                  <Link
                    key={d.key}
                    href={domainHref(d.key)}
                    data-testid={`config-domain-card-${d.key}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-4 hover:border-primary-300 hover:bg-primary-50/40"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-medium text-neutral-900">{d.label}</span>
                        <span className="text-xs px-1.5 py-0.5 rounded border border-neutral-200 bg-neutral-50 text-neutral-500">
                          选配
                        </span>
                      </span>
                      <span className="block text-xs text-neutral-500 mt-1">{d.summary}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-neutral-400 flex-shrink-0 mt-0.5" />
                  </Link>
                ))}
              </div>
            </section>
          </>
        )}

        {/* 相关入口：只链接、不在本页编辑（AI 记忆 / 口径学习 / 微信客服接入 / 打印站） */}
        {has('system:manage') && (
          <section aria-label="相关入口" data-testid="settings-related">
            <div className="mb-3">
              <h2 className="text-sm font-semibold text-neutral-900">相关入口</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {relatedEntries.map((r) => (
                <Link
                  key={r.testId}
                  href={r.href}
                  data-testid={r.testId}
                  className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 hover:border-primary-300 hover:bg-primary-50/40"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-neutral-800">{r.label}</span>
                    <span className="block text-xs text-neutral-500 mt-0.5">{r.desc}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-neutral-400 flex-shrink-0 mt-0.5" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

/**
 * 一·报价与计费的 `enterprise` 域 —— 「企业信息」：从「基本设置」tab 原样搬入的编辑面。
 *
 * ⚠️ 本域**没有配置主线步骤**（见页头「已知 v1 债务」）⇒ 右栏不显示状态徽标。
 *
 * 🔴 **读面在本组件里由 `useEffect` 驱动**（`settings` / 简报），且本面板**只在当前域时挂载**
 * —— 仓内口径是「页面源码里由 `useEffect` 驱动的可执行面 = 第一屏读端点」
 * （`tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `page_first_screen_text`）。
 */

/** 简报配置的初值（**默认开启**，2026-10-18 裁定）；真值由读面回填 */
const EMPTY_BRIEFING: BriefingConfig = { enabled: true, generateTime: '06:00' }

/**
 * 企业侧的编辑面（issue #10749 拆域）：
 * - `profile`（默认）= 「企业资料」域：名称 / 编码 / Logo / 单据抬头；
 * - `business` = 「收款与经营」域：收款码 / 批量派单 / 每日经营简报。
 * 两者共享设置读面；保存语义与原来逐条相同（失焦即存 / 开关即时保存）。
 */
function EnterpriseDomainPanel({ variant = 'profile' }: { variant?: 'profile' | 'business' }) {
  // ============ 基本设置（企业信息）============
  // #3103: notificationEmail 为僵尸字段（站内信无需邮箱，后端无邮件消费逻辑），已从 UI/类型移除
  const [settings, setSettings] = useState<SystemSettings>({
    companyName: '',
    logo: '',
    notificationEnabled: false,
    // 启用批量派单（issue #10026）：默认关闭 ⇒ 订单创建后直接下发加工
    batchDispatchEnabled: false,
    // 企业编码（issue #5485）：员工登录用「用户名@企业编码」，改它会影响全员登录，故单独提示
    code: '',
  })
  const [uploadingLogo, setUploadingLogo] = useState(false)
  // Logo 预览加载失败标记：URL 失效/过期时回退到占位图标
  const [logoPreviewError, setLogoPreviewError] = useState(false)
  // 收款码（issue #7219）：企业信息域内上传收款码，上传即落库（仅管理员可见本域）
  // issue #10730：只维护一个码（不区分微信/支付宝）—— 存量仍按 wechat/alipay 槽位存储，读取取主码
  const [paymentQrcodes, setPaymentQrcodes] = useState<PaymentQrcodeMap>({})
  const [uploadingPaymentQr, setUploadingPaymentQr] = useState(false)
  const paymentQrInputRef = useRef<HTMLInputElement | null>(null)
  const paymentQr = primaryPaymentQrcode(paymentQrcodes)?.qrcode
  const [loadingSettings, setLoadingSettings] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // #5899：已落库基线 —— 字段失焦时用它判「到底改没改」：没改就不发请求（点进点出不写库）
  const savedSnapshot = useRef({ companyName: '', code: '', logo: '' })

  // ============ 智能每日经营简报（issue #3468）============
  const [briefingConfig, setBriefingConfig] = useState<BriefingConfig>(EMPTY_BRIEFING)
  const [loadingBriefing, setLoadingBriefing] = useState(false)
  /**
   * 简报开关**读失败**的显式状态（issue #6663）。
   * 为什么必须有它：改前 catch 是空的 ⇒ `briefingConfig` 保持 `EMPTY_BRIEFING`（`enabled:false`）
   * ⇒ 页面把「读不到」画成「**是关闭的**」—— 谎报状态（商家据此以为简报没开，去点一次反而把它打开）。
   */
  const [briefingReadError, setBriefingReadError] = useState(false)

  const loadBriefingConfig = useCallback(async () => {
    setLoadingBriefing(true)
    setBriefingReadError(false)
    try {
      const res = await briefingApi.getConfig()
      if (res.data.data) {
        setBriefingConfig({
          enabled: !!res.data.data.enabled,
          generateTime: res.data.data.generateTime || '06:00',
        })
      }
    } catch {
      // 🔴 issue #6663：失败**不得**保持「关闭态」冒充真实状态 —— 显式说出来，并给重试出口
      // （失败不阻塞设置页其余部分，所以这里只标记，不 toast）
      setBriefingReadError(true)
    } finally {
      setLoadingBriefing(false)
    }
  }, [])

  // 加载企业信息
  const loadSettings = useCallback(async () => {
    setLoadingSettings(true)
    try {
      const res = await settingsApi.getSettings()
      if (res.data.data) {
        setSettings({
          companyName: res.data.data.companyName || '',
          logo: res.data.data.logo || '',
          notificationEnabled: !!res.data.data.notificationEnabled,
          // issue #10026：未设置（null/缺字段）⇒ 默认关闭
          batchDispatchEnabled: !!res.data.data.batchDispatchEnabled,
          // #5485：企业编码由既有 GET /api/admin/settings 下发（不新开端点）
          code: res.data.data.code || '',
        })
        // Logo 变化时重置预览失败标记
        setLogoPreviewError(false)
        // #5899：记下已落库值（字段失焦判「改没改」的基线）
        savedSnapshot.current.companyName = res.data.data.companyName || ''
        savedSnapshot.current.code = res.data.data.code || ''
        savedSnapshot.current.logo = res.data.data.logo || ''
      }
    } catch (error) {
      toast.error('加载设置失败')
    } finally {
      setLoadingSettings(false)
    }
  }, [])

  // #5899：企业基础信息**取消底部「保存」按钮**（保存按钮放置太底端，用户容易忽略）。
  // 改为**字段失焦即落库**（口径与本页既有的即时保存同源：#3119 通知开关 / #3468 简报开关与生成时刻）
  const persistSettings = async (patch: Partial<SystemSettings>, successText: string) => {
    try {
      await settingsApi.updateSettings(patch)
      // #3099: 保存后立即刷新用户信息（企业名/Logo 在 /api/auth/me 内层 user.tenantName/tenantLogo），
      // 否则侧边栏/右上角需刷新页面才同步
      try {
        await useAuthStore.getState().fetchUserInfo()
      } catch {
        // 刷新失败不阻塞保存成功的提示（下次进入应用/刷新页面仍会同步）
      }
      toast.success(successText)
      return true
    } catch (error: any) {
      toast.error(error?.response?.data?.error?.message || '保存失败')
      // #5485：企业编码保存失败（格式/占用/保留字 ⇒ 422）时把输入框拉回已保存的值 ——
      // 别让一个「没生效的编码」留在框里，看起来像是已经改好了
      await loadSettings()
      return false
    }
  }

  // 公司名称（失焦即存；空值不提交，回退到已落库值）
  const commitCompanyName = async () => {
    const name = settings.companyName.trim()
    if (!name) {
      toast.error('请输入公司名称')
      await loadSettings()
      return
    }
    if (name === savedSnapshot.current.companyName) return
    if (await persistSettings({ companyName: name }, '公司名称已保存')) {
      savedSnapshot.current.companyName = name
      setSettings((prev) => ({ ...prev, companyName: name }))
    }
  }

  // 企业编码（失焦即存；它是**全员登录凭据的后半段** ⇒ 服务端校验理由原样展示并回退）
  const commitCode = async () => {
    const code = (settings.code || '').trim()
    if (!code) {
      toast.error('请输入企业编码')
      await loadSettings()
      return
    }
    if (code === savedSnapshot.current.code) return
    if (await persistSettings({ code }, '企业编码已保存')) {
      savedSnapshot.current.code = code
      setSettings((prev) => ({ ...prev, code }))
    }
  }

  const loadPaymentQrcodes = useCallback(async () => {
    try {
      const res = await settingsApi.getPaymentQrcodes()
      setPaymentQrcodes((res.data?.data as PaymentQrcodeMap) ?? {})
    } catch {
      // 无 system:manage 的账号读不到（本域本身也不可见）⇒ 空表，不弹错、不画假码
      setPaymentQrcodes({})
    }
  }, [])

  const handlePaymentQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('仅支持 JPG、PNG、WebP 格式')
      e.target.value = ''
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('图片大小不能超过 5MB')
      e.target.value = ''
      return
    }
    setUploadingPaymentQr(true)
    try {
      // 🔴 上传前先裁掉白边（issue #7536，用户裁定「直接改成上传时裁」）：
      //    输入是**本地文件**，没有跨域限制；裁失败 ⇒ 原文件照传（不因裁边失败而传不上去）
      const prepared = await trimWhiteMarginFile(file)
      const up = await uploadApi.uploadImage(prepared)
      const imageUrl = up.data.data.url
      // issue #10730：单码口径 —— 存量只存了支付宝就沿用该槽位覆盖，否则写默认 wechat 槽
      const existing = primaryPaymentQrcode(paymentQrcodes)
      const type = existing?.type === 'alipay' ? 'alipay' : 'wechat'
      await settingsApi.updatePaymentQrcode(type, { imageUrl })
      setPaymentQrcodes({ [type]: { ...(existing?.qrcode ?? {}), imageUrl } })
      toast.success('收款码已更新')
    } catch {
      toast.error('收款码上传失败')
    } finally {
      setUploadingPaymentQr(false)
      e.target.value = ''
    }
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('仅支持 JPG、PNG、WebP 格式')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('图片大小不能超过 5MB')
      return
    }
    // 分辨率校验：Logo 在侧边栏仅 32×32（预览 64×64，2x retina 即 128px），
    // 过小图片会被放大导致模糊。最小 128×128，建议正方形（展示区按正方形居中裁剪）。
    try {
      const dims = await readImageDimensions(file)
      if (dims.width < 128 || dims.height < 128) {
        toast.error(`图片分辨率过低（${dims.width}×${dims.height}），建议至少 128×128 像素且为正方形`)
        return
      }
    } catch {
      // 读取尺寸失败（环境不支持）时不阻断上传，交由后端格式/大小校验兜底
    }
    setUploadingLogo(true)
    try {
      const res = await uploadApi.uploadImage(file)
      const logoUrl = res.data.data.url
      setSettings((prev) => ({ ...prev, logo: logoUrl }))
      setLogoPreviewError(false)
      // #5899：Logo 不再有「保存」按钮 —— 上传成功即落库（失败由 persistSettings 回退并提示）
      await persistSettings({ logo: logoUrl }, 'Logo 已更新')
    } catch {
      toast.error('Logo 上传失败')
    } finally {
      setUploadingLogo(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  useEffect(() => {
    void loadSettings()
    if (variant === 'business') {
      void loadBriefingConfig()
      void loadPaymentQrcodes()
    }
  }, [variant, loadSettings, loadBriefingConfig, loadPaymentQrcodes])

  return (
    <div className="space-y-6">
      {/* #5899：把「没有保存按钮」这件事**说出来** —— 否则商家会去找按钮 */}
      <p className="text-xs text-neutral-400 -mt-2">修改后自动保存，无需手动提交</p>
      {loadingSettings ? (
        <div className="text-sm text-neutral-500 py-8 text-center">加载中…</div>
      ) : (
        <div className="space-y-6">
          {variant === 'profile' && (
            <>
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">
              公司名称 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              aria-label="公司名称"
              /* 机器锚点（issue #6825）：类级守卫「域是可写的」按各域面板里的**可编辑控件锚点**
                 判「这一域今天还能不能改」（台账 =
                 `frontend/admin-web/tests/unit/lib/domain-write-surface-ledger.ts`）。 */
              data-testid="settings-enterprise-name"
              /* 域写面出口标记（issue #6825）：本域失焦即保存（`commitCompanyName`）⇒ 输入框自身就是写出口 */
              data-write-exit="enterprise"
              className="w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              value={settings.companyName}
              onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
              onBlur={commitCompanyName}
            />
            <p className="text-xs text-neutral-400 mt-1">将展示在后台侧边栏与生意管家的企业身份中</p>
          </div>

          {/* 单据抬头（issue #10373）：打印报价单 / 销售单 / 加工单时印在纸上的企业名称 + 地址 + 电话，
              可维护多条；打印预览默认用默认抬头并可切换。 */}
          <DocHeadersPanel defaultCompanyName={settings.companyName} />

          {/* 打印字段（issue #10475 / #10491）：已移到打印预览的「打印设置」里，不再在企业信息页设置 */}

          {/* 企业编码（issue #5485）：员工登录标识 `用户名@企业编码` 的后半段。
              ⚠️ 这是全员登录的凭据组成部分 —— 改了它，员工手上的登录方式就变了，
              所以既要能改（新企业要设可读编码），也要把影响说清楚。 */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">企业编码</label>
            <input
              type="text"
              className="w-full h-9 px-3 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              placeholder="如 caiyuan"
              value={settings.code || ''}
              onChange={(e) => setSettings({ ...settings, code: e.target.value })}
              onBlur={commitCode}
            />
            <p className="text-xs text-neutral-400 mt-1">
              员工用它登录：<span className="text-neutral-500">用户名@企业编码</span>（例如 zhangsan@{settings.code || 'caiyuan'}）。
              全平台唯一，只能用 2~32 位小写字母、数字、连字符与下划线；格式或占用不合规时会提示原因。
            </p>
            <p className="text-xs text-amber-600 mt-1">
              修改后员工需改用新编码登录（原「用户名@旧编码」立即失效）—— 改完立即生效，请先通知员工再改。
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">Logo</label>
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 bg-neutral-100 rounded-lg flex items-center justify-center border border-neutral-200 overflow-hidden">
                {settings.logo && !logoPreviewError ? (
                  <Image
                    src={settings.logo}
                    alt="Logo"
                    width={64}
                    height={64}
                    className="w-full h-full object-cover rounded-lg"
                    unoptimized
                    onError={() => setLogoPreviewError(true)}
                  />
                ) : (
                  <Building2 className="w-8 h-8 text-neutral-400" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()} loading={uploadingLogo}>上传 Logo</Button>
                  {settings.logo && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        setSettings((prev) => ({ ...prev, logo: '' }))
                        setLogoPreviewError(false)
                        // #5899：移除也即时落库（不再需要点底部「保存」）
                        await persistSettings({ logo: '' }, 'Logo 已移除')
                      }}
                    >
                      移除 Logo
                    </Button>
                  )}
                </div>
                <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleLogoUpload} />
                <p className="text-xs text-neutral-400 mt-1.5">
                  未设置时展示生意管家默认 Logo；上传或移除后自动保存，将展示在后台侧边栏企业名旁
                </p>
              </div>
            </div>
          </div>
            </>
          )}

          {variant === 'business' && (
            <>
          {/* 收款码（issue #7219）：企业信息域内上传；端点 system:manage ⇒ 仅管理员可改。
              报价单右上角直接印这张码（缺码整块不出现，不画假码）。 */}
          <div className="border-t border-neutral-100 pt-6" data-testid="settings-payment-qrcodes">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center flex-shrink-0">
                <QrCode className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-neutral-900">收款码</h3>
                <p className="text-sm text-neutral-500 mt-0.5">
                  上传收款码，打印报价单时自动印在右上角（顾客扫码直接付给企业，平台不经手资金）；
                  上传时会自动识别并只保留二维码本体（去掉海报上的文字、图标和多余白边）——
                  之前上传的整张海报图，重新上传一次即可
                </p>
              </div>
            </div>
            <div className="max-w-sm rounded-lg border border-neutral-200 p-3" data-testid="payment-qrcode-card">
              <div className="flex items-center gap-3">
                <div className="w-20 h-20 bg-neutral-50 rounded-lg border border-neutral-200 flex items-center justify-center overflow-hidden">
                  {paymentQr?.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={paymentQr.imageUrl} alt="收款码" className="w-full h-full object-contain" />
                  ) : (
                    <QrCode className="w-8 h-8 text-neutral-300" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="mt-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => paymentQrInputRef.current?.click()}
                      loading={uploadingPaymentQr}
                    >
                      {paymentQr?.imageUrl ? '更换收款码' : '上传收款码'}
                    </Button>
                  </div>
                  <input
                    ref={paymentQrInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handlePaymentQrUpload(e)}
                  />
                  <p className="text-xs text-neutral-400 mt-1">JPG / PNG / WebP，≤ 5MB</p>
                </div>
              </div>
            </div>
          </div>

          {/* 启用批量派单（issue #10026）：默认关闭。关闭 ⇒ 订单创建后直接下发加工（跳过批量派单）；
              开启 ⇒ 订单进入批量派单流程（自动成批 / 页面手动合并派单）。 */}
          <div className="border-t border-neutral-100 pt-6" data-testid="settings-batch-dispatch">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center flex-shrink-0">
                <Layers className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-neutral-900">批量派单</h3>
                <p className="text-sm text-neutral-500 mt-0.5">
                  关闭（默认）：订单创建后直接下发加工，无需再到批量派单页操作；
                  开启：订单进入批量派单，由系统按批量条件或手动合并派单后下发加工
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-neutral-700">启用批量派单</div>
                <div className="text-xs text-neutral-500">
                  {settings.batchDispatchEnabled ? '当前开启：订单进入批量派单流程' : '当前关闭：订单创建后直接下发加工'}
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={!!settings.batchDispatchEnabled}
                  aria-label="启用批量派单开关"
                  data-testid="settings-batch-dispatch-toggle"
                  data-write-exit="business"
                  checked={!!settings.batchDispatchEnabled}
                  onChange={async (e) => {
                    const next = e.target.checked
                    const prev = settings
                    setSettings((s) => ({ ...s, batchDispatchEnabled: next }))
                    try {
                      await settingsApi.updateSettings({ batchDispatchEnabled: next })
                      toast.success(next ? '已开启批量派单' : '已关闭批量派单')
                    } catch (error: any) {
                      setSettings(prev)
                      toast.error(error?.response?.data?.error?.message || '保存失败')
                    }
                  }}
                  className="sr-only peer"
                />
                <span
                  className={`relative w-11 h-6 shrink-0 rounded-full transition-colors ${
                    settings.batchDispatchEnabled ? 'bg-primary-600' : 'bg-neutral-300'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow ${
                      settings.batchDispatchEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </label>
            </div>
          </div>

          {/* 智能每日经营简报（issue #3468，企业开关） */}
          <div className="border-t border-neutral-100 pt-6">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center flex-shrink-0">
                <Newspaper className="w-5 h-5 text-primary-600" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-neutral-900">智能每日经营简报</h3>
                <p className="text-sm text-neutral-500 mt-0.5">
                  AI 每天清晨自动整理「昨日回顾 · 今日必办 · 风险预警 · 优化建议」，辅助管理者决策
                </p>
              </div>
            </div>
            {loadingBriefing ? (
              <div className="text-sm text-neutral-500 py-4 text-center">加载中…</div>
            ) : briefingReadError ? (
              /* 🔴 失败态 ≠ 关闭态（issue #6663）：读不到时**不画开关** ——
                 画一个「关」的开关等于告诉商家「简报没开」，而真相是「不知道」。 */
              <div
                data-testid="settings-briefing-read-error"
                className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span className="flex-1">
                  简报设置读取失败 —— 可能是网络或服务暂时不可用。这不代表简报是关闭的，请重新加载后再看。
                </span>
                <button
                  type="button"
                  onClick={() => void loadBriefingConfig()}
                  className="flex-shrink-0 rounded border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                >
                  重新加载
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* 企业开关（即时保存） */}
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium text-neutral-700">启用智能每日经营简报</div>
                    <div className="text-xs text-neutral-500">
                      开启后：立即生成今日简报、此后每日定时生成，经营看板显示每日经营结论；关闭后：停止生成、经营看板上不再显示结论（历史保留）
                    </div>
                  </div>
                  <button
                    aria-label="启用智能每日经营简报开关"
                    className={`relative w-11 h-6 shrink-0 rounded-full transition-colors ${
                      briefingConfig.enabled ? 'bg-primary-600' : 'bg-neutral-300'
                    }`}
                    onClick={async () => {
                      const next = !briefingConfig.enabled
                      const prev = briefingConfig
                      setBriefingConfig({ ...prev, enabled: next })
                      try {
                        const res = await briefingApi.updateConfig({ enabled: next })
                        // P2-4: toast 与真实结果一致 —— 开启后今日简报可能生成失败
                        // （LLM 不可用等），不无条件宣称「已生成」
                        const cfg = res.data.data
                        setBriefingConfig({
                          enabled: !!cfg?.enabled,
                          generateTime: cfg?.generateTime || '06:00',
                        })
                        toast.success(next
                          ? '已开启智能每日经营简报，今日简报将尽快生成'
                          : '已关闭智能每日经营简报')
                      } catch {
                        setBriefingConfig(prev)
                        toast.error('保存失败')
                      }
                    }}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow ${
                        briefingConfig.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* 生成时刻（即时保存） */}
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-neutral-700">每日生成时刻</div>
                    <div className="text-xs text-neutral-500">默认 06:00，按企业需要调整（24 小时制 HH:mm）</div>
                  </div>
                  <input
                    aria-label="简报每日生成时刻"
                    type="time"
                    value={briefingConfig.generateTime}
                    disabled={!briefingConfig.enabled}
                    onChange={(e) => setBriefingConfig({ ...briefingConfig, generateTime: e.target.value })}
                    onBlur={async () => {
                      const time = briefingConfig.generateTime
                      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
                        toast.error('生成时刻格式不正确，应为 HH:mm')
                        await loadBriefingConfig()
                        return
                      }
                      try {
                        await briefingApi.updateConfig({ generateTime: time })
                        toast.success('简报生成时刻已更新')
                      } catch {
                        toast.error('保存失败')
                        await loadBriefingConfig()
                      }
                    }}
                    className="h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 disabled:bg-neutral-50 disabled:text-neutral-400"
                  />
                </div>

                <p className="text-[11px] leading-relaxed text-neutral-400">
                  数据安全：简报仅使用经营聚合数据，客户隐私信息不会进入 AI 生成环节；所有数字与经营数据源核对一致后才展示。
                </p>
              </div>
            )}
          </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** 四·企业与账号的 `ai` 域：从「AI 客服设置」tab 原样搬入的编辑面 */
function AiDomainPanel() {
  // issue #9784：C 端下单开关 / 金额上限与 `TenantAiConfig` 的默认值同源（后端默认关 / 5000）
  const defaultAiConfig: AiConfig = {
    botName: '智能客服',
    greetingTemplate: '',
    aiOrderingEnabled: false,
  }
  const [aiConfig, setAiConfig] = useState<AiConfig>(defaultAiConfig)
  const [loadingAiConfig, setLoadingAiConfig] = useState(false)
  const [savingOrdering, setSavingOrdering] = useState(false)
  const savedAiSnapshot = useRef({ botName: '', greetingTemplate: '' })

  // 加载 AI 客服设置
  const loadAiConfig = useCallback(async () => {
    setLoadingAiConfig(true)
    try {
      const res = await settingsApi.getAiConfig()
      if (res.data.data) {
        setAiConfig({ ...defaultAiConfig, ...res.data.data })
        // #5899：同上的已落库基线（AI 客服名称 / 欢迎语）
        savedAiSnapshot.current.botName = res.data.data.botName || ''
        savedAiSnapshot.current.greetingTemplate = res.data.data.greetingTemplate || ''
      }
    } catch (e) {
      toast.error('加载 AI 客服设置失败')
    } finally {
      setLoadingAiConfig(false)
    }
  }, [])

  useEffect(() => {
    void loadAiConfig()
  }, [loadAiConfig])

  // AI 客服名称 / 欢迎语（#5899：失焦即存，取消底部「保存」按钮）
  const commitAiConfig = async (field: 'botName' | 'greetingTemplate') => {
    const value = field === 'botName' ? aiConfig.botName.trim() : aiConfig.greetingTemplate
    if (field === 'botName' && !value) {
      toast.error('请输入 AI 客服名称')
      await loadAiConfig()
      return
    }
    if (value === savedAiSnapshot.current[field]) return
    try {
      await settingsApi.updateAiConfig({ ...aiConfig, [field]: value })
      savedAiSnapshot.current[field] = value
      setAiConfig((prev) => ({ ...prev, [field]: value }))
      toast.success(field === 'botName' ? 'AI 客服名称已保存' : '欢迎语已保存，顾客侧将按新配置生效')
    } catch (e) {
      toast.error('保存失败')
      await loadAiConfig()
    }
  }

  /**
   * C 端 AI 自动下单开闸（issue #9784 / #9786）。
   *
   * 为什么入口必须在这里：这是**AI 客服能力的一部分**（顾客在微信里说清需求 → AI 建单），
   * 改前只在 `PUT /api/admin/tenant/ai-config` 有字段、页面上**没有任何控件**。
   * 2026-12-08 用户裁定「金额上限没必要」⇒ 只留开闸开关（默认关），开闸后**不设金额条件**。
   */
  const saveOrdering = async (patch: { aiOrderingEnabled?: boolean }) => {
    setSavingOrdering(true)
    try {
      await settingsApi.updateAiConfig({ ...aiConfig, ...patch })
      setAiConfig((prev) => ({ ...prev, ...patch }))
      toast.success('已保存')
    } catch {
      toast.error('保存失败')
      await loadAiConfig()
    } finally {
      setSavingOrdering(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 -mt-2">
        <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center flex-shrink-0">
          <Bot className="w-5 h-5 text-primary-600" />
        </div>
        <div>
          <p className="text-sm text-neutral-500 mt-0.5">
            名称只在商家端展示；欢迎语在顾客进入微信客服会话时自动发送
          </p>
          {/* #5899：同「基本设置」—— 没有保存按钮，改动即时生效 */}
          <p className="text-xs text-neutral-400 mt-1">修改后自动保存，无需手动提交</p>
        </div>
      </div>
      {loadingAiConfig ? (
        <div className="text-sm text-neutral-500 py-8 text-center">加载中…</div>
      ) : (
        <div className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">
              AI 客服名称 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              className="w-full h-9 px-3 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
              placeholder="智能客服"
              data-testid="settings-ai-bot-name"
              /* 域写面出口标记（issue #6825）：本域失焦即保存（`commitAiConfig`）⇒ 输入框自身就是写出口 */
              data-write-exit="ai"
              value={aiConfig.botName}
              onChange={(e) => setAiConfig({ ...aiConfig, botName: e.target.value })}
              onBlur={() => void commitAiConfig('botName')}
            />
            <p className="text-xs text-neutral-500 mt-1.5">
              不影响微信客服里对顾客的称谓（顾客侧统一显示「智能客服」），只在商家端展示（默认：智能客服）
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">欢迎语</label>
            <textarea
              rows={3}
              className="w-full px-3 py-2 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
              placeholder="您好，我是智能客服，有什么可以帮您？"
              data-testid="settings-ai-greeting"
              value={aiConfig.greetingTemplate}
              onChange={(e) => setAiConfig({ ...aiConfig, greetingTemplate: e.target.value })}
              onBlur={() => void commitAiConfig('greetingTemplate')}
            />
            <p className="text-xs text-neutral-500 mt-1.5">
              顾客进入微信客服会话时自动发送；留空则用默认「您好，我是智能客服，有什么可以帮您？」
            </p>
          </div>

          {/* C 端 AI 自动下单（issue #9784）：默认关闭；开闸后金额上限仍然生效 */}
          <div className="rounded-lg border border-neutral-200 p-4 space-y-4" data-testid="settings-ai-ordering">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-neutral-800">C 端 AI 自动下单</p>
                <p className="text-xs text-neutral-500 mt-1">
                  顾客在微信里说清需求、AI 能确定商品与数量时，可直接建单（默认关闭，需先开闸）。
                  开闸后不设金额上限；只影响 C 端，B 端下单不受影响。
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!aiConfig.aiOrderingEnabled}
                aria-label="C 端 AI 自动下单开关"
                data-testid="settings-ai-ordering-toggle"
                disabled={savingOrdering}
                onClick={() => void saveOrdering({ aiOrderingEnabled: !aiConfig.aiOrderingEnabled })}
                className={`relative w-11 h-6 shrink-0 rounded-full transition-colors ${
                  aiConfig.aiOrderingEnabled ? 'bg-primary-600' : 'bg-neutral-300'
                } disabled:opacity-60`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow ${
                    aiConfig.aiOrderingEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

        </div>
      )}
    </div>
  )
}

/** 四·企业与账号的 `notifications` 域：从「通知设置」tab 原样搬入（#3119：开关即时保存） */
function NotificationsDomainPanel() {
  const [notificationEnabled, setNotificationEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)
  /**
   * 通知开关**读失败**的显式状态（issue #6663）—— 本包最典型的「谎报状态」：
   * 改前 catch 是空的 ⇒ `notificationEnabled` 保持 `false` ⇒ 页面把「读不到」画成
   * 「**通知是关闭的**」。商家据此以为通知没开；而真相是**不知道**。
   */
  const [readError, setReadError] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await settingsApi.getSettings()
        if (alive && res.data.data) setNotificationEnabled(!!res.data.data.notificationEnabled)
      } catch {
        // 🔴 issue #6663：读失败 ⇒ 标记出来；**不画开关**（画成「关」就是谎报状态）
        if (alive) setReadError(true)
      } finally {
        if (alive) setLoaded(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // #3119: 通知开关即时保存（开关类配置点击即生效，无需独立保存按钮）
  const handleToggleNotification = async () => {
    const next = !notificationEnabled
    // 乐观更新：先切 UI，失败回滚
    setNotificationEnabled(next)
    try {
      await settingsApi.updateSettings({ notificationEnabled: next })
      toast.success(next ? '已开启系统通知' : '已关闭系统通知')
    } catch (e) {
      setNotificationEnabled(!next)
      toast.error('保存失败')
    }
  }

  return (
    <div className="space-y-4">
      {readError ? (
        /* 🔴 失败态 ≠ 关闭态（issue #6663）：读不到 ⇒ **不画开关**，并说清「不是关着，是读不到」 */
        <div
          data-testid="settings-notification-read-error"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="flex-1">
            通知设置读取失败 —— 可能是网络或服务暂时不可用。这不代表通知是关闭的，请刷新页面后再看。
          </span>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-neutral-700">启用系统通知</div>
              <div className="text-xs text-neutral-500">控制订单、客服等重要事件站内通知的发送；关闭后不再产生新的站内通知（历史通知保留）</div>
            </div>
            <button
              aria-label="启用系统通知开关"
              data-testid="settings-notification-toggle"
              /* 域写面出口标记（issue #6825）：开关点击即保存（`handleToggleNotification`） */
              data-write-exit="notifications"
              className={`relative w-11 h-6 shrink-0 rounded-full transition-colors ${
                notificationEnabled ? 'bg-primary-600' : 'bg-neutral-300'
              }`}
              onClick={handleToggleNotification}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow ${
                  notificationEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          {!loaded && <p className="text-xs text-neutral-400">开关状态读取中…</p>}
        </>
      )}
    </div>
  )
}
