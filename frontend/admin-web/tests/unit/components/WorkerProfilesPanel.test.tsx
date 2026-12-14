// @vitest-environment jsdom
// case_ids: PG-072, PG-096, HR-001, HR-002, UI-024, UI-091, UI-121
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'

/**
 * 工人档案面板（issue #4869）：**首个工人怎么建出来** + 工人与员工必须一眼分得清。
 *
 * 改前形态（红证形态）：`frontend/admin-web` 全仓零命中「工人档案」/`/api/admin/workers`
 * ⇒ 本测试引用的 `@/components/employees/WorkerProfilesPanel` **不存在**（导入即红）；
 * 且员工管理页里**没有任何入口**能设 `users.worker_no` ⇒ 真实部署里第一个工人都建不出来。
 *
 * 判据（逐条对应验收标准 1 / 4）：
 *   ① 列表**只**列工人档案（工号 / 姓名 / 状态），且页面显式说明工人不等同员工；
 *   ② 建号 = 工号 + 姓名 + PIN 三项，调的是新端点 `/api/admin/workers`（不是 `POST /api/admin/users`）；
 *   ③ 无 `employee:create` ⇒ 建号入口不出现（权限码复用员工域，不新增权限码）；
 *   ④ 建号失败 ⇒ 弹窗**不关**、列表**不假装刷新**（失败不得冒充成功）；错误提示走统一去重链
 *      （UI-024：拦截器已提示具体错误 ⇒ 页面不再叠加通用 toast）。
 *
 * issue #6788 追加判据（工人端菜单权限；单层口径 issue #6828）：
 *   ⑥ 选项逐值 = 服务端**页面目录**（`GET /api/admin/worker-pages`）—— 页键与人话名都由服务端给，
 *      前端不自己编一份清单；
 *   ⑦ 默认**全勾** ⇒ 建号请求发 `workerPages: null`（= 不限制，零回归）；只勾一页 ⇒ 发那一页（**收窄**）；
 *   ⑧ 列表列出每位工人的菜单口径：未收窄 ⇒「全部页面」；收窄 ⇒ 逐个人话名。
 */

const mockListWorkers = vi.fn()
const mockCreateWorker = vi.fn()
const mockSetWorkerStatus = vi.fn()
const mockResetWorkerPin = vi.fn()
const mockGetWorkerPageCatalog = vi.fn()
const mockUpdateWorkerPages = vi.fn()
const mockListWorkerOperations = vi.fn()
const mockUpdateWorkerOperation = vi.fn()
const mockUpdateWorkerPosition = vi.fn()

vi.mock('@/lib/api', () => ({
  workerApi: {
    listWorkers: (...a: unknown[]) => mockListWorkers(...a),
    createWorker: (...a: unknown[]) => mockCreateWorker(...a),
    setWorkerStatus: (...a: unknown[]) => mockSetWorkerStatus(...a),
    resetWorkerPin: (...a: unknown[]) => mockResetWorkerPin(...a),
    updateWorkerPages: (...a: unknown[]) => mockUpdateWorkerPages(...a),
    listWorkerOperations: (...a: unknown[]) => mockListWorkerOperations(...a),
    updateWorkerOperation: (...a: unknown[]) => mockUpdateWorkerOperation(...a),
    updateWorkerPosition: (...a: unknown[]) => mockUpdateWorkerPosition(...a),
  },
  workerPageCatalogApi: {
    get: (...a: unknown[]) => mockGetWorkerPageCatalog(...a),
  },
}))

import WorkerProfilesPanel, { OPTIONAL_PAGE_HINTS } from '@/components/employees/WorkerProfilesPanel'
import { markErrorToastShown } from '@/lib/api-error'

const okPage = (items: unknown[]) => ({ data: { data: { items, total: items.length } } })

/**
 * 工人端页面目录（读面形状：pages + default_pages + optional_pages + labels；
 * issue #6828 建立，issue #7162 追加后两键）。
 *
 * `inspect`（质检）在闭词表里但**不在默认集合** ⇒ 单独一栏逐人开；
 * 写准入在服务端（`/api/worker/quality/**`）。
 */
const catalog = () => ({
  data: {
    data: {
      pages: ['report', 'order', 'cut_calc', 'shipment', 'inspect'],
      default_pages: ['report', 'order', 'cut_calc', 'shipment'],
      optional_pages: ['inspect'],
      labels: { report: '报工', order: '订单', cut_calc: '裁高计算器', shipment: '发货', inspect: '质检' },
    },
  },
})

/**
 * 真实的工人端目录形状（issue #9823）：9 项默认页 + 2 项逐人能力页 + 上限 3。
 *
 * 与 `catalog()` 的四页简化版分开：四页版继续覆盖「目录没下发上限字段时按后端同值兜底」，
 * 这份覆盖线上完整默认集（默认集 9 项 × 上限 3 项的冲突只有在这里才复现得出来）。
 */
const fullCatalog = () => ({
  data: {
    data: {
      pages: ['report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock',
        'inbound', 'reprint', 'inspect', 'rework'],
      default_pages: ['report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock',
        'inbound', 'reprint'],
      optional_pages: ['inspect', 'rework'],
      labels: {
        report: '报工', piecework: '计件工资报表', order: '订单', cut_calc: '裁高计算器',
        shipment: '拍照发货', to_ship: '待出库单', stock: '库存修正', inbound: '拍照入库',
        reprint: '补打入库标签', inspect: '质检', rework: '返工记录',
      },
      positions: ['裁剪', '车位', '仓管', '发货'],
      position_labels: { 裁剪: '裁剪：报工 + 计件工资报表' },
      position_defaults: { 裁剪: ['report', 'piecework'], 仓管: ['inbound', 'reprint', 'stock'] },
      max_pages_per_worker: 3,
    },
  },
})

const worker = (over: Record<string, unknown> = {}) => ({
  id: 'w-1',
  workerNo: 'W-1001',
  name: '张三',
  status: 'active',
  createdAt: '2026-09-26T10:00:00+08:00',
  ...over,
})

/** 等某工人档案行的动作面渲染（2026-11-09 用户裁定：动作全部平铺，不再有 ⋯ 菜单） */
async function actionsOf(id: string) {
  return screen.findByTestId(`worker-actions-${id}`)
}

describe('WorkerProfilesPanel（issue #4869）', () => {
  beforeEach(() => {
    mockListWorkers.mockReset()
    mockCreateWorker.mockReset()
    mockUpdateWorkerPosition.mockReset()
    mockSetWorkerStatus.mockReset()
    mockResetWorkerPin.mockReset()
    mockGetWorkerPageCatalog.mockReset()
    mockUpdateWorkerPages.mockReset()
    mockListWorkerOperations.mockReset()
    mockUpdateWorkerOperation.mockReset()
    ;(toast.error as ReturnType<typeof vi.fn>).mockClear()
    mockListWorkers.mockResolvedValue(okPage([worker()]))
    // 缺省：企业四页全开（逐人菜单的选项来源）
    mockGetWorkerPageCatalog.mockResolvedValue(catalog())
    // 可绑定的逻辑工序（issue #7749）：下拉的选项来源 = 服务端目录
    mockListWorkerOperations.mockResolvedValue({
      data: { data: { total: 1, operations: [{ name: '韩褶', group: '车位', variants: 2 }] } },
    })
  })

  it('① 列表列出工人档案：工号 / 姓名 / 状态', async () => {
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByText('W-1001')).toBeInTheDocument()
    expect(screen.getByText('张三')).toBeInTheDocument()
    expect(mockListWorkers).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, size: 10 })
    )
  })

  it('① 工人与员工分得清：页面显式说明工人不进管理后台', async () => {
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByText(/不进入管理后台/)).toBeInTheDocument()
    expect(screen.getByText(/工号 \+ PIN/)).toBeInTheDocument()
  })

  it('② 建号：工号 + 姓名 + PIN ⇒ 调新端点封装（不是员工创建接口）', async () => {
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-2', workerNo: 'W-1002', name: '李四' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1002' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '李四' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '135791' } })
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      // 默认全勾 = 不限制 ⇒ 这一格发 null（收窄是**减**，默认不减任何东西）
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1002', name: '李四', pin: '135791', workerPages: null,
        // 没选工序 = 不绑定（扫码后自己选工序的旧行为）
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
    // 建号成功后回到列表并刷新（新工人必须立刻可见，否则管理员会重复建号）
    await waitFor(() => expect(mockListWorkers).toHaveBeenCalledTimes(2))
  })

  it('③ 无 employee:create ⇒ 不出现建号入口，只读提示可见', async () => {
    render(<WorkerProfilesPanel canWrite={false} />)

    await screen.findByText('W-1001')
    expect(screen.queryByText('新建工人档案')).not.toBeInTheDocument()
    expect(screen.getByText(/只读/)).toBeInTheDocument()
  })

  it('④ 工号冲突（服务端 409）⇒ 弹窗不关、列表不假装刷新、不叠加通用错误 toast', async () => {
    const conflict = new Error('工号已被占用：W-1001（本企业内工号必须唯一）')
    // 拦截器已弹具体错误（request.ts 的口径）⇒ 页面 catch 走 toastRequestError，不得再弹通用文案
    markErrorToastShown(conflict)
    mockCreateWorker.mockRejectedValue(conflict)

    render(<WorkerProfilesPanel canWrite />)
    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1001' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '王五' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => expect(mockCreateWorker).toHaveBeenCalledTimes(1))
    // 弹窗仍在（管理员可直接改工号重试 —— 工号冲突是**可修正**的错误）
    expect(screen.getByDisplayValue('W-1001')).toBeInTheDocument()
    // 没有假装成功：列表没有因为失败而刷新
    expect(mockListWorkers).toHaveBeenCalledTimes(1)
    // UI-024：拦截器已提示具体错误，页面不再叠加通用 toast
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('⑤ 重置 PIN（留空 ⇒ 服务端随机）：结果面板显示**服务端返回的新 PIN** + 「只显示这一次」提醒', async () => {
    mockResetWorkerPin.mockResolvedValue({ data: { data: { pin: '654321' } } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-1')
    fireEvent.click(await screen.findByTestId('worker-reset-pin-w-1'))
    fireEvent.click(screen.getByText('确认重置'))

    await waitFor(() => expect(mockResetWorkerPin).toHaveBeenCalledWith('w-1', undefined))
    expect(await screen.findByTestId('worker-new-pin')).toBeInTheDocument()
    expect(screen.getByText('654321')).toBeInTheDocument()
    // 明文**只在这里出现一次**（关掉即查不到）—— 页面必须把这一点说清，否则管理员会以为以后还能看
    expect(screen.getByText(/关掉本窗口后就查不到了/)).toBeInTheDocument()
  })

  it('⑤ 手输新 PIN ⇒ 原样透传（页面只做形态拦阻，形态真值仍以服务端为准）', async () => {
    mockResetWorkerPin.mockResolvedValue({ data: { data: { pin: '135791' } } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-1')
    fireEvent.click(await screen.findByTestId('worker-reset-pin-w-1'))
    fireEvent.change(screen.getByPlaceholderText(/留空则由系统随机生成/), { target: { value: '135791' } })
    fireEvent.click(screen.getByText('确认重置'))

    await waitFor(() => expect(mockResetWorkerPin).toHaveBeenCalledWith('w-1', '135791'))
    expect(await screen.findByText('135791')).toBeInTheDocument()
  })

  it('⑤ 无 employee:create ⇒ 重置 PIN 入口不可用（与建号同档写权限；只读角色点不动）', async () => {
    render(<WorkerProfilesPanel canWrite={false} />)

    await actionsOf('w-1')
    const resetBtn = await screen.findByTestId('worker-reset-pin-w-1')
    expect(resetBtn).toBeDisabled()
    fireEvent.click(resetBtn)
    expect(mockResetWorkerPin).not.toHaveBeenCalled()
  })

  it('⑤ 重置失败 ⇒ 弹窗不关、**不显示任何 PIN**（失败不得冒充成功）且不叠加通用 toast', async () => {
    const notFound = new Error('工人档案不存在')
    markErrorToastShown(notFound)
    mockResetWorkerPin.mockRejectedValue(notFound)

    render(<WorkerProfilesPanel canWrite />)
    await actionsOf('w-1')
    fireEvent.click(await screen.findByTestId('worker-reset-pin-w-1'))
    fireEvent.click(screen.getByText('确认重置'))

    await waitFor(() => expect(mockResetWorkerPin).toHaveBeenCalledTimes(1))
    // 弹窗仍在（可改值重试），且没有伪造一个「新 PIN」出来
    expect(screen.getByText('确认重置')).toBeInTheDocument()
    expect(screen.queryByTestId('worker-new-pin')).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  // ════════════════════════════════════════════════════════════════════════════
  // ⑥⑦⑧ 工人端菜单权限（issue #6788；用户 2026-10-13 逐字「工人档案上也应该设置 h5 工人端的
  //      菜单权限，这样让不同岗位的工人只关注他自己有权限的功能了」）
  // ════════════════════════════════════════════════════════════════════════════

  it('⑥ 选项逐值 = 服务端页面目录（页键与人话名都由服务端给，前端不自己编一份）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(catalog())
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))

    // 目录给的是闭词表全部页 ⇒ 四个选项一个不少、一个不多
    for (const key of ['report', 'order', 'cut_calc', 'shipment']) {
      expect(await screen.findByTestId(`worker-page-option-${key}`)).toBeInTheDocument()
    }
    // 每个选项只有**一份**人话名（服务端给的 label，不另写一套）
    expect(screen.getAllByText('报工')).toHaveLength(1)
  })

  it('⑦ 只勾一页 ⇒ 建号请求带 workerPages=[那一页]（收窄；不同岗位的工人只看自己有份的功能）', async () => {
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-3', workerNo: 'W-1003' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1003' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '赵六' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    // 默认全勾 ⇒ 先取消三个，只留「裁高计算器」
    fireEvent.click(await screen.findByTestId('worker-page-option-report'))
    fireEvent.click(screen.getByTestId('worker-page-option-order'))
    fireEvent.click(screen.getByTestId('worker-page-option-shipment'))
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1003', name: '赵六', pin: '246810', workerPages: ['cut_calc'],
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
  })

  it('⑦ 「全部页面」一键回全勾 ⇒ 又发 null（可回退，不会误收窄）', async () => {
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-4' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1004' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '钱七' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click(await screen.findByTestId('worker-page-option-report'))
    fireEvent.click(screen.getByTestId('worker-pages-select-all'))
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1004', name: '钱七', pin: '246810', workerPages: null,
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
  })

  it('⑧ 列表标出每位工人的菜单口径：未收窄 ⇒「全部页面」；收窄 ⇒ 逐个人话名', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-1', workerNo: 'W-1001', name: '张三' }),
      worker({ id: 'w-2', workerNo: 'W-1002', name: '李四', workerPages: ['cut_calc'] }),
      worker({ id: 'w-3', workerNo: 'W-1003', name: '王五', workerPages: [] }),
    ]))
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByTestId('worker-menu-w-1')).toHaveTextContent('默认页面')
    expect(screen.getByTestId('worker-menu-w-2')).toHaveTextContent('裁高计算器')
    // 🔴 空数组（历史脏数据）显示成「全部页面」—— 与**读面契约**一致（`WorkerPages.effectiveFor`
    // 对归一后为空集一律回落全部页面，issue #6828 复核发现旧的「未开放任何页面」与契约相反）
    expect(screen.getByTestId('worker-menu-w-3')).toHaveTextContent('默认页面')
  })

  it('⑩ 🔴 两个能力页各有自己的说明：「返工记录」不得复用质检那句（issue #7932）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue({
      data: {
        data: {
          pages: ['report', 'order', 'cut_calc', 'shipment', 'inspect', 'rework'],
          default_pages: ['report', 'order', 'cut_calc', 'shipment'],
          optional_pages: ['inspect', 'rework'],
          labels: {
            report: '报工',
            order: '订单',
            cut_calc: '裁高计算器',
            shipment: '发货',
            inspect: '质检',
            rework: '返工记录',
          },
        },
      },
    })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    const inspect = await screen.findByTestId('worker-page-optional-inspect')
    const rework = await screen.findByTestId('worker-page-optional-rework')
    // 两个键各自一句话，且**不是**同一句（改前共用硬编码的质检文案 ⇒ 本条红）
    expect(OPTIONAL_PAGE_HINTS.rework).not.toBe(OPTIONAL_PAGE_HINTS.inspect)
    expect(within(inspect).getByText(OPTIONAL_PAGE_HINTS.inspect)).toBeInTheDocument()
    expect(within(rework).getByText(OPTIONAL_PAGE_HINTS.rework)).toBeInTheDocument()
    // 返工记录那一格**不许**出现质检的说明（2026-10-27 用户截图里的错文案）
    expect(within(rework).queryByText(OPTIONAL_PAGE_HINTS.inspect)).not.toBeInTheDocument()
  })

  it('⑨ 🔴 质检是逐人开的能力页（issue #7162）：单独一栏、勾上后建号带 inspect；默认不勾', async () => {
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-6' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    // 质检**不在**默认菜单栏里（否则等于所有工人都被开了质检）
    expect(screen.queryByTestId('worker-page-option-inspect')).not.toBeInTheDocument()
    // 它单独一栏，默认未勾
    const option = await screen.findByTestId('worker-page-optional-inspect')
    expect(option).toBeInTheDocument()
    expect((option.querySelector('input') as HTMLInputElement).checked).toBe(false)

    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1006' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '质检员甲' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click(option.querySelector('input') as HTMLInputElement)
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1006',
        name: '质检员甲',
        pin: '246810',
        // 能力页也占上限（issue #9823）：4 项默认页先按目录页序收到 2 项，再并上质检 = 3 项。
        // 改前这里发 4 + 1 = 5 项（目录只有 4 页时）——线上 9 页 + 2 能力页 = 11 项必 422。
        workerPages: ['report', 'order', 'inspect'],
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
  })

  it('⑨ 已有工人：列表行上「开质检 / 关质检」⇒ 调页面收窄端点（默认页 + inspect / 还原 null）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-7', workerNo: 'W-1007', name: '质检员乙' }),
      worker({ id: 'w-8', workerNo: 'W-1008', name: '质检员丙', workerPages: ['report', 'inspect'] }),
    ]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    // 操作列数据格默认 nowrap（issue #7217）：行内动作面不得逐字竖排。
    // issue #8038 起动作收在 ⋯ 菜单里 ⇒ 量「动作面容器」（收起态菜单项不进 DOM）。
    expect((await screen.findByTestId('worker-actions-w-7')).className).toContain('whitespace-nowrap')

    // 默认（未收窄）⇒ 开质检：默认页先收到上限内的基础页（目录页序前 2 项）+ inspect = 3 项
    await actionsOf('w-7')
    fireEvent.click(await screen.findByTestId('worker-optional-inspect-w-7'))
    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-7', ['report', 'order', 'inspect'])
    })

    // 已开 ⇒ 关质检 = 回到收窄集（去掉 inspect）；上一行点的菜单已收起 ⇒ 重新点开
    await actionsOf('w-8')
    fireEvent.click(await screen.findByTestId('worker-optional-inspect-w-8'))
    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-8', ['report'])
    })
  })

  /**
   * issue #7804（用户 2026-10-26：「这个页面不能修改工人菜单，要支持」）。
   *
   * 🔴 改前形态（红证）：存量工人的 `workerPages` 在商家面**没有编辑入口** —— 建号弹窗能设、
   * 行内「开/关质检」只翻 `inspect` 一个键，默认页的收窄改不了（PG-072 已登记的未固化项）。
   * 判据 = `worker-set-pages-<id>` 取不到 ⇒ 下面这几条**取不到元素即红**。
   */
  it('⑩ 存量工人也能改工人端菜单：行内「改菜单」⇒ 弹窗初值 = 当前档案（不是建号那套全勾）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-9', workerNo: 'W-1009', name: '收活甲', workerPages: ['report', 'cut_calc', 'inspect'] }),
    ]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-9')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-9'))
    const modal = await screen.findByTestId('worker-pages-modal')
    const box = (testId: string) =>
      within(modal).getByTestId(testId).querySelector('input') as HTMLInputElement

    // 初值逐键 = 该档案当前值：默认页只勾 report / cut_calc，质检已开
    expect(box('worker-page-option-report').checked).toBe(true)
    expect(box('worker-page-option-order').checked).toBe(false)
    expect(box('worker-page-option-cut_calc').checked).toBe(true)
    expect(box('worker-page-option-shipment').checked).toBe(false)
    expect(box('worker-page-optional-inspect').checked).toBe(true)

    // 加回「订单」⇒ 保存 = **完整集合**（端点语义是整集写入，不是只发被改的那一个键）
    fireEvent.click(box('worker-page-option-order'))
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(mockUpdateWorkerPages).toHaveBeenCalled())
    expect(mockUpdateWorkerPages.mock.calls[0][0]).toBe('w-9')
    const sent = mockUpdateWorkerPages.mock.calls[0][1] as string[]
    expect(sent.slice().sort()).toEqual(['cut_calc', 'inspect', 'order', 'report'])
  })

  it('⑩ 改菜单：全勾默认页且没开质检 ⇒ 发 null（未收窄；与建号同一条 pagesPayload 口径）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-10', workerNo: 'W-1010', name: '收活乙', workerPages: ['report', 'inspect'] }),
    ]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-10')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-10'))
    const modal = await screen.findByTestId('worker-pages-modal')
    // 先关掉质检（能力页占着名额时「默认页面」只能回到剩余名额，不是全开），
    // 再点「默认页面」= 回到未收窄（全勾默认页）⇒ 有效页集 = 默认集合 ⇒ 发 null
    fireEvent.click(within(modal).getByTestId('worker-page-optional-inspect').querySelector('input') as HTMLInputElement)
    fireEvent.click(within(modal).getByTestId('worker-pages-select-all'))
    fireEvent.click(screen.getByText('保存'))

    await waitFor(() => expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-10', null))
  })

  it('⑩ 改菜单：全取消 ⇒ 就地拦住、**不发请求**（空集在工人端会被读成「没读到权限 ⇒ 全开」）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-11', workerNo: 'W-1011', name: '收活丙' }),
    ]))
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-11')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-11'))
    const modal = await screen.findByTestId('worker-pages-modal')
    for (const key of ['report', 'order', 'cut_calc', 'shipment']) {
      fireEvent.click(within(modal).getByTestId(`worker-page-option-${key}`).querySelector('input') as HTMLInputElement)
    }
    expect(within(modal).getByTestId('worker-pages-empty-hint')).toBeInTheDocument()

    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(mockUpdateWorkerPages).not.toHaveBeenCalled()
  })

  it('⑩ 无 employee:create ⇒ 「改菜单」不可点（与建号 / 改工序同档写权限）', async () => {
    render(<WorkerProfilesPanel canWrite={false} />)

    await actionsOf('w-1')
    expect(await screen.findByTestId('worker-set-pages-w-1')).toBeDisabled()
  })

  it('⑩ 页面目录读不到 ⇒ 没有「改菜单」入口（没有选项可勾；同建号「菜单一节不显示」口径）', async () => {
    mockGetWorkerPageCatalog.mockRejectedValue(new Error('403'))
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByText('W-1001')).toBeInTheDocument()
    // 菜单照旧能开（重置 PIN / 停用 都在），只是**没有「改菜单」这一项**
    await actionsOf('w-1')
    expect(screen.queryByTestId('worker-set-pages-w-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('worker-reset-pin-w-1')).toBeInTheDocument()
  })

  it('⑧ 企业级页面读不到（如岗位没有生产域读码）⇒ 建号主流程照旧，只是不显示菜单一节', async () => {
    mockGetWorkerPageCatalog.mockRejectedValue(new Error('403'))
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-5' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    await waitFor(() => expect(mockGetWorkerPageCatalog).toHaveBeenCalled())

    expect(screen.queryByTestId('worker-pages-picker')).not.toBeInTheDocument()
    // PIN / 工号 / 姓名三件套照旧可建号（菜单读不到不得挡住建号）
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1005' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '孙八' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1005', name: '孙八', pin: '246810', workerPages: null,
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
  })

  it('⑨ 全部取消勾选 ⇒ 就地拦住、**不发请求**（空集在工人端会被读成「没读到权限 ⇒ 全开」，与意图相反）', async () => {
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1006' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '周九' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    for (const key of ['report', 'order', 'cut_calc', 'shipment']) {
      fireEvent.click(await screen.findByTestId(`worker-page-option-${key}`))
    }
    // 就地给一句人话（不是等 422 回来才说），并指路既有出口「停用」
    expect(screen.getByTestId('worker-pages-empty-hint')).toHaveTextContent(/停用/)
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('至少要留一个页面')))
    expect(mockCreateWorker).not.toHaveBeenCalled()
  })

  it('⑨ 弹窗打开后才拿到页面目录 ⇒ 仍是「全勾 = 不限制」（不发空集）', async () => {
    let resolveConfig: (v: unknown) => void = () => {}
    mockGetWorkerPageCatalog.mockReturnValue(new Promise((resolve) => { resolveConfig = resolve }))
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-7' }) } })
    render(<WorkerProfilesPanel canWrite />)

    // 配置还没回来就打开弹窗（真实网络下很常见）
    fireEvent.click(await screen.findByText('新建工人档案'))
    resolveConfig(catalog())
    await screen.findByTestId('worker-page-option-report')

    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1007' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '吴十' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith({
        workerNo: 'W-1007', name: '吴十', pin: '246810', workerPages: null,
        workerOperations: [],
        // issue #8337：岗位（默认未设 ⇒ null；选了 ⇒ 服务端按岗位带出默认菜单）
        workerPosition: null,
      })
    })
  })

  // ── issue #9822：工人档案可绑定**多道**逻辑工序（反向 #7749 的单值口径）──────────
  //
  // 用户 2026-12-14 逐字：「工人档案中允许设置多个工序，这个现在落地」。
  // 三态：空 = 不设工序（合法终态）· 恰 1 道 = 与单值口径逐字相同 · ≥2 道 = 只在这几道里选。

  it('⑥ 列表「工序」列：未绑定 ⇒ 「-」；绑多道 ⇒ 「韩褶 / 打孔」（按勾选顺序）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-1' }),
      worker({ id: 'w-2', workerNo: 'W-1002', name: '李四', workerOperations: ['韩褶', '打孔'] }),
    ]))
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByTestId('worker-operation-w-1')).toHaveTextContent('-')
    expect(screen.getByTestId('worker-operation-w-2')).toHaveTextContent('韩褶 / 打孔')
  })

  it('⑥ 建号时多选工序 ⇒ 请求带 workerOperations 数组（选项来自服务端工序目录）', async () => {
    mockListWorkerOperations.mockResolvedValue({
      data: { data: { total: 2, operations: [
        { name: '韩褶', group: '车位', variants: 2 },
        { name: '打孔', group: '后道', variants: 1 },
      ] } },
    })
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-3' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    const picker = await screen.findByTestId('worker-operation-picker')
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1003' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '赵六' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '135791' } })
    fireEvent.click(within(picker).getByTestId('worker-operation-option-韩褶'))
    fireEvent.click(within(picker).getByTestId('worker-operation-option-打孔'))
    // 多道时提示必须说清「系统不猜，由工人选」（口径变更的唯一用户可见说明）
    expect(within(picker).getByText(/绑了 2 道.*由工人在屏上选/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => expect(mockCreateWorker).toHaveBeenCalledWith(
      expect.objectContaining({ workerNo: 'W-1003', workerOperations: ['韩褶', '打孔'] })))
  })

  it('⑥ 建号不选工序 ⇒ 发空数组（= 不设工序，合法的旧行为）', async () => {
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-4' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-1004' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '钱七' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '135791' } })
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => expect(mockCreateWorker).toHaveBeenCalledWith(
      expect.objectContaining({ workerNo: 'W-1004', workerOperations: [] })))
  })

  it('⑦ 改工序：存量工人可改绑多道；「不设工序」⇒ 发 null（合法的「这类岗位本来就没有工序」）', async () => {
    mockUpdateWorkerOperation.mockResolvedValue({ data: { data: worker() } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByTestId('worker-set-operation-w-1'))
    const modal = await screen.findByTestId('worker-operation-modal')
    fireEvent.click(within(modal).getByTestId('worker-operation-option-韩褶'))
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(mockUpdateWorkerOperation).toHaveBeenCalledWith('w-1', ['韩褶']))

    fireEvent.click(await screen.findByTestId('worker-set-operation-w-1'))
    const modal2 = await screen.findByTestId('worker-operation-modal')
    fireEvent.click(within(modal2).getByTestId('worker-operations-clear'))
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(mockUpdateWorkerOperation).toHaveBeenLastCalledWith('w-1', null))
  })

  it('⑦ 无 employee:create ⇒ 「改工序」不可点（与建号同档写权限）', async () => {
    render(<WorkerProfilesPanel canWrite={false} />)
    expect(await screen.findByTestId('worker-set-operation-w-1')).toBeDisabled()
  })


  it('⑧ 工序是**可选**的（且可多选）：「不设工序」是合法终态，并写明这类岗位不参与报工（#7766/#9822）', async () => {
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    const picker = await screen.findByTestId('worker-operation-picker')
    expect(within(picker).getByTestId('worker-operations-clear')).toHaveTextContent('不设工序')
    expect(within(picker).getByText(/出入库\/仓库等岗位/)).toBeInTheDocument()
    // 选项是**多选**（复选框），不再是单选下拉
    expect(within(picker).getByTestId('worker-operation-option-韩褶')).toBeInTheDocument()
    expect(within(picker).queryByRole('combobox')).not.toBeInTheDocument()
  })

  // ── issue #8063：读面失败不得伪装成空态（与 /employees 主列表同一条尺子） ─────────
  //
  // 改前面板只 `toastRequestError`（≈4s 消失），屏上留着共享 `ui/Table` 的静态空态文案
  // 「还没有工人档案…」⇒ 商家看到的是**事实性断言**，而真相是没读到。
  // 判据：① 失败 ⇒ 常驻失败面在场；② 失败 ⇒ 静态空态文案**不出现**（失败 ≠ 空）；
  //       ③ 重试 = 真重发（不是装饰）；④ 反向对照：读成功且真为空 ⇒ 空态文案照旧上屏。
  it('⑪ 列表读失败 ⇒ 常驻失败面在场、不印「还没有工人档案」，重试能再取', async () => {
    mockListWorkers.mockRejectedValueOnce(new Error('500'))
    render(<WorkerProfilesPanel canWrite />)

    const surface = await screen.findByTestId('worker-profiles-load-failed')
    expect(surface).toHaveAttribute('role', 'alert')
    // 🔴 失败 ≠ 空：静态空态文案不得与失败面同屏
    expect(screen.queryByText(/还没有工人档案/)).not.toBeInTheDocument()

    // 重试出口 = 真重发（第二次成功 ⇒ 失败面撤掉、行回来）
    mockListWorkers.mockResolvedValueOnce(okPage([worker()]))
    fireEvent.click(screen.getByTestId('worker-profiles-load-failed-retry'))
    await waitFor(() => expect(mockListWorkers).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('W-1001')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('worker-profiles-load-failed')).not.toBeInTheDocument())
  })

  it('⑫ #8337 岗位 → 默认菜单：选岗位即带出该岗位默认菜单（建号 payload 带 workerPosition）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue({
      data: {
        data: {
          pages: ['report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock',
            'inbound', 'reprint', 'inspect', 'rework'],
          default_pages: ['report', 'piecework', 'order', 'cut_calc', 'shipment', 'to_ship', 'stock',
            'inbound', 'reprint'],
          optional_pages: ['inspect', 'rework'],
          labels: {
            report: '报工', piecework: '计件工资报表', inbound: '拍照入库',
            reprint: '补打入库标签', stock: '库存修正',
          },
          positions: ['裁剪', '车位', '仓管', '发货'],
          position_labels: { 仓管: '仓管：拍照入库 + 补打入库标签 + 库存修正' },
          position_defaults: {
            裁剪: ['report', 'piecework'],
            仓管: ['inbound', 'reprint', 'stock'],
          },
          max_pages_per_worker: 3,
        },
      },
    })
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-8' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-2005' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '王建国' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    // 选「仓管」⇒ 提示按岗位带出三项（人话名，不摆页面键）
    fireEvent.change(screen.getByTestId('worker-position-select'), { target: { value: '仓管' } })
    expect(await screen.findByText(/该岗位默认菜单：拍照入库/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('创建'))

    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith(expect.objectContaining({
        workerNo: 'W-2005',
        workerPosition: '仓管',
        // 岗位带出的默认菜单（3 项 = 上限），不是全勾
        workerPages: ['inbound', 'reprint', 'stock'],
      }))
    })
  })

  it('⑬ #8337 改岗位：行内「设岗位」⇒ PUT /position（服务端按岗位重带菜单）', async () => {
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-1', workerNo: 'W-1001', name: '张三', workerPages: ['report', 'piecework'] }),
    ]))
    mockGetWorkerPageCatalog.mockResolvedValue({
      data: {
        data: {
          pages: ['report', 'piecework', 'inbound', 'reprint', 'stock'],
          default_pages: ['report', 'piecework', 'inbound', 'reprint', 'stock'],
          optional_pages: [],
          labels: {
            report: '报工', piecework: '计件工资报表', inbound: '拍照入库',
            reprint: '补打入库标签', stock: '库存修正',
          },
          positions: ['裁剪', '车位', '仓管', '发货'],
          position_labels: { 仓管: '仓管：拍照入库 + 补打入库标签 + 库存修正' },
          position_defaults: { 仓管: ['inbound', 'reprint', 'stock'] },
          max_pages_per_worker: 3,
        },
      },
    })
    mockUpdateWorkerPosition.mockResolvedValue({
      data: { data: worker({ id: 'w-1', workerPosition: '仓管', workerPages: ['inbound', 'reprint', 'stock'] }) },
    })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-1')
    fireEvent.click(await screen.findByText('设岗位'))
    fireEvent.change(screen.getByTestId('worker-position-modal-select'), { target: { value: '仓管' } })
    fireEvent.click(screen.getByText('保存'))

    await waitFor(() => expect(mockUpdateWorkerPosition).toHaveBeenCalledWith('w-1', '仓管'))
  })

  // ════════════════════════════════════════════════════════════════════════════
  // issue #9823（线上，2026-12-14）：默认 9 项菜单 × 能力页 = 11 项 > 后端上限 3 ⇒ 必 422。
  //
  // 病根 = `pagesPayload()` 把「未收窄（= 默认全开）」当成「显式全选」提交：只要勾了
  // 「质检」/「返工记录」，就把 9 个默认页 + 能力页全量发出去。三条写路径（建号 / 改菜单 /
  // 行内开·关能力页）共用这套口径 ⇒ 一起改，不各修一处。
  //
  // 🔴 判据的形态：上限取**服务端**目录（`max_pages_per_worker`），收敛发生在**勾能力页那一刻**
  // 且**屏上可见**（勾选框真的少掉 + 一句说明收掉了哪些），不是只在提交时偷偷裁剪。
  // ════════════════════════════════════════════════════════════════════════════

  it('⑭ 建号：默认 9 项全勾 + 勾「质检」⇒ 基础菜单收到上限内、提交 3 项（不是 10 项）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-20' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-2001' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '质检员甲' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click((await screen.findByTestId('worker-page-optional-inspect')).querySelector('input') as HTMLInputElement)

    // 收敛在屏上可见：目录页序前 2 项留着，其余默认页真的被取消（不是只在提交时裁剪）
    const box = (testId: string) =>
      screen.getByTestId(testId).querySelector('input') as HTMLInputElement
    expect(box('worker-page-option-report').checked).toBe(true)
    expect(box('worker-page-option-piecework').checked).toBe(true)
    expect(box('worker-page-option-order').checked).toBe(false)
    expect(box('worker-page-option-inbound').checked).toBe(false)
    // 说明收掉了哪些（不静默改商家的选择）
    expect(screen.getByTestId('worker-pages-limit-notice')).toHaveTextContent(/上限 3 项/)
    expect(screen.getByTestId('worker-pages-limit-notice')).toHaveTextContent(/取消/)
    expect(screen.getByTestId('worker-pages-count')).toHaveTextContent('已选 3 项（上限 3 项）')

    fireEvent.click(screen.getByText('创建'))
    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith(expect.objectContaining({
        workerNo: 'W-2001',
        workerPages: ['report', 'piecework', 'inspect'],
      }))
    })
  })

  it('⑮ 建号：默认全勾 + 同时勾「质检」「返工记录」⇒ 基础只留 1 项、总数 3 项', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-21' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-2002' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '质检员乙' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click((await screen.findByTestId('worker-page-optional-inspect')).querySelector('input') as HTMLInputElement)
    fireEvent.click(screen.getByTestId('worker-page-optional-rework').querySelector('input') as HTMLInputElement)

    expect((screen.getByTestId('worker-page-option-report').querySelector('input') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId('worker-page-option-piecework').querySelector('input') as HTMLInputElement).checked).toBe(false)

    fireEvent.click(screen.getByText('创建'))
    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith(expect.objectContaining({
        workerNo: 'W-2002',
        workerPages: ['report', 'inspect', 'rework'],
      }))
    })
  })

  it('⑯ 建号：选了岗位（裁剪 = 2 项）+ 勾「质检」⇒ 正好 3 项（岗位默认不被无谓收紧）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockCreateWorker.mockResolvedValue({ data: { data: worker({ id: 'w-22' }) } })
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-2003' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '裁剪工甲' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.change(screen.getByTestId('worker-position-select'), { target: { value: '裁剪' } })
    fireEvent.click((await screen.findByTestId('worker-page-optional-inspect')).querySelector('input') as HTMLInputElement)
    // 岗位默认 2 项 + 质检 = 3 ⇒ 不用收，也不该出现「收窄」提示
    expect(screen.queryByTestId('worker-pages-limit-notice')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('创建'))
    await waitFor(() => {
      expect(mockCreateWorker).toHaveBeenCalledWith(expect.objectContaining({
        workerNo: 'W-2003',
        workerPosition: '裁剪',
        workerPages: ['report', 'piecework', 'inspect'],
      }))
    })
  })

  it('⑰ 行内「开质检」：未收窄工人（默认 9 页）也收成 3 项，不是把 9 + 1 全发出去', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockListWorkers.mockResolvedValue(okPage([worker({ id: 'w-23', workerNo: 'W-2004', name: '质检员丙' })]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-23')
    fireEvent.click(await screen.findByTestId('worker-optional-inspect-w-23'))
    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-23', ['report', 'piecework', 'inspect'])
    })
  })

  it('⑱ 改菜单：未收窄工人勾「质检」⇒ 保存 3 项（与建号同一条收敛口径）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockListWorkers.mockResolvedValue(okPage([worker({ id: 'w-24', workerNo: 'W-2005', name: '质检员丁' })]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-24')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-24'))
    const modal = await screen.findByTestId('worker-pages-modal')
    fireEvent.click(within(modal).getByTestId('worker-page-optional-inspect').querySelector('input') as HTMLInputElement)
    fireEvent.click(screen.getByText('保存'))

    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-24', ['report', 'piecework', 'inspect'])
    })
  })

  it('㉑ 改菜单：「默认页面」在能力页占着名额时只回到剩余名额（不会把 9 项 + 能力页又发出去）', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockListWorkers.mockResolvedValue(okPage([worker({ id: 'w-25', workerNo: 'W-2006', name: '质检员戊' })]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-25')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-25'))
    const modal = await screen.findByTestId('worker-pages-modal')
    fireEvent.click(within(modal).getByTestId('worker-page-optional-inspect').querySelector('input') as HTMLInputElement)
    fireEvent.click(within(modal).getByTestId('worker-pages-select-all'))
    fireEvent.click(screen.getByText('保存'))

    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-25', ['report', 'piecework', 'inspect'])
    })
  })

  it('⑳ 显式基础页已占满 3 项 ⇒ 勾能力页时基础页让出名额，并说清取消了哪一项', async () => {
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-26', workerNo: 'W-2007', name: '收活丁', workerPages: ['report', 'piecework', 'order'] }),
    ]))
    mockUpdateWorkerPages.mockResolvedValue({ data: { data: {} } })
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-26')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-26'))
    const modal = await screen.findByTestId('worker-pages-modal')
    const inspect = within(modal).getByTestId('worker-page-optional-inspect').querySelector('input') as HTMLInputElement
    fireEvent.click(inspect)

    // 勾上了，但基础页按目录页序让出一个名额（这里让出的是「订单」），且界面说明收掉了什么
    expect(inspect.checked).toBe(true)
    expect((within(modal).getByTestId('worker-page-option-order').querySelector('input') as HTMLInputElement).checked).toBe(false)
    expect(within(modal).getByTestId('worker-pages-limit-notice')).toHaveTextContent(/订单/)
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => {
      expect(mockUpdateWorkerPages).toHaveBeenCalledWith('w-26', ['report', 'piecework', 'inspect'])
    })
  })

  it('⑲ 后端 422 带 error.details ⇒ 弹窗内逐条显示明细（页面键翻人话），弹窗不关、选择不丢', async () => {
    const rejection = {
      isAxiosError: true,
      message: 'Request failed with status code 422',
      response: {
        status: 422,
        data: {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: '工人端菜单有 1 处不合法',
            details: [{
              field: 'workerPages',
              message: '工人端菜单最多 3 项（车间手机屏一屏读完；用户口径「每个工人只能操作 1-3 个菜单」），'
                + '你填了 11 项：[report, piecework, order, cut_calc, shipment, to_ship, stock, inbound, reprint, inspect, rework]。'
                + '请按这位工人的岗位只留常用的几项（每个岗位带一组默认菜单），其余用「关」逐个收掉',
            }],
          },
        },
      },
    }
    markErrorToastShown(rejection)
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockCreateWorker.mockRejectedValue(rejection)
    render(<WorkerProfilesPanel canWrite />)

    fireEvent.click(await screen.findByText('新建工人档案'))
    fireEvent.change(screen.getByPlaceholderText(/W-1002/), { target: { value: 'W-2008' } })
    fireEvent.change(screen.getByPlaceholderText(/李四/), { target: { value: '质检员己' } })
    fireEvent.change(screen.getByPlaceholderText(/位数字/), { target: { value: '246810' } })
    fireEvent.click((await screen.findByTestId('worker-page-optional-inspect')).querySelector('input') as HTMLInputElement)
    fireEvent.click(screen.getByText('创建'))

    const panel = await screen.findByTestId('worker-create-error-details')
    expect(panel).toHaveTextContent('最多 3 项')
    expect(panel).toHaveTextContent('你填了 11 项')
    // 🔴 页面键是内部标识 ⇒ 显示人话名（名称取服务端 catalog 的 labels）
    expect(panel).toHaveTextContent('报工')
    expect(panel).toHaveTextContent('质检')
    expect(panel).not.toHaveTextContent('report')
    // 弹窗不关（可修正后直接重试）、已勾的质检还在
    expect(screen.getByDisplayValue('W-2008')).toBeInTheDocument()
    expect((screen.getByTestId('worker-page-optional-inspect').querySelector('input') as HTMLInputElement).checked).toBe(true)
  })

  it('㉒ 改菜单保存被 422 拒绝 ⇒ 明细同样上屏（不是只有建号弹窗有）', async () => {
    const rejection = {
      isAxiosError: true,
      message: 'Request failed with status code 422',
      response: {
        status: 422,
        data: {
          success: false,
          error: {
            message: '工人端菜单有 1 处不合法',
            details: [{ field: 'workerPages', message: '工人端菜单最多 3 项，你填了 5 项：[report, order, cut_calc, shipment, inspect]' }],
          },
        },
      },
    }
    markErrorToastShown(rejection)
    mockGetWorkerPageCatalog.mockResolvedValue(fullCatalog())
    mockListWorkers.mockResolvedValue(okPage([
      worker({ id: 'w-27', workerNo: 'W-2009', name: '收活戊', workerPages: ['report', 'order', 'cut_calc', 'shipment'] }),
    ]))
    mockUpdateWorkerPages.mockRejectedValue(rejection)
    render(<WorkerProfilesPanel canWrite />)

    await actionsOf('w-27')
    fireEvent.click(await screen.findByTestId('worker-set-pages-w-27'))
    const modal = await screen.findByTestId('worker-pages-modal')
    // 存量 4 项（上限落地前建的）原样保存 ⇒ 服务端 422 ⇒ 明细要说清是哪几项
    expect(within(modal).getByTestId('worker-pages-count')).toHaveTextContent(/超过 1 项/)
    fireEvent.click(screen.getByText('保存'))

    const panel = await screen.findByTestId('worker-pages-error-details')
    expect(panel).toHaveTextContent('你填了 5 项')
    expect(panel).toHaveTextContent('报工')
    expect(screen.getByTestId('worker-pages-modal')).toBeInTheDocument()
  })

  it('⑪ 反向对照：读成功且真为空 ⇒ 「还没有工人档案」照旧上屏（空态不许被判红）', async () => {
    mockListWorkers.mockResolvedValue(okPage([]))
    render(<WorkerProfilesPanel canWrite />)

    expect(await screen.findByText(/还没有工人档案/)).toBeInTheDocument()
    expect(screen.queryByTestId('worker-profiles-load-failed')).not.toBeInTheDocument()
  })

})
