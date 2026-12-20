'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { workerApi, workerPageCatalogApi } from '@/lib/api'
import { updateWorkerName } from '@/lib/worker-profile-api'
import { toastRequestError } from '@/lib/api-error'
import {
  pagesPayloadOf,
  restoreDefaultPages,
  toggleOptionalPage,
  workerPageErrorDetails,
  type WorkerPagesValue,
} from '@/lib/worker-pages'
import { displayEnum } from '@/lib/enum-display'
import ListLoadError from '@/components/common/ListLoadError'
import { Button, Input, Select, Modal, Table, Badge, Pagination, RowActionLink } from '@/components/ui'
import type { TableColumn } from '@/components/ui'
import type { EmployeeStatus, WorkerOperationOption, WorkerProfile } from '@/types'

/**
 * 工人档案（issue #4869）—— **产品路径：第一个工人怎么建出来**。
 *
 * 改前形态：全仓没有任何入口能设 `users.worker_no`（无控制台 / 无接口 / 无种子）
 * ⇒ 工号 + PIN 登录（#4733，早已落码）在真实部署里**永远没有可登录的对象**。
 *
 * 与员工的关系（本组件存在的理由）：
 * - 工人**不是**员工：零**商家后台**菜单权限（工人端菜单是另一回事，见下）、无登录用户名、
 *   只能用工号 + PIN 进工人端扫码报工 ⇒ 不能混进员工列表（那会「看起来像员工」，
 *   点编辑还能改岗位/权限，而那条路根本不成立）。
 *   本面板独立成 Tab；服务端也在 `UserService.getUserPage` 里排除 `role=worker`。
 * - **工人端菜单**（issue #6788；单层口径 issue #6828）：这一位工人在工人端看得见哪几页 = 本档案上的
 *   收窄（不勾 = 全部页面）。本面板只做**选项与回显**，词表与校验全在服务端
 *   （目录端点 `GET /api/admin/worker-pages` + `WorkerPages` + `WorkerAdminService`），
 *   且这**不是**权限码 —— 工人 session 的
 *   `permissions` 恒为 `[]`，藏起菜单 ≠ 挡住接口。
 * - 权限码**复用**员工域（`employee:create` / `employee:list`）—— 新增权限码要走迁移 + 全租户回填，
 *   而工人在产品上就是人事管理的一部分。
 * - 停用 / 启用**复用**既有 `PUT /api/admin/users/{id}/status`（`workerApi.setWorkerStatus`），不另造端点。
 */
/** 工人端菜单的勾选态（建号 / 改菜单共用）：`pages === null` = 未收窄（默认页全勾）。 */
/**
 * 「单独开放」能力页的说明（一句「拿它干什么」，显示在勾选框右边）。
 *
 * 🔴 按**页面键**取，**不**共用一个字面量（issue #7932 现场）：改前这里是硬编码的质检文案
 * （issue #7162 只有 inspect 时写的），`rework` 加进能力页后复用了同一句 ⇒
 * 商家看到「返工记录 —— 扫水洗唛后录判定、生成质检单」（说的却是质检的事）。
 * 未知键 ⇒ **不显示**说明：宁可少一句，也不摆一句错的。
 */
export const OPTIONAL_PAGE_HINTS: Record<string, string> = {
  inspect: '扫水洗唛后录判定、生成质检单',
  rework: '看报过返工的加工单：返工笔数 / 最近返工 / 原因 / 涉及工序',
}

/**
 * 工人端菜单勾选区（issue #6788 建号 / issue #7804 改菜单 —— **同一份渲染**）。
 *
 * 两个弹窗共用它，是因为「改之前能设、改之后设不了」正是 #7804 的病灶：
 * 建号与编辑各写一套勾选逻辑 ⇒ 两边迟早分叉（一处收窄、一处全勾）。
 * 词表与名称仍全部来自服务端目录（前端不维护第二份会漂的页面清单）。
 */
function WorkerPagesPicker({
  menuPages,
  optionalPages,
  defaultPageKeys,
  value,
  onChange,
}: {
  menuPages: { key: string; label: string }[]
  optionalPages: { key: string; label: string }[]
  defaultPageKeys: string[]
  value: WorkerPagesValue
  onChange: (next: WorkerPagesValue) => void
}) {
  /** 勾选态：`null` = 未收窄 = 全勾（全部默认页面）。 */
  const isChecked = (key: string) => value.pages === null || value.pages.includes(key)

  // 没有每工人菜单项数上限（2026-12-15 用户裁定）：勾能力页只增删该键，基础页原样不动。
  const toggleOptional = (key: string) => onChange(toggleOptionalPage(value, key))

  const restoreDefaults = () => onChange(restoreDefaultPages(value, defaultPageKeys))

  return (
    <>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-neutral-700">工人端菜单</span>
        {/* 行内文字动作 = 共享原语（issue #7082）：改前是手抄的一份 class 串（`text-xs` + 链接规格）。
            外观不变：原语 token 串 + `size="xs"`（原 `text-xs`）。 */}
        <RowActionLink
          size="xs"
          data-testid="worker-pages-select-all"
          onClick={restoreDefaults}
        >
          默认页面
        </RowActionLink>
      </div>
      <div className="space-y-1">
        {menuPages.map((page) => (
          <label
            key={page.key}
            className="flex items-center gap-3 p-1.5 rounded hover:bg-neutral-50 cursor-pointer"
            data-testid={`worker-page-option-${page.key}`}
          >
            <input
              type="checkbox"
              className="w-4 h-4"
              checked={isChecked(page.key)}
              onChange={() => {
                // 从「未收窄（全勾）」取消一项 ⇒ 展开成「除这一项外全勾」，而不是空集
                const current = value.pages === null ? menuPages.map((p) => p.key) : value.pages
                onChange({
                  ...value,
                  pages: current.includes(page.key)
                    ? current.filter((k) => k !== page.key)
                    : [...current, page.key],
                })
              }}
            />
            <span className="text-sm text-neutral-800">{page.label}</span>
          </label>
        ))}
      </div>
      {value.pages !== null && value.pages.length === 0 ? (
        <p className="text-xs text-amber-700 mt-1.5" data-testid="worker-pages-empty-hint">
          至少要留一个页面。一页都不留并不是「什么都不显示」——工人端会当成「没读到权限」按全开运行；
          要让这位工人不干活，请改用「停用」。
        </p>
      ) : (
        <p className="text-xs text-neutral-400 mt-1.5">
          只勾这一位工人要用的页面，他就只在工人端看到这些入口；全部勾选 = 默认页面（不含下面单独开放的质检）。
        </p>
      )}
      {/* 逐人开放的能力页（issue #7162）：质检不在默认菜单里，且服务端把这一项当写准入 */}
      {optionalPages.length > 0 && (
        <div className="pt-3 mt-3 border-t border-neutral-100" data-testid="worker-optional-pages">
          <span className="text-sm font-medium text-neutral-700">单独开放</span>
          <div className="space-y-1 mt-1.5">
            {optionalPages.map((page) => (
              <label
                key={page.key}
                className="flex items-center gap-3 p-1.5 rounded hover:bg-neutral-50 cursor-pointer"
                data-testid={`worker-page-optional-${page.key}`}
              >
                <input
                  type="checkbox"
                  className="w-4 h-4"
                  checked={value.optional.includes(page.key)}
                  onChange={() => toggleOptional(page.key)}
                />
                <span className="text-sm text-neutral-800">{page.label}</span>
                {OPTIONAL_PAGE_HINTS[page.key] ? (
                  <span className="text-xs text-neutral-400">{OPTIONAL_PAGE_HINTS[page.key]}</span>
                ) : null}
              </label>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

/**
 * 工人工序多选区（issue #9822；单值口径 #7749 的扩展）——建号与改绑**同一份渲染**。
 *
 * <p>选项来源 = 服务端工序目录（`GET /api/admin/workers/operations`，人事域读码）：
 * 前端不维护第二份会漂的工序清单；同一道活按部位拆的多行在服务端已归并成一个逻辑名。</p>
 *
 * <p>「不设工序」是**合法终态**（出入库 / 仓库岗位本来就没有工序），不是「还没配完」
 * ⇒ 单独一个文字动作清空勾选，不塞进选项列表里当第一项（那会让多选语义变模糊）。</p>
 */
function WorkerOperationsPicker({
  options,
  value,
  onChange,
}: {
  options: WorkerOperationOption[]
  value: string[]
  onChange: (next: string[]) => void
}) {
  const toggle = (name: string) => onChange(
    value.includes(name) ? value.filter((n) => n !== name) : [...value, name],
  )

  return (
    <>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-sm font-medium text-neutral-700">工序（可多选）</span>
        <RowActionLink
          size="xs"
          data-testid="worker-operations-clear"
          onClick={() => onChange([])}
        >
          不设工序
        </RowActionLink>
      </div>
      {options.length === 0 ? (
        <p className="text-xs text-amber-700" data-testid="worker-operations-empty">
          工序库还没有可用工序 —— 先到「企业基础设置 → 工序单价」建立工序，再回来绑定
          （出入库/仓库岗位不需要工序，可不设）。
        </p>
      ) : (
        <div className="space-y-1">
          {options.map((op) => (
            <label
              key={op.name}
              className="flex items-center gap-3 p-1.5 rounded hover:bg-neutral-50 cursor-pointer"
              data-testid={`worker-operation-option-${op.name}`}
            >
              <input
                type="checkbox"
                className="w-4 h-4"
                checked={value.includes(op.name)}
                onChange={() => toggle(op.name)}
              />
              <span className="text-sm text-neutral-800">{op.name}（{op.group}）</span>
              {op.variants > 1 ? (
                <span className="text-xs text-neutral-400">含 {op.variants} 个部位变体</span>
              ) : null}
            </label>
          ))}
        </div>
      )}
      <p className="text-xs text-neutral-400 mt-1.5">
        {value.length === 0
          ? '不设工序：出入库/仓库等岗位就是这种形态；生产工人留空则扫码后自己选工序。'
          : value.length === 1
            ? `只绑了一道：扫码后自动选中「${value[0]}」，工人屏不再出选择器。`
            : `绑了 ${value.length} 道：扫码后只在这几道里选；多道都有活时由工人在屏上选（系统不猜，避免计件记错人）。`}
      </p>
    </>
  )
}

/** 服务端拒绝理由的常驻明细面（issue #9823）：逐条列出「该删哪几项 / 哪一处不合法」。 */
function WorkerPagesErrorDetails({ testId, lines }: { testId: string; lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2"
    >
      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <ul className="space-y-1 list-disc pl-4">
        {lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
      </ul>
    </div>
  )
}

interface WorkerProfilesPanelProps {
  /** 是否持有 `employee:create`（无此权限 ⇒ 只读） */
  canWrite: boolean
}

export default function WorkerProfilesPanel({ canWrite }: WorkerProfilesPanelProps) {
  const [workers, setWorkers] = useState<WorkerProfile[]>([])
  const [loading, setLoading] = useState(false)
  /**
   * 列表读失败（与「还没有工人档案」**互斥**，issue #8063）。
   *
   * 改前 `loadWorkers` 失败只 `toastRequestError`（≈4s 消失），屏上留着共享表渲染的**静态**空态文案
   * ⇒ 商家看到的是「还没有工人档案」这个**事实性断言**，而真相是没读到（同 `/employees` 主列表 #6714 的形态）。
   */
  const [loadFailed, setLoadFailed] = useState(false)
  const [total, setTotal] = useState(0)
  const [current, setCurrent] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [keyword, setKeyword] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | EmployeeStatus>('')
  const [searchStatus, setSearchStatus] = useState<'' | EmployeeStatus>('')

  const [formOpen, setFormOpen] = useState(false)
  // 工人端菜单（issue #6788）：建号时默认**全勾** = 不限制（零回归）；少勾一个 ⇒ 收窄。
  // 工人端菜单（issue #6788）：`pages === null` = **未收窄** = 全勾（= 全部页面，零回归）。
  // 🔴 用 null 而不是 `menuPages.map(...)` 快照：目录还没拉回来时不会把「不限制」误判成空集
  // （空集在工人端会被读成「没读到权限 ⇒ 全开」，与「一页都不给」正好相反）。
  const [form, setForm] = useState<{
    workerNo: string
    name: string
    pin: string
    /** 绑定的逻辑工序集合（issue #9822）：[] = 不设工序（出入库/仓库等岗位；生产工人留空则扫码后自己选） */
    workerOperations: string[]
    /** 岗位（issue #8337）：'' = 不设岗位；选了 ⇒ 服务端按岗位带出默认菜单 */
    workerPosition: string
    pages: string[] | null
    /** 逐人开放的能力页键（issue #7162；与 `pages` 分开 ⇒ 默认集合的语义不受影响） */
    optional: string[]
  }>({ workerNo: '', name: '', pin: '', workerOperations: [], workerPosition: '', pages: null, optional: [] })
  const [creating, setCreating] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  /**
   * 工人端页面目录（键 + 人话名）—— 逐人收窄的**选项来源**（issue #6828）。
   *
   * 🔴 页面词表与名称都取**服务端**（`GET /api/admin/worker-pages`）⇒ 前端不维护第二份会漂的
   * 页面清单；读不到（如当前岗位没有生产域读码）⇒ 留空 = 这一节不显示（**不**自己编一份默认页集）。
   */
  const [menuPages, setMenuPages] = useState<{ key: string; label: string }[]>([])
  /** 岗位闭词表 + 默认菜单（issue #8337）：全部取服务端，前端不另抄一份映射。 */
  const [positionOptions, setPositionOptions] = useState<string[]>([])
  const [positionLabels, setPositionLabels] = useState<Record<string, string>>({})
  const [positionDefaults, setPositionDefaults] = useState<Record<string, string[]>>({})
  /** 默认页面键（未收窄时的勾选态；issue #7162：「未收窄」= 默认页，不含逐人开放的能力页）。 */
  const [defaultPageKeys, setDefaultPageKeys] = useState<string[]>([])
  /** 非默认、逐人开放的能力页（issue #7162：质检 —— 同时是服务端写准入）。 */
  const [optionalPages, setOptionalPages] = useState<{ key: string; label: string }[]>([])
  /** 建号被拒的逐条理由（issue #9823）：常驻在弹窗里，不是 4 秒 toast。 */
  const [createError, setCreateError] = useState<string[]>([])

  /**
   * 可绑定的**逻辑工序**目录（issue #7749）：选项来源 = 服务端
   * （`GET /api/admin/workers/operations`，人事域读码）—— 前端不维护第二份工序清单。
   * 读不到 / 为空 ⇒ 下拉只剩「不设工序」，并提示先去工序库建工序（不自己编选项）。
   */
  const [operationOptions, setOperationOptions] = useState<WorkerOperationOption[]>([])
  /**
   * 「编辑」弹窗（2026-12-17 用户裁定：行内 8 个动作 ⇒ **3 个**：编辑 / 重置 PIN / 停用）。
   *
   * 姓名、岗位、工序、工人端菜单（含「单独开放」质检 / 返工记录）四节同屏，
   * 与建号弹窗共用同一份分节渲染；保存时**只发真正改动过的那几节**。
   */
  const [editTarget, setEditTarget] = useState<WorkerProfile | null>(null)
  const [editName, setEditName] = useState('')
  const [editPosition, setEditPosition] = useState('')
  const [editOperations, setEditOperations] = useState<string[]>([])
  const [editPages, setEditPages] = useState<WorkerPagesValue>({ pages: null, optional: [] })
  const [savingEdit, setSavingEdit] = useState(false)
  /** 保存被拒的逐条理由（issue #9823 的明细面；建号 / 编辑各一份显示位）。 */
  const [editError, setEditError] = useState<string[]>([])

  // 重置 PIN（issue #6432）：弹窗两态 —— ① 输入 / 随机生成新 PIN ② 明文展示新 PIN（只显示这一次）
  const [pinTarget, setPinTarget] = useState<WorkerProfile | null>(null)
  const [pinInput, setPinInput] = useState('')
  const [newPin, setNewPin] = useState<string | null>(null)
  const [resettingPin, setResettingPin] = useState(false)

  const loadWorkers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await workerApi.listWorkers({
        page: current,
        size: pageSize,
        keyword: searchKeyword || undefined,
        status: searchStatus || undefined,
      })
      const data = res.data.data
      setWorkers(data?.items || [])
      setTotal(data?.total || 0)
      setLoadFailed(false)
    } catch (e) {
      // 读面失败**不清零**（保留上次成功值）、只标失败态 —— 故障 ≠「还没有工人档案」（issue #8063）
      setLoadFailed(true)
      toastRequestError(e, '加载工人档案失败')
    } finally {
      setLoading(false)
    }
  }, [current, pageSize, searchKeyword, searchStatus])

  useEffect(() => {
    loadWorkers()
  }, [loadWorkers])

  /** 拉工人端页面目录（只读）。失败 ⇒ 静默留空（这一节不显示，不影响建号主流程）。 */
  useEffect(() => {
    let alive = true
    workerPageCatalogApi.get()
      .then((res) => {
        const data = res.data?.data
        if (!alive || !data?.pages) return
        // 默认页 / 可选能力页都取服务端（issue #7162）：选择器只列默认页，
        // inspect 这类「逐人开放 + 服务端写准入」的页单独一栏，不与默认集合混在「全勾」里。
        const defaults = data.default_pages?.length ? data.default_pages : data.pages
        const optional = (data.optional_pages ?? []).filter((key) => data.pages.includes(key))
        setDefaultPageKeys(defaults)
        setOptionalPages(optional.map((key) => ({ key, label: data.labels?.[key] || key })))
        setMenuPages(
          data.pages
            .filter((key) => defaults.includes(key))
            .map((key) => ({ key, label: data.labels?.[key] || key })),
        )
        // 岗位 → 默认菜单（issue #8337）：下拉与「带出哪几项」的说明都取服务端（单一真值）
        setPositionOptions(data.positions ?? [])
        setPositionLabels(data.position_labels ?? {})
        setPositionDefaults(data.position_defaults ?? {})
      })
      .catch(() => { if (alive) setMenuPages([]) })
    return () => { alive = false }
  }, [])

  /** 拉「可绑定的逻辑工序」目录（只读）。失败 ⇒ 静默留空（下拉只剩「不设工序」，不影响建号主流程）。 */
  useEffect(() => {
    let alive = true
    workerApi.listWorkerOperations()
      .then((res) => {
        if (alive) setOperationOptions(res.data?.data?.operations ?? [])
      })
      .catch(() => { if (alive) setOperationOptions([]) })
    return () => { alive = false }
  }, [])

  const handleSearch = () => {
    setCurrent(1)
    setSearchKeyword(keyword)
    setSearchStatus(statusFilter)
  }

  const handleReset = () => {
    setKeyword('')
    setStatusFilter('')
    setCurrent(1)
    setSearchKeyword('')
    setSearchStatus('')
  }

  const handleOpenCreate = () => {
    // 默认**未收窄**（= 不限制，看全部页面）。存 null 而不是 menuPages 的快照 ⇒ 目录还没拉回来、
    // 或目录在弹窗打开后到达，都不会把「不限制」误判成「一页都没勾」。
    setForm({ workerNo: '', name: '', pin: '', workerOperations: [], workerPosition: '', pages: null, optional: [] })
    setCreateError([])
    setFormOpen(true)
  }

  /**
   * 这一位工人被收窄到哪几页（人话名）；`null` = **全部页面**。
   *
   * 🔴 空数组（`[]`）也按「全部页面」显示（issue #6828 复核发现显示与契约相反）：写面本就 422 拒空数组
   * （只能来自脏数据 / 直连 DB），而读面 `WorkerPages.effectiveFor` 对「归一后为空集」一律**回落全部页面**
   * （与 worker-h5 的 fail-open 同口径）⇒ 显示必须跟着读面口径走，否则商家看到「未开放任何页面」
   * 而工人实际看到全部四页。
   */
  const menuSummary = (record: WorkerProfile): string | null => {
    const assigned = record.workerPages
    if (assigned == null || assigned.length === 0) return null
    return assigned
      .map((key) => menuPages.find((p) => p.key === key)?.label
        || optionalPages.find((p) => p.key === key)?.label
        || key)
      .join('、')
  }

  /**
   * 表单 / 弹窗草稿 → `worker_pages`（issue #7162；2026-12-15 起**无项数上限**）。
   *
   * **默认页全选且没开能力页 ⇒ null**（未收窄，存量形态）；其余 ⇒ 全部选中（基础 + 能力页）。
   * 统一由 `lib/worker-pages` 算，不在这里再写一份。
   */
  const pagesPayload = (value: WorkerPagesValue): string[] | null =>
    pagesPayloadOf(value, defaultPageKeys)

  /** 全部页面键 → 商家面名称（拒绝理由里出现页面键时翻成人话，名称仍取服务端目录）。 */
  const pageLabels = Object.fromEntries(
    [...menuPages, ...optionalPages].map((page) => [page.key, page.label]),
  )

  /** 建号：工号（租户内唯一）+ 姓名 + PIN + 工人端菜单。冲突由服务端 409 明确拒绝，页面**不**替它改写文案。 */
  const handleCreate = async () => {
    if (!form.workerNo.trim()) { toast.error('请输入工号'); return }
    if (!form.name.trim()) { toast.error('请输入工人姓名'); return }
    // 与后端同一条形态判据：工人端 PIN 输入框是数字键盘（inputmode=numeric）⇒ 含字母的 PIN 打不出来
    if (!/^\d{4,12}$/.test(form.pin.trim())) { toast.error('PIN 必须是 4~12 位数字'); return }
    // 与后端同一条写入判据（422 是兜底，不是第一次告知）：空集在工人端会被读成「没读到权限 ⇒ 全开」
    if (form.pages !== null && form.pages.length === 0) {
      toast.error('至少要留一个页面；要让这位工人不干活，请用「停用」')
      return
    }

    setCreating(true)
    setCreateError([])
    try {
      await workerApi.createWorker({
        workerNo: form.workerNo.trim(),
        name: form.name.trim(),
        pin: form.pin.trim(),
        // null（未收窄）或全勾 ⇒ 发 null = 不限制；只勾了一部分 ⇒ 发那一部分
        workerPages: pagesPayload(form),
        // 绑定工序集合（issue #9822）：空数组 = 不设工序（扫码后自己选工序的旧行为）
        workerOperations: form.workerOperations,
        // 岗位（issue #8337）：空 = 不设岗位；选了 ⇒ 服务端按岗位带出默认菜单
        // （`workerPages` 仍传 null 表示「不逐人微调」，由岗位决定）
        workerPosition: form.workerPosition || null,
      })
      toast.success('工人档案已创建，请把工号与 PIN 告知本人')
      setFormOpen(false)
      setForm({ workerNo: '', name: '', pin: '', workerOperations: [], workerPosition: '', pages: null, optional: [] })
      loadWorkers()
    } catch (e) {
      // 失败**不关弹窗**：工号冲突是可修正的错误；文案由拦截器统一展示服务端原文（UI-024 去重口径）。
      // 🔴 422 的逐条理由（`error.details`）额外常驻在弹窗里（issue #9823）——
      // 「页面键不合法 / 重复」这类信息只在 4 秒 toast 里闪过，商家根本看不出该改哪一项。
      setCreateError(workerPageErrorDetails(e, pageLabels))
      toastRequestError(e, '创建工人档案失败')
    } finally {
      setCreating(false)
    }
  }

  const handleToggleStatus = async (worker: WorkerProfile) => {
    if (togglingId !== null) return
    const newStatus: EmployeeStatus = worker.status === 'active' ? 'disabled' : 'active'
    setTogglingId(worker.id)
    try {
      await workerApi.setWorkerStatus(worker.id, newStatus)
      toast.success(newStatus === 'active' ? '已启用' : '已停用（该工人不能再登录工人端）')
      loadWorkers()
    } catch (e) {
      toastRequestError(e, '操作失败')
    } finally {
      setTogglingId(null)
    }
  }

  /**
   * 一位工人绑定的工序集合（兼容期旧响应只有单值 `workerOperation` ⇒ 读成单元素集合）。
   *
   * 列表「工序」列、编辑弹窗初值、保存前的差异比较都走这一处（三处各写一遍必然漂）。
   */
  const operationsOf = (worker: WorkerProfile): string[] =>
    worker.workerOperations?.length
      ? worker.workerOperations
      : worker.workerOperation ? [worker.workerOperation] : []

  /**
   * 页面集合的**语义**比较：`null` / 空集都是「未收窄」，顺序不算改动（端点写的是整集）。
   *
   * 用途 = 「只发改动过的那几节」：没改就不发，免得把「没改」也记进审计。
   */
  const samePageSet = (a: string[] | null, b: string[] | null | undefined): boolean => {
    const norm = (v: string[] | null | undefined) =>
      v == null || v.length === 0 ? '' : [...v].sort().join('\u0000')
    return norm(a) === norm(b)
  }

  /**
   * 打开「编辑」弹窗（2026-12-17 用户裁定：行内 8 个动作 ⇒ 3 个）。
   *
   * 初值一律取**该档案当前值**（不是建号那套全勾）—— 同 #7804 的教训：
   * 两套勾选逻辑必然一处收窄、一处全勾。`null` 与空数组都读作「未收窄」（与读面 fail-open 同口径）。
   */
  const handleOpenEdit = (worker: WorkerProfile) => {
    const assigned = worker.workerPages
    setEditTarget(worker)
    setEditName(worker.name ?? '')
    setEditPosition(worker.workerPosition ?? '')
    setEditOperations(operationsOf(worker))
    setEditPages(assigned == null || assigned.length === 0
      ? { pages: null, optional: [] }
      : {
          pages: menuPages.filter((p) => assigned.includes(p.key)).map((p) => p.key),
          optional: optionalPages.filter((p) => assigned.includes(p.key)).map((p) => p.key),
        })
    setEditError([])
  }

  /**
   * 保存「编辑」：**只发真正改动过的那几节**（四条写路径各有一个端点 ⇒ 不动就不发）。
   *
   * 顺序 = 姓名 → 岗位 → 工序 → 菜单：岗位保存会让服务端**按岗位重带默认菜单**
   * ⇒ 菜单放最后写，商家在弹窗里勾过的菜单才不会被岗位带出的值盖掉。
   *
   * 空页面集**就地拦住**（与建号同一条产品口径）；被服务端拒 ⇒ 逐条明细常驻弹窗（issue #9823），
   * 不关窗、不丢草稿 —— 但**回读列表**（前面几节可能已经写进去了，列表必须回到服务端真值）。
   */
  const handleSaveEdit = async () => {
    if (!editTarget) return
    const target = editTarget
    if (editPages.pages !== null && editPages.pages.length === 0) {
      toast.error('至少要留一个页面；要让这位工人不干活，请用「停用」')
      return
    }

    setSavingEdit(true)
    setEditError([])
    try {
      const name = editName.trim()
      if (name !== (target.name ?? '')) await updateWorkerName(target.id, name)

      const position = editPosition.trim()
      if (position !== (target.workerPosition ?? '')) {
        await workerApi.updateWorkerPosition(target.id, position || null)
      }

      const beforeOperations = operationsOf(target)
      if (editOperations.length !== beforeOperations.length
        || editOperations.some((v, i) => v !== beforeOperations[i])) {
        await workerApi.updateWorkerOperation(
          target.id, editOperations.length ? editOperations : null)
      }

      const nextPages = pagesPayload(editPages)
      if (!samePageSet(nextPages, target.workerPages)) {
        await workerApi.updateWorkerPages(target.id, nextPages)
      }

      toast.success('已保存')
      setEditTarget(null)
      loadWorkers()
    } catch (e) {
      setEditError(workerPageErrorDetails(e, pageLabels))
      toastRequestError(e, '保存工人档案失败')
      loadWorkers()
    } finally {
      setSavingEdit(false)
    }
  }

  /**
   * 重置 PIN（issue #6432）：原 PIN 是 BCrypt 哈希、**读不出来** ⇒ 唯一出口 = 设新值并当场展示。
   * pin 留空 ⇒ 交给服务端随机生成 6 位（页面不自己造一套 PIN 规则，形态校验仍以服务端为准）。
   */
  const handleOpenResetPin = (worker: WorkerProfile) => {
    setPinTarget(worker)
    setPinInput('')
    setNewPin(null)
  }

  const handleResetPin = async () => {
    if (!pinTarget) return
    const pin = pinInput.trim()
    if (pin && !/^\d{4,12}$/.test(pin)) { toast.error('PIN 必须是 4~12 位数字'); return }

    setResettingPin(true)
    try {
      const res = await workerApi.resetWorkerPin(pinTarget.id, pin || undefined)
      setNewPin(res.data.data?.pin ?? '')
    } catch (e) {
      // 失败**不关弹窗**、不展示任何 PIN：管理员可改值重试（文案由拦截器统一展示服务端原文，UI-024）
      toastRequestError(e, '重置 PIN 失败')
    } finally {
      setResettingPin(false)
    }
  }

  const columns: TableColumn<WorkerProfile>[] = [
    {
      key: 'workerNo',
      title: '工号',
      width: '140px',
      render: (record) => (
        <span className="font-medium text-neutral-900">{record.workerNo}</span>
      ),
    },
    { key: 'name', title: '姓名', width: '120px', dataIndex: 'name' },
    {
      key: 'workerOperations',
      title: '工序',
      width: '160px',
      render: (record) => {
        // 多道（issue #9822）：按管理员勾选顺序显示「韩褶 / 打孔」；空 = 「-」
        // （`workerOperation` 是兼容期单值字段：恰好 1 道时服务端仍会下发）
        const names = operationsOf(record)
        return names.length > 0
          ? <span className="text-sm text-neutral-800" data-testid={`worker-operation-${record.id}`}>{names.join(' / ')}</span>
          : <span className="text-sm text-neutral-500" data-testid={`worker-operation-${record.id}`} title="出入库/仓库等岗位本来就没有工序">-</span>
      },
    },
    {
      key: 'workerPages',
      title: '工人端菜单',
      render: (record) => {
        const summary = menuSummary(record)
        if (summary === null) {
          // 未设收窄 = 默认页面（不是「全部能力」：质检页逐人开，issue #7162）
          return <span className="text-sm text-neutral-500" data-testid={`worker-menu-${record.id}`}>默认页面</span>
        }
        return (
          <span className="text-sm text-neutral-700" data-testid={`worker-menu-${record.id}`}>
            {summary}
          </span>
        )
      },
    },
    {
      key: 'status',
      title: '状态',
      width: '100px',
      render: (record) => (
        <Badge variant={record.status === 'active' ? 'success' : 'info'}>
          {record.status === 'active' ? '启用' : '停用'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      title: '操作',
      // 行内动作（2026-12-17 用户裁定：8 个 ⇒ **3 个**：编辑 / 重置 PIN / 停用）。
      // 平铺口径不变（2026-11-09 裁定：不收进「⋯」）—— 减的是动作数量，不是折叠。
      width: '200px',
      render: (record) => (
        <div
          className="flex items-center gap-2 whitespace-nowrap"
          data-testid={`worker-actions-${record.id}`}
        >
          <Button
            variant="ghost"
            size="sm"
            disabled={!canWrite}
            data-testid={`worker-edit-${record.id}`}
            onClick={() => handleOpenEdit(record)}
          >
            编辑
          </Button>
          <RowActionLink
            size="xs"
            disabled={!canWrite}
            data-testid={`worker-reset-pin-${record.id}`}
            onClick={() => handleOpenResetPin(record)}
          >
            重置 PIN
          </RowActionLink>
          <RowActionLink
            size="xs"
            disabled={!canWrite || togglingId === record.id}
            data-testid={`worker-toggle-status-${record.id}`}
            onClick={() => void handleToggleStatus(record)}
          >
            {record.status === 'active' ? '停用' : '启用'}
          </RowActionLink>
        </div>
      ),
    },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between mb-4">
        <p className="text-sm text-neutral-500">
          工人用工号 + PIN 登录工人端扫码报工，不进入管理后台；绑一道工序 = 扫码直接报那一道，
          绑多道 = 扫码后只在这几道里选（系统不猜，避免计件记错人）。
          出入库 / 仓库岗位不需要工序，不设即可（用工人端的入库 / 出库功能）。
        </p>
        {canWrite ? (
          <Button onClick={handleOpenCreate}>
            <Plus className="w-4 h-4 mr-1.5" />
            新建工人档案
          </Button>
        ) : (
          <span className="text-xs text-neutral-400">只读</span>
        )}
      </div>

      <div className="shrink-0 bg-neutral-50 p-4 rounded-lg mb-4" data-testid="worker-search-area">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[200px]">
            <Input
              label="工号/姓名"
              placeholder="输入工号或姓名搜索"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            />
          </div>
          <div className="min-w-[140px]">
            <Select
              label="状态"
              options={[
                { value: '', label: '全部状态' },
                { value: 'active', label: '启用' },
                { value: 'disabled', label: '停用' },
              ]}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as EmployeeStatus | '')}
            />
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="secondary" size="sm" onClick={handleReset}>
              重置
            </Button>
            <Button size="sm" onClick={handleSearch}>
              <Search className="w-4 h-4 mr-1.5" />
              查询
            </Button>
          </div>
        </div>
      </div>

      {/* 🔴 issue #8063：读失败 ⇒ 常驻失败面 + 真重发（与「还没有工人档案」**互斥**） */}
      {loadFailed && (
        <div className="shrink-0">
          <ListLoadError
            testId="worker-profiles-load-failed"
            message="工人档案加载失败 —— 不是没有工人，是没读到。请检查网络后重试"
            onRetry={() => void loadWorkers()}
            retrying={loading}
          />
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col bg-white rounded-lg border border-neutral-200 shadow-card">
        <Table<WorkerProfile>
          columns={columns}
          dataSource={workers}
          loading={loading}
          rowKey="id"
          fill
          stickyHeader
          testId="worker-profiles-table-scroll"
          /* 🔴 issue #8063：失败时表体**不得**印空态文案（那是「没有工人」的事实性断言）——
             说清失败原因的是上面那个常驻失败面；读成功才印这句。 */
          emptyText={
            loadFailed
              ? ''
              : '还没有工人档案：点右上角「新建工人档案」录入工号与 PIN 即可'
          }
        />
        <Pagination
          current={current}
          pageSize={pageSize}
          total={total}
          onChange={setCurrent}
          onPageSizeChange={(size) => { setPageSize(size); setCurrent(1) }}
        />
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title="新建工人档案"
        width={520}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={creating}>
              取消
            </Button>
            <Button onClick={handleCreate} loading={creating}>
              创建
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="工号 *"
            placeholder="工人工牌上的工号，如 W-1002"
            value={form.workerNo}
            onChange={(e) => setForm({ ...form, workerNo: e.target.value })}
          />
          <Input
            label="姓名 *"
            placeholder="工人姓名，如 李四"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            label="PIN *"
            type="password"
            inputMode="numeric"
            placeholder="4~12 位数字，工人登录工人端时输入"
            value={form.pin}
            onChange={(e) => setForm({ ...form, pin: e.target.value })}
          />
          <p className="text-xs text-neutral-400">
            工号在您的企业内不能重复；PIN 请当面告知工人（工人端用「工号 + PIN」登录扫工牌报工）。
            工人不会进入管理后台，也拿不到任何菜单权限。
          </p>

          {/* 岗位（issue #8337）：菜单**以岗位为源** —— 选岗位即带出默认菜单（默认值，可再微调） */}
          {positionOptions.length > 0 && (
            <div className="pt-3 border-t border-neutral-100" data-testid="worker-position-picker">
              <Select
                label="岗位"
                data-testid="worker-position-select"
                options={[
                  { value: '', label: '不设岗位（菜单按下面逐人勾选）' },
                  ...positionOptions.map((pos) => ({
                    value: pos,
                    label: displayEnum(positionLabels, pos),
                  })),
                ]}
                value={form.workerPosition}
                onChange={(e) => {
                  const next = e.target.value
                  // 选岗位 ⇒ 预览按岗位带出的菜单（仍可再改；保存由服务端按岗位带出）
                  const derived = positionDefaults[next]
                  setForm({
                    ...form,
                    workerPosition: next,
                    pages: derived ? derived : form.pages,
                    optional: derived ? [] : form.optional,
                  })
                }}
              />
              <p className="text-xs text-neutral-400 mt-1.5">
                {form.workerPosition && positionDefaults[form.workerPosition]
                  ? `该岗位默认菜单：${positionDefaults[form.workerPosition]
                      .map((key) => menuPages.find((p) => p.key === key)?.label || key)
                      .join(' + ')}（默认菜单，可再微调）`
                  : '按岗位带出默认菜单（裁剪 / 车位 / 仓管 / 发货）；不设岗位则按下面逐人勾选。'}
              </p>
            </div>
          )}

          {/* 绑定工序（issue #9822）：可多选；不绑 = 扫码后自己选（旧行为） */}
          <div className="pt-3 border-t border-neutral-100" data-testid="worker-operation-picker">
            <WorkerOperationsPicker
              options={operationOptions}
              value={form.workerOperations}
              onChange={(next) => setForm({ ...form, workerOperations: next })}
            />
          </div>

          {menuPages.length > 0 && (
            <div className="pt-3 border-t border-neutral-100" data-testid="worker-pages-picker">
              <WorkerPagesPicker
                menuPages={menuPages}
                optionalPages={optionalPages}
                defaultPageKeys={defaultPageKeys}
                value={form}
                onChange={(next) => setForm({ ...form, ...next })}
              />
            </div>
          )}

          {/* 建号被拒的逐条理由（issue #9823）：常驻弹窗，商家照着就能改；不关窗、不丢已填内容 */}
          <WorkerPagesErrorDetails testId="worker-create-error-details" lines={createError} />
        </div>
      </Modal>

      {/* 「编辑」弹窗（2026-12-17 用户裁定：行内 8 个动作 ⇒ 3 个）—— 姓名 / 岗位 / 工序 / 菜单四节同屏 */}
      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title="编辑工人档案"
        width={560}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditTarget(null)} disabled={savingEdit}>
              取消
            </Button>
            <Button onClick={handleSaveEdit} loading={savingEdit}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-4" data-testid="worker-edit-modal">
          <p className="text-sm text-neutral-600">
            工号：
            <span className="font-medium text-neutral-900">{editTarget?.workerNo}</span>
          </p>
          <Input
            label="姓名"
            data-testid="worker-edit-name"
            placeholder="工人姓名"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />
          <p className="text-xs text-neutral-400">
            只改显示名；已生成的报工 / 计件单里记的是当时那个姓名，不会跟着改。
          </p>

          {positionOptions.length > 0 && (
            <div className="pt-3 border-t border-neutral-100">
              <Select
                label="岗位"
                data-testid="worker-edit-position-select"
                options={[
                  { value: '', label: '不设岗位（菜单按下面逐人勾选）' },
                  ...positionOptions.map((pos) => ({
                    value: pos,
                    label: displayEnum(positionLabels, pos),
                  })),
                ]}
                value={editPosition}
                onChange={(e) => setEditPosition(e.target.value)}
              />
              <p className="text-xs text-neutral-400 mt-1.5">
                {editPosition && positionDefaults[editPosition]
                  ? `保存后按该岗位带出默认菜单：${positionDefaults[editPosition]
                      .map((key) => menuPages.find((p) => p.key === key)?.label || key)
                      .join(' + ')}（下面勾过的菜单以勾选为准）`
                  : '岗位决定默认菜单（裁剪 / 车位 / 仓管 / 发货）；清空 = 菜单回到全部页面。'}
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-neutral-100">
            <WorkerOperationsPicker
              options={operationOptions}
              value={editOperations}
              onChange={setEditOperations}
            />
          </div>

          {menuPages.length > 0 && (
            <div className="pt-3 border-t border-neutral-100">
              <WorkerPagesPicker
                menuPages={menuPages}
                optionalPages={optionalPages}
                defaultPageKeys={defaultPageKeys}
                value={editPages}
                onChange={setEditPages}
              />
            </div>
          )}

          {/* 保存被拒的逐条理由（issue #9823）：不关窗、不丢草稿 */}
          <WorkerPagesErrorDetails testId="worker-edit-error-details" lines={editError} />
        </div>
      </Modal>

      <Modal
        open={pinTarget !== null}
        onClose={() => setPinTarget(null)}
        title={newPin === null ? '重置工人 PIN' : '新 PIN（只显示这一次）'}
        width={520}
        footer={
          newPin === null ? (
            <>
              <Button variant="secondary" onClick={() => setPinTarget(null)} disabled={resettingPin}>
                取消
              </Button>
              <Button onClick={handleResetPin} loading={resettingPin}>
                确认重置
              </Button>
            </>
          ) : (
            <Button onClick={() => setPinTarget(null)}>完成</Button>
          )
        }
      >
        {newPin === null ? (
          <div className="space-y-4">
            <p className="text-sm text-neutral-600">
              工人：
              <span className="font-medium text-neutral-900">
                {pinTarget?.workerNo} {pinTarget?.name}
              </span>
            </p>
            <Input
              label="新 PIN"
              inputMode="numeric"
              placeholder="4~12 位数字；留空则由系统随机生成 6 位"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
            />
            <p className="text-xs text-neutral-400">
              系统只保存不可逆的加密结果，原 PIN 无法查看 ⇒ 工人忘记时只能重置为新值。
              重置后旧 PIN 立即失效，请当面告知本人。
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="bg-neutral-50 rounded-lg p-4 text-center" data-testid="worker-new-pin">
              <div className="text-xs text-neutral-500 mb-1">新 PIN</div>
              <div className="text-2xl font-semibold tracking-[0.3em] text-neutral-900">{newPin}</div>
            </div>
            <p className="text-xs text-neutral-500">
              关掉本窗口后就查不到了 —— 请立刻告知工人，让他用工号 + 这个 PIN 在工人端登录一次确认可用。
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}
