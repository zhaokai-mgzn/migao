// case_ids: BM-018, BM-019, BM-032, BM-051, BM-052
/**
 * 工人**拍照入库页**的行为判据（issue #5052 P3；验收判据 10 / 11 + 页面级联调；
 * 卷数 × 卷长口径改判见 issue #6812）
 *
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | C1 | **身份分流**：没有工人 session ⇒ 明说去登录（不渲染拍照、不静默跳走） | 直接渲染拍照步 ⇒ 红 |
 * | C2 | **能力缺口动手前上屏**：iOS 环境下一进页面（**零操作**）就看到「iPhone 打不了」 | 只在打完失败后显示 ⇒ 红 |
 * | C3 | **h5 下不调 `Taro.login`**（工人身份走工号 + PIN） | 页面加 `Taro.login` ⇒ 红 |
 * | C4 | **过账二次确认**：点取消 ⇒ 一次都不建单；确认 ⇒ 建单 + 过账（不可逆动作的护栏） | 取消也提交 ⇒ 红 |
 * | C5 | 卷长非法/留空 ⇒ 端侧先拦（不白跑一次 422），文案取自**同一份**口径真值 | 静默放行 ⇒ 红 |
 * | C6 | 打印组件加载不出来 ⇒ 给「sdk-unavailable」这条**专属**文案（不是一句"打印失败"） | 通用文案 ⇒ 红 |
 * | C7 | **雪花号 id 逐字原样**（issue #6340）：SKU 选项与建单请求体里的 `skuId` 都是 `2106900122848247810`
 *        （> 2^53 = 9007199254740991）**字符串**，不得被 `Number()` 吞掉末两位 | 页面写回 `Number(chosenSku?.skuId)` ⇒ 红 |
 * | C8 | **两格数字（#6812）**：数量格 = **卷数**（默认 `1`）、卷长格 = **每卷米数**（识别到的米数落这里）；
 *        载荷 `quantity` + `rollLengthM`；确认文案把两格都念出来 | 米数仍进「数量」格 ⇒ 红（`quantity==='1'`、
 *        页面上取不到 `inbound-roll-length`、`body.quantity==='67.2'` 三条同时红） |
 * | C10 | **不摆逐格推导文字（issue #10096）**：服务端回 `fields` 也**不**在确认页逐格展示
 *        （操作员不关心推导）；确认页只留「货号 / 颜色 / 门幅」的已选货号卡片 | 把逐格列表/推导长句
 *        加回页面 ⇒ `inbound-recognized-fields` 取得到（红） |
 * | C11 | **零命中不再是无路可走（issue #7759）**：零命中时给**只读**货号搜索入口，搜到后点选即成为待入库货号；
 *        搜索**不建品、不改库存**（只有 `searchInboundSkus` 被调） | 删掉搜索区 ⇒ `inbound-sku-search` 取不到；
 *        点选不生效 ⇒ 已选货号仍是「（未选）」 |
 * | C12 | **门幅口径（用户 2026-10-25 裁定）**：标签没印门幅 ⇒ 唯一候选预选，已选货号卡片按
 *        「货号 / 颜色 / 门幅」展示服务端匹配到的 2.8（不展示推导长句） | 端侧写死 2.8 而不取服务端的
 *        `doorWidth` ⇒ 卡片里的数字对不上（红） |
 * | C14 | **拦截原因贴着按钮（issue #7822）**：端侧闸不通过 / 服务端拒绝 ⇒ 文案在「提交过账」
 *        **正上方**（`inbound-submit-blocked`，与按钮同父节点、在按钮之前），页面顶部不再重复同一句 |
 *        删掉就地那段（回到只有 `setError`）⇒ C14 取不到节点（红）；线上实测形态 = 按钮在屏内、
 *        顶部横幅 top=-170 在屏外 ⇒ 工人读到「点了没反应」 |
 * | C15 | **弹窗失联不静默（issue #7822）**：`confirmAdminAction` 的 `failed` 与 `cancelled` 分开 ⇒
 *        弹窗失败给「没提交 + 再点一次」且零建单 | 把 `failed` 并回静默 `return` ⇒ C15 红 |
 * | C16 | **取消 ≠ 故障（负对照）**：工人点取消 ⇒ 无提示、零建单（取消是他的选择，不该被说成失败） |
 *        取消也弹失败提示 ⇒ C16 红 |
 * | C13 | **识别成功时不弹过程告警（issue #7818）**：本机没解出码、服务端再认回来 ⇒ 顶部**零告警横幅**；
 *        「要不要人工核对」由确认卡标题（识别完成，请核对）承担，切到标签步也不再带上来
 *        | 把两条 notices 的 push 加回 `recognizeFlow` ⇒ 确认步 `inbound-notice-0` 取得到（红） |
 * | C17 | **零命中的模糊搜索下拉（issue #7892，用户 2026-10-27 裁定）**：边输边出候选项（停手 300ms 自动查，
 *        **不必再点「搜货号」按钮**），点一条即选中 + 下拉收起；不足 2 字 ⇒ **零请求** + 「至少 2 个字」
 *        | 退回「输入 + 点按钮才出结果」⇒ 输入 2 字后仍取不到 `inbound-sku-suggest`（红）；
 *        1 字也发请求 ⇒ `searchInboundSkus` 调用数不为 0（红） |
 * | C18 | 🔴 **后发先至**：先搜 `26`（慢）后搜 `2659`（快）⇒ 面板只留 `2659` 的候选，慢响应回来**不许**顶掉它
 *        （顶掉 = 工人选到别的货号 = 错库存） | 去掉乱序守卫 ⇒ 慢响应把候选换成 `26` 那批（红） |
 * | C19 | **唯一命中也能手动换货号（issue #10096）**：预选只是默认值，点「换一个货号」可搜索并改选；
 *        提交用的是改选后的 skuId | 只有零命中才给搜索入口 ⇒ `inbound-sku-change` 取不到/改选不生效（红） |
 * | C22 | **供应商下拉打开即入视口（issue #10405，手持机 H5）**：点开时调用 `Taro.pageScrollTo` 指向列表 id；
 *        列表在首屏下方滚不到 ⇒ 箭头已变但看不到选项（工人以为按钮坏了） | 删 id 或去掉滚动 ⇒ 红 |
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import Taro from '@tarojs/taro'

const ORIGINAL_TARO_ENV = process.env.TARO_ENV
process.env.TARO_ENV = 'h5'

jest.mock('../src/utils/workerSession', () => ({
  hasWorkerSession: jest.fn(() => true),
  workerSessionHeaders: jest.fn(() => ({ 'X-Worker-Session-Id': 's1' })),
}))

jest.mock('../src/utils/inbound/barcodeDecode', () => ({
  decodeBarcodeFromPhoto: jest.fn(async () => ({ text: 'MG-1001', source: 'h5-dom-canvas', hint: '' })),
}))

/** 🔴 真实量级雪花号（issue #6340 实测值，2.1e18 > 2^53）：玩具 id 测不出精度洞（#5904 的盲区成因） */
const REAL_SNOWFLAKE_SKU_ID = '2106900122848247810'

/** 后端识别回执里的「米数」：issue #6812 起它落进**卷长**那格（每卷米数），不再进「数量」格 */
const RECOGNIZED_METERS_PER_ROLL = '67.2'

jest.mock('../src/utils/inbound/lpapiTransport', () => ({
  loadLpapi: jest.fn(async () => null),
  createLpapiTransport: jest.fn(),
}))

jest.mock('../src/services/workerInboundService', () => ({
  newInboundRequestId: jest.fn(() => 'req-1'),
  uploadInboundPhoto: jest.fn(async () => ({ success: true, data: { url: 'https://oss/1.jpg' }, message: '' })),
  uploadInboundPhotoSmart: jest.fn(async () => ({ success: true, data: { url: 'https://oss/1.jpg' }, message: '' })),
  recognizeInbound: jest.fn(async () => ({
    success: true,
    message: '',
    data: {
      path: 'barcode_decode',
      barcode: 'MG-1001',
      degraded: false,
      requiresManualEntry: false,
      productName: '遮光布',
      colorName: '米白',
      quantityMeters: RECOGNIZED_METERS_PER_ROLL,
      skuMatches: [{ skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '遮光布', skuCode: 'MG-1001', colorName: '米白' }],
      message: '条码命中已有货号，请核对后填写米数。',
    },
  })),
  createInboundDraft: jest.fn(),
  postInboundDraft: jest.fn(),
  getInboundLabel: jest.fn(),
  recordInboundLabelPrint: jest.fn(),
  // issue #7759：零命中时的**只读**货号搜索（默认空结果，具体用例注入）
  searchInboundSkus: jest.fn(async () => ({ success: true, message: '', data: [] })),
  // issue #10388：入库单供应商档案下拉
  listInboundSuppliers: jest.fn(async () => ({ success: true, message: '', data: [] })),
}))

import WorkerInboundPage from '../src/pages/worker/inbound/index'
import { hasWorkerSession } from '../src/utils/workerSession'
import { PRINT_FAILURE_HINTS, PRINT_READY_HINT } from '../src/utils/inbound/printCapability'
import { INBOUND_WORKER_LOGIN_REQUIRED, WORKER_LOGIN_ROUTE } from '../src/utils/inbound/gaps'
import { decodeBarcodeFromPhoto } from '../src/utils/inbound/barcodeDecode'
import {
  createInboundDraft,
  postInboundDraft,
  getInboundLabel,
  recognizeInbound,
  searchInboundSkus,
  listInboundSuppliers,
  newInboundRequestId,
} from '../src/services/workerInboundService'

const mockHasWorkerSession = hasWorkerSession as jest.Mock
const mockChooseImage = Taro.chooseImage as jest.Mock
const mockShowModal = Taro.showModal as jest.Mock
const mockNavigateTo = Taro.navigateTo as jest.Mock
const mockPageScrollTo = Taro.pageScrollTo as jest.Mock
const mockCreateDraft = createInboundDraft as jest.Mock
const mockPostDraft = postInboundDraft as jest.Mock
const mockGetLabel = getInboundLabel as jest.Mock
const mockRecognize = recognizeInbound as jest.Mock
const mockSearchSkus = searchInboundSkus as jest.Mock
const mockListSuppliers = listInboundSuppliers as jest.Mock
const mockNewRequestId = newInboundRequestId as jest.Mock
/** 本机解码（默认 mock 命中条码；C13 注入「这张图解不出来」） */
const mockDecode = decodeBarcodeFromPhoto as jest.Mock

function setPrintEnv({ ios, secure = true, bluetooth = true }: { ios: boolean; secure?: boolean; bluetooth?: boolean }) {
  ;(window as any).isSecureContext = secure
  Object.defineProperty(window.navigator, 'bluetooth', { value: bluetooth ? {} : undefined, configurable: true })
  Object.defineProperty(window.navigator, 'userAgent', {
    value: ios
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
      : 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
    configurable: true,
  })
}

/**
 * 走到「标签」步（拍照 → 识别 → 确认 → 过账）。
 * `rollLengthM` 缺省时**不覆盖**卷长格（保留识别预填值 / 空值），便于分别验两条路。
 */
async function driveToLabelStep({ rollLengthM }: { rollLengthM?: string } = {}) {
  mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
  fireEvent.click(screen.getByTestId('inbound-pick'))
  await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
  fireEvent.click(screen.getByTestId('inbound-recognize'))
  await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())
  if (rollLengthM !== undefined) {
    fireEvent.change(screen.getByTestId('inbound-roll-length'), { target: { value: rollLengthM } })
  }
  fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
  fireEvent.click(screen.getByTestId('inbound-submit'))
}

describe('工人拍照入库页', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.TARO_ENV = 'h5'
    mockHasWorkerSession.mockReturnValue(true)
    mockNewRequestId.mockReset()
    mockNewRequestId.mockReturnValue('req-1')
    mockShowModal.mockResolvedValue({ confirm: true, cancel: false })
    mockCreateDraft.mockResolvedValue({
      success: true,
      message: '',
      data: { draftId: 'd1', inboundNo: 'RK-20260927-0001', status: 'draft', items: [{ skuId: REAL_SNOWFLAKE_SKU_ID, shortCode: null }] },
    })
    mockPostDraft.mockResolvedValue({
      success: true,
      message: '',
      data: {
        draftId: 'd1',
        inboundNo: 'RK-20260927-0001',
        status: 'posted',
        items: [{ skuId: REAL_SNOWFLAKE_SKU_ID, skuCode: 'MG-1001', quantity: RECOGNIZED_METERS_PER_ROLL, shortCode: 'ABCD2345', printCount: 0 }],
      },
    })
    mockGetLabel.mockResolvedValue({
      success: true,
      message: '',
      data: { shortCode: 'ABCD2345', inboundNo: 'RK-20260927-0001', productName: '遮光布', quantity: RECOGNIZED_METERS_PER_ROLL },
    })
    mockListSuppliers.mockResolvedValue({ success: true, message: '', data: [] })
    setPrintEnv({ ios: false })
  })

  afterAll(() => {
    process.env.TARO_ENV = ORIGINAL_TARO_ENV
  })

  it('C1 没有工人 session ⇒ 明说去登录（不渲染拍照入口、不静默跳走）', () => {
    mockHasWorkerSession.mockReturnValue(false)
    render(<WorkerInboundPage />)
    expect(screen.getByText(INBOUND_WORKER_LOGIN_REQUIRED)).toBeTruthy()
    expect(screen.queryByTestId('inbound-pick')).toBeNull()
    fireEvent.click(screen.getByTestId('inbound-go-worker-login'))
    expect(mockNavigateTo).toHaveBeenCalledWith({ url: WORKER_LOGIN_ROUTE })
  })

  it('C2 iOS 环境 ⇒ 一进页面（零操作）就说明「iPhone 打不了」，不是打完才失败', () => {
    setPrintEnv({ ios: true })
    render(<WorkerInboundPage />)
    const banner = screen.getByTestId('inbound-print-capability')
    expect(banner.textContent).toBe(PRINT_FAILURE_HINTS['ios-unsupported'])
    expect(banner.textContent).toContain('iPhone')
    // 零操作：没有调用任何服务端端点
    expect(mockCreateDraft).not.toHaveBeenCalled()
    expect(mockPostDraft).not.toHaveBeenCalled()
  })

  it('C2 非 HTTPS 环境 ⇒ 给出「安全上下文」那条专属文案', () => {
    setPrintEnv({ ios: false, secure: false })
    render(<WorkerInboundPage />)
    expect(screen.getByTestId('inbound-print-capability').textContent).toBe(
      PRINT_FAILURE_HINTS['insecure-context'],
    )
  })

  it('C2 安卓 Chrome 且 HTTPS ⇒ 显示正向提示（可打印）', () => {
    render(<WorkerInboundPage />)
    expect(screen.getByTestId('inbound-print-capability').textContent).toBe(PRINT_READY_HINT)
  })

  it('C9 拍照步文案是给工人看的纯文本（无 markdown 标记、无研发术语，issue #7316）', () => {
    render(<WorkerInboundPage />)
    const photo = screen.getByTestId('inbound-step-photo').textContent || ''
    expect(photo).toContain('请把二维码拍清楚')
    expect(photo).toContain('拍完整')
    // 🔴 红证：写回 `**不会**` ⇒ 星号上屏，本断言当场红（同 worker-copy-plain-text-guard.test.ts）
    expect(photo).not.toContain('*')
    expect(photo).not.toMatch(/识别模型|服务端|解码/)
  })

  it('C3 h5 下不调 Taro.login（工人身份走工号 + PIN）', async () => {
    render(<WorkerInboundPage />)
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(mockChooseImage).toHaveBeenCalled())
    expect(Taro.login).not.toHaveBeenCalled()
  })

  it('C4 过账二次确认：取消 ⇒ 一次都不建单、不调过账端点', async () => {
    mockShowModal.mockResolvedValueOnce({ confirm: false, cancel: true })
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() => expect(mockShowModal).toHaveBeenCalled())
    expect(mockCreateDraft).not.toHaveBeenCalled()
    expect(mockPostDraft).not.toHaveBeenCalled()
  })

  it('C4-a 过账失败后同表单重试 ⇒ 复用同一个建单幂等键', async () => {
    mockNewRequestId.mockReturnValueOnce('req-1').mockReturnValueOnce('req-2')
    mockPostDraft.mockResolvedValueOnce({ success: false, message: '过账失败，请重试' })
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() =>
      expect(screen.getByTestId('inbound-submit-blocked').textContent).toContain('过账失败'),
    )
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(mockCreateDraft).toHaveBeenCalledTimes(2))
    expect(mockCreateDraft.mock.calls[0][1]).toBe('req-1')
    expect(mockCreateDraft.mock.calls[1][1]).toBe('req-1')
  })

  it('C4-b 过账失败后改卷数 ⇒ 重试必须换新建单幂等键（同一次输入重试才复用）', async () => {
    mockNewRequestId.mockReturnValueOnce('req-1').mockReturnValueOnce('req-2')
    mockPostDraft.mockResolvedValueOnce({ success: false, message: '过账失败，请重试' })
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() =>
      expect(screen.getByTestId('inbound-submit-blocked').textContent).toContain('过账失败'),
    )
    fireEvent.change(screen.getByTestId('inbound-quantity'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(mockCreateDraft).toHaveBeenCalledTimes(2))
    expect(mockCreateDraft.mock.calls[0][1]).toBe('req-1')
    expect(mockCreateDraft.mock.calls[1][1]).toBe('req-2')
  })

  it('C5 卷长留空 ⇒ 端侧先拦（不调建单端点），且文案说清缺的是哪一格', async () => {
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:a'], tempFiles: [] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())
    fireEvent.change(screen.getByTestId('inbound-roll-length'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(screen.getByTestId('inbound-submit-blocked').textContent).toContain('请填写卷长'))
    // 同屏不重复说同一件事（§31 P2）：这句话只在按钮上方，不也在页面顶部
    expect(screen.queryByTestId('inbound-error')).toBeNull()
    expect(mockCreateDraft).not.toHaveBeenCalled()
  })

  it('C5 服务端 400/422 的文案**原样上屏**（口径真值在服务端，端侧不重写第二份）', async () => {
    // 服务端对「米数不是 0.1 的整数倍」这类载荷的拒绝文案（本用例复刻它，断言"原样透出"）
    const SERVER_422 = '卷长最多 2 位小数，且入库米数（卷数 × 卷长）必须是 0.1 米的整数倍'
    mockCreateDraft.mockResolvedValueOnce({ success: false, message: SERVER_422 })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:a'], tempFiles: [] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())
    // 🔴 端侧**不拦**这一条（0.1 粒度是服务端口径）⇒ 必须真的发出去、把服务端文案原样带回
    fireEvent.change(screen.getByTestId('inbound-roll-length'), { target: { value: '2.755' } })
    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(screen.getByTestId('inbound-submit-blocked').textContent).toBe(SERVER_422))
    // 建单被拒 ⇒ **不**继续过账（不产生"半张单"）
    expect(mockPostDraft).not.toHaveBeenCalled()
  })

  /**
   * C14（issue #7822）：「点了没反应」的机器判据。
   *
   * 现场形态（线上实测 375×667）：长表单里工人在底部点「提交过账」，而拦截文案渲染在页面**顶部**
   * ⇒ 横幅 box.top = -170（视口外）、屏上零变化、一个请求都没发。
   * 红证：删掉 `inbound-submit-blocked` 那一段（回到只有 `setError`）⇒ 本用例第一条断言取不到节点。
   */
  it('C14 拦截原因**贴着按钮**：零命中未选货号 ⇒ 说明在「提交过账」正上方（不是页面顶部横幅）', async () => {
    await driveToZeroHitConfirmStep()
    // 卷长填了、也勾了确认 —— 唯一缺的是「选货号」（#7759 起零命中很常见）
    fireEvent.change(screen.getByTestId('inbound-roll-length'), { target: { value: '52.4' } })
    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))

    await waitFor(() =>
      expect(screen.getByTestId('inbound-submit-blocked').textContent).toContain('没有对应的货号'),
    )
    // 位置判据（这才是「贴着动作」）：与按钮**同一个父节点**，且在按钮**之前**
    const hint = screen.getByTestId('inbound-submit-blocked')
    const submit = screen.getByTestId('inbound-submit')
    expect(hint.parentElement).toBe(submit.parentElement)
    expect(hint.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 同一句话不再出现在页面顶部（§31 P2）
    expect(screen.queryByTestId('inbound-error')).toBeNull()
    expect(mockCreateDraft).not.toHaveBeenCalled()
  })

  /**
   * C15（issue #7822）：确认框**失联**不再静默。
   * 原形态：`confirmAdminAction` 把「取消」与「弹窗失败」压成同一个 `false` ⇒ 弹窗没弹出来时页面
   * 静默 `return`，屏上什么都不发生。红证：把 `failed` 分支并回「静默 return」⇒ 本用例取不到该文案。
   */
  it('C15 确认框没弹出来 ⇒ 就地明说「没提交 + 再点一次」且零建单（不是静默 return）', async () => {
    mockShowModal.mockRejectedValueOnce(new Error('modal unavailable'))
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() => expect(screen.getByTestId('inbound-submit-blocked').textContent).toContain('确认框'))
    expect(mockCreateDraft).not.toHaveBeenCalled()
    expect(screen.queryByTestId('inbound-step-label')).toBeNull()
  })

  /** C16（issue #7822）负对照：**工人自己点取消**仍然静默（那是他的选择，不是故障） */
  it('C16 工人点「取消」⇒ 不给失败提示、不建单（取消 ≠ 弹窗失联）', async () => {
    mockShowModal.mockResolvedValueOnce({ confirm: false, cancel: true })
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() => expect(mockShowModal).toHaveBeenCalled())
    expect(screen.queryByTestId('inbound-submit-blocked')).toBeNull()
    expect(mockCreateDraft).not.toHaveBeenCalled()
  })

  it('C8 卷数默认 1、识别到的米数落进卷长；确认文案把两格都说清（#6812）', async () => {
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:a'], tempFiles: [] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    // 卷数格 = 默认 `1`（**不是**识别到的 67.2 —— 这正是旧口径的形态）
    expect((screen.getByTestId('inbound-quantity') as HTMLInputElement).value).toBe('1')
    // 识别到的米数落在**卷长**格
    expect((screen.getByTestId('inbound-roll-length') as HTMLInputElement).value).toBe(RECOGNIZED_METERS_PER_ROLL)

    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(mockShowModal).toHaveBeenCalled())

    // 确认文案必须把两格都念出来（只说一格 ⇒ 工人确认的是自己没看到的数）
    const confirmText = String(mockShowModal.mock.calls[0][0]?.content || '')
    expect(confirmText).toContain(`${RECOGNIZED_METERS_PER_ROLL} 米/卷`)
    expect(confirmText).toContain('1 卷')
    // 🔴 端侧只念两格、**不做乘积**（真值在服务端；端侧再算一份就是第二份会漂的口径）
    expect(confirmText).not.toContain('合计')

    await waitFor(() => expect(mockCreateDraft).toHaveBeenCalled())
    const body = mockCreateDraft.mock.calls[0][0]
    expect(body.quantity).toBe('1')
    expect(body.rollLengthM).toBe(RECOGNIZED_METERS_PER_ROLL)
  })

  it('C8 识别不到米数（降级）⇒ 卷长格留空、卷数仍是默认 1，且不预填品名', async () => {
    const { recognizeInbound } = require('../src/services/workerInboundService')
    ;(recognizeInbound as jest.Mock).mockResolvedValueOnce({
      success: true,
      message: '识别不确定，请手工录入',
      data: {
        path: 'vision',
        degraded: true,
        requiresManualEntry: true,
        productName: '遮光布',
        colorName: '米白',
        quantityMeters: RECOGNIZED_METERS_PER_ROLL,
        skuMatches: [{ skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', skuCode: 'MG-1001', colorName: '米白' }],
        message: '识别不确定，请手工录入',
      },
    })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:a'], tempFiles: [] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    expect((screen.getByTestId('inbound-roll-length') as HTMLInputElement).value).toBe('')
    expect((screen.getByTestId('inbound-quantity') as HTMLInputElement).value).toBe('1')
  })

  it('C4-a 打过标签后可继续拍下一张（issue #10315）', async () => {
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() => expect(screen.getByTestId('inbound-step-label')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-next'))
    expect(await screen.findByTestId('inbound-step-photo')).toBeTruthy()
    expect(screen.queryByTestId('inbound-step-label')).toBeNull()
    expect(screen.queryByTestId('inbound-step-confirm')).toBeNull()
  })

  it('C4 确认过账 ⇒ 建单 + 过账 + 出标签；打印组件缺失时给专属文案', async () => {
    render(<WorkerInboundPage />)
    await driveToLabelStep()
    await waitFor(() => expect(screen.getByTestId('inbound-step-label')).toBeTruthy())
    expect(mockCreateDraft).toHaveBeenCalledTimes(1)
    expect(mockPostDraft).toHaveBeenCalledTimes(1)
    // 建单请求体里只有入库语义（无 adjustment / operator / tenantId）
    const body = mockCreateDraft.mock.calls[0][0]
    expect(Object.keys(body).sort()).toEqual(
      ['dyeLot', 'productId', 'quantity', 'remark', 'rollLengthM', 'skuId', 'supplier', 'supplierId', 'supplierDocNo'].sort(),
    )
    // 卷数 × 卷长：数量格是**卷数**（默认 1），米数在 rollLengthM（#6812）
    expect(body.quantity).toBe('1')
    expect(body.rollLengthM).toBe(RECOGNIZED_METERS_PER_ROLL)
    // C7（#6340 靶心）：雪花号 id **逐字原样字符串**回传；`Number()` 会吞末两位 ⇒ 服务端查不到该 SKU
    expect(body.skuId).toBe(REAL_SNOWFLAKE_SKU_ID)
    expect(String(body.skuId)).toBe('2106900122848247810')
    // 🔴 2026-11-01 用户裁定：标签卡只留预览 + 打印按钮（编号那段说明文字已移除）
    expect(screen.getByTestId('inbound-step-label')).toBeTruthy()
    expect(screen.getByTestId('inbound-print')).toBeTruthy()

    // 打印：能力可用且 SDK 加载失败 ⇒ sdk-unavailable 的**专属**文案（不是"打印失败"）
    fireEvent.click(screen.getByTestId('inbound-print'))
    await waitFor(() =>
      expect(screen.getByTestId('inbound-print-state').textContent).toBe(
        PRINT_FAILURE_HINTS['sdk-unavailable'],
      ),
    )
  })

  /** 零命中的供应商标签回执（issue #7759 的真实读数，按它造） */
  function mockSupplierLabelZeroHit() {
    mockRecognize.mockResolvedValueOnce({
      success: true,
      message: '',
      data: {
        path: 'vision',
        degraded: false,
        requiresManualEntry: true,
        modelNo: '2659-4',
        productName: '雪尼尔2659-4绵绵奶咖',
        colorName: '2659-4绵绵奶咖',
        quantityMeters: '52.4',
        skuMatches: [],
        fields: [
          { key: 'model_no', label: '型号 / 货号', value: '2659-4' },
          { key: 'product_name', label: '品名', value: '雪尼尔2659-4绵绵奶咖' },
          { key: 'color_name', label: '色号', value: '2659-4绵绵奶咖' },
          { key: 'quantity_meters', label: '米数', value: '52.4' },
          { key: 'barcode', label: '条码原文', value: null },
        ],
        message: '识别到的型号 / 品名 / 色号在系统里没有匹配到任何已有货号',
      },
    })
  }

  async function driveToZeroHitConfirmStep() {
    mockSupplierLabelZeroHit()
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    render(<WorkerInboundPage />)
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())
  }

  it('C10-a 确认步可重新拍照回拍照步（issue #10315）', async () => {
    await driveToZeroHitConfirmStep()
    fireEvent.click(screen.getByTestId('inbound-retake'))
    expect(await screen.findByTestId('inbound-step-photo')).toBeTruthy()
    expect(screen.queryByTestId('inbound-step-confirm')).toBeNull()
  })

  it('C10 不摆逐格推导文字：服务端回 fields 也不逐格上屏（issue #10096）', async () => {
    await driveToZeroHitConfirmStep()

    // 推导长句 / 逐格列表不再占屏（信息不重复、操作员不需要看懂识别过程）
    expect(screen.queryByTestId('inbound-recognized-fields')).toBeNull()
    expect(screen.queryByText('系统读到的内容')).toBeNull()
    expect(screen.queryByText('没认出来（请自己填）')).toBeNull()
    // 保留必要动作：零命中仍明说「不能入库」并给搜索入口
    expect(screen.getByTestId('inbound-sku-gate-none').textContent).toContain('不会自动建品')
    expect(screen.getByTestId('inbound-sku-change')).toBeTruthy()
  })

  it('C12 标签没印门幅 ⇒ 陈述句说明「按行业标准 2.8 米」+ 唯一候选预选（用户 2026-10-25 裁定）', async () => {
    mockRecognize.mockResolvedValueOnce({
      success: true,
      message: '',
      data: {
        path: 'vision',
        degraded: false,
        requiresManualEntry: false,
        modelNo: '2659-4',
        productName: '雪尼尔2659-4绵绵奶咖',
        colorName: '2659-4绵绵奶咖',
        quantityMeters: '52.4',
        // 数字真值在服务端（默认值只许出现在一处常量）：页面拿的就是这两个字段
        doorWidth: '2.8',
        doorWidthAssumed: true,
        skuMatches: [
          { skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '奶油风纯色遮光窗帘 桂月白露系列', productCode: '2659', skuCode: '2659-04-28', colorName: '2659-04 绵绵奶咖', doorWidth: '2.8' },
        ],
        fields: [
          { key: 'model_no', label: '型号 / 货号', value: '2659-4' },
          { key: 'color_name', label: '色号', value: '2659-4绵绵奶咖' },
          { key: 'door_width', label: '门幅', value: null },
          { key: 'quantity_meters', label: '米数', value: '52.4' },
        ],
        message: '标签没有印门幅，已按行业标准 2.8 米匹配到 1 个货号，请核对实物后提交。',
      },
    })
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    render(<WorkerInboundPage />)
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    // 不展示推导长句（「标签未印门幅，已按行业标准…」）
    expect(screen.queryByTestId('inbound-door-width-assumed')).toBeNull()
    expect(screen.queryByText(/标签没有印门幅/)).toBeNull()
    // 唯一候选 ⇒ 预选，并按「货号 / 颜色 / 门幅」展示服务端匹配到的值（端侧不写死）
    const chosen = screen.getByTestId('inbound-chosen-sku').textContent || ''
    // 货号取商品货号（products.sku_code=2659），不是规格编码 2659-04-28（issue #10096）
    expect(chosen).toContain('货号 2659')
    expect(chosen).not.toContain('2659-04-28')
    expect(chosen).toContain('颜色 2659-04 绵绵奶咖')
    expect(chosen).toContain('门幅 2.8')
  })

  it('C11 零命中 ⇒ 只读货号搜索可用：搜到后点选即成为待入库货号（原来工人无路可走）', async () => {
    mockSearchSkus.mockResolvedValueOnce({
      success: true,
      message: '',
      data: [
        { skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '奶油风纯色遮光窗帘 桂月白露系列', productCode: '2659', skuCode: '2659-04-28', colorName: '2659-04 绵绵奶咖', doorWidth: '2.8' },
        { skuId: '2106900122848247811', productId: 'p1', productName: '奶油风纯色遮光窗帘 桂月白露系列', productCode: '2659', skuCode: '2659-04-32', colorName: '2659-04 绵绵奶咖', doorWidth: '3.2' },
      ],
    })
    await driveToZeroHitConfirmStep()

    // 零命中先说清「不能入库」，同屏给出只读搜索入口
    expect(screen.getByTestId('inbound-sku-gate-none').textContent).toContain('不会自动建品')
    expect(screen.getByTestId('inbound-sku-search')).toBeTruthy()
    expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('还没选货号')

    fireEvent.change(screen.getByTestId('inbound-sku-search-input'), { target: { value: '2659' } })
    await waitFor(() => expect(mockSearchSkus).toHaveBeenCalledWith('2659'))

    const first = await waitFor(() => screen.getByTestId(`inbound-sku-found-${REAL_SNOWFLAKE_SKU_ID}`))
    expect(screen.getByTestId('inbound-sku-suggest-hint').textContent).toContain('找到 2 个货号')
    fireEvent.click(first)
    await waitFor(() => expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('门幅 2.8'))
    expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('货号 2659')

    // 只读：搜索不建单、不过账、不改任何东西
    expect(mockCreateDraft).not.toHaveBeenCalled()
    expect(mockPostDraft).not.toHaveBeenCalled()
  })

  it('C17 零命中 ⇒ 边输边出下拉候选（不点按钮）、不足 2 字零请求（issue #7892）', async () => {
    mockSearchSkus.mockResolvedValueOnce({
      success: true,
      message: '',
      data: [
        { skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '奶油风纯色遮光窗帘 桂月白露系列', productCode: '2659', skuCode: '2659-04-28', colorName: '2659-04 绵绵奶咖', doorWidth: '2.8' },
      ],
    })
    await driveToZeroHitConfirmStep()
    const input = screen.getByTestId('inbound-sku-search-input')

    // ① 1 个字：一次请求都不发，并说清还差几个字
    fireEvent.change(input, { target: { value: '2' } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(mockSearchSkus).not.toHaveBeenCalled()
    expect(screen.getByTestId('inbound-sku-suggest-hint').textContent).toContain('至少 2 个字')

    // ② 2 个字起：停手就是查（没有「搜货号」按钮这一跳）
    fireEvent.change(input, { target: { value: '2659' } })
    const row = await waitFor(() => screen.getByTestId(`inbound-sku-found-${REAL_SNOWFLAKE_SKU_ID}`), { timeout: 3000 })
    expect(mockSearchSkus).toHaveBeenCalledWith('2659')
    expect(screen.getByTestId('inbound-sku-suggest')).toBeTruthy()

    // ③ 点一条 ⇒ 成为待入库货号 + 下拉收起（后续核对 / 提交仍走主链）
    fireEvent.click(row)
    await waitFor(() => expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('货号 2659'))
    expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('门幅 2.8')
    expect(screen.queryByTestId('inbound-sku-suggest')).toBeNull()
    expect(mockCreateDraft).not.toHaveBeenCalled()
    expect(mockPostDraft).not.toHaveBeenCalled()
  })

  it('C18 后发先至：慢的旧查询结果不许顶掉新查询的候选（选错货号 = 错库存）', async () => {
    let releaseSlow: (value: any) => void = () => {}
    const slow = new Promise((resolve) => {
      releaseSlow = resolve
    })
    mockSearchSkus.mockImplementationOnce(() => slow)
    mockSearchSkus.mockResolvedValueOnce({
      success: true,
      message: '',
      data: [
        { skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '奶油风纯色遮光窗帘 桂月白露系列', productCode: '2659', skuCode: '2659-04-28', colorName: '2659-04 绵绵奶咖', doorWidth: '2.8' },
      ],
    })
    await driveToZeroHitConfirmStep()
    const input = screen.getByTestId('inbound-sku-search-input')

    // 先发：`26`（迟迟不回）
    fireEvent.change(input, { target: { value: '26' } })
    await waitFor(() => expect(mockSearchSkus).toHaveBeenCalledTimes(1))
    // 后发：`2659`（先回）
    fireEvent.change(input, { target: { value: '2659' } })
    const fresh = await waitFor(() => screen.getByTestId(`inbound-sku-found-${REAL_SNOWFLAKE_SKU_ID}`), { timeout: 3000 })

    // 旧响应这时才回来 —— 必须被丢弃
    releaseSlow({
      success: true,
      message: '',
      data: [
        { skuId: '2106900122848247999', productId: 'p9', productName: '别的布', skuCode: '2600-01-28', colorName: '2600-01 旧色', doorWidth: '2.8' },
      ],
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(screen.queryByTestId('inbound-sku-found-2106900122848247999')).toBeNull()
    expect(fresh).toBeTruthy()
    expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('还没选货号')
  })
  it('C19 唯一命中也能手动换货号：改选后卡片与提交用新 skuId（issue #10096）', async () => {
    mockRecognize.mockResolvedValueOnce({
      success: true,
      message: '',
      data: {
        path: 'barcode_decode',
        degraded: false,
        requiresManualEntry: false,
        skuMatches: [
          { skuId: REAL_SNOWFLAKE_SKU_ID, productId: 'p1', productName: '遮光布', productCode: '2659', skuCode: '2659-08-28', colorName: '月落雾灰', doorWidth: '2.8' },
        ],
        productName: '遮光布',
        colorName: '月落雾灰',
        quantityMeters: '64.1',
        message: '匹配到 1 个货号，请核对实物后提交。',
      },
    })
    mockSearchSkus.mockResolvedValueOnce({
      success: true,
      message: '',
      data: [
        { skuId: '2106900122848247811', productId: 'p2', productName: '遮光布', productCode: '2659', skuCode: '2659-08-32', colorName: '月落雾灰', doorWidth: '3.2' },
      ],
    })
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    render(<WorkerInboundPage />)
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    const first = screen.getByTestId('inbound-chosen-sku').textContent || ''
    expect(first).toContain('货号 2659')
    expect(first).toContain('颜色 月落雾灰')
    expect(first).toContain('门幅 2.8')

    // 唯一命中不是死路：点「换一个货号」打开搜索并改选
    fireEvent.click(screen.getByTestId('inbound-sku-change'))
    fireEvent.change(screen.getByTestId('inbound-sku-search-input'), { target: { value: '2659' } })
    const row = await waitFor(() => screen.getByTestId('inbound-sku-found-2106900122848247811'), { timeout: 3000 })
    fireEvent.click(row)
    await waitFor(() =>
      expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('门幅 3.2'),
    )
    expect(screen.getByTestId('inbound-chosen-sku').textContent).toContain('货号 2659')

    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(mockCreateDraft).toHaveBeenCalled())
    expect(mockCreateDraft.mock.calls[0][0].skuId).toBe('2106900122848247811')
    expect(mockCreateDraft.mock.calls[0][0].productId).toBe('p2')
  })

  it('C20 供应商从档案里选：选中后提交 supplierId 与名称快照（不再手打供应商名）', async () => {
    mockListSuppliers.mockResolvedValue({
      success: true,
      message: '',
      data: [{ id: 'sup-1', name: '柯桥××布行' }],
    })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    fireEvent.click(screen.getByTestId('inbound-supplier'))
    const option = await screen.findByTestId('inbound-supplier-option-sup-1')
    fireEvent.click(option)
    expect(screen.getByTestId('inbound-supplier').textContent).toContain('柯桥××布行')

    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(mockCreateDraft).toHaveBeenCalled())
    expect(mockCreateDraft.mock.calls[0][0]).toMatchObject({
      supplier: '柯桥××布行',
      supplierId: 'sup-1',
    })
  })

  it('C22 供应商下拉打开即入视口（issue #10405，手持机 H5）', async () => {
    mockListSuppliers.mockResolvedValue({
      success: true,
      message: '',
      data: [{ id: 'sup-1', name: '柯桥××布行' }],
    })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    fireEvent.click(screen.getByTestId('inbound-supplier'))
    const options = await screen.findByTestId('inbound-supplier-options')
    expect(options.getAttribute('id')).toBe('inbound-supplier-options')
    await waitFor(() =>
      expect(mockPageScrollTo).toHaveBeenCalledWith(expect.objectContaining({
        selector: '#inbound-supplier-options',
        duration: 200,
      })),
    )
  })

  it('C21 供应商清单读取失败 ⇒ 显式失败态可重试，不冒充「没有供应商」', async () => {
    mockListSuppliers
      .mockResolvedValueOnce({ success: false, message: '读取供应商失败，请重试', data: undefined })
      .mockResolvedValueOnce({ success: true, message: '', data: [{ id: 'sup-1', name: '柯桥××布行' }] })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    const failed = await screen.findByTestId('inbound-supplier-error')
    expect(failed.textContent).toContain('读取失败')
    expect(screen.queryByTestId('inbound-supplier-empty')).toBeNull()

    fireEvent.click(failed)
    await waitFor(() => expect(mockListSuppliers).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('inbound-supplier-error')).toBeNull())
  })

  it('C13 本机没解出码、服务端又认了一次 ⇒ 成功后**不弹过程告警**（「不静默」改由确认卡承担，issue #7818）', async () => {
    // 红证：把 recognizeFlow 里那两条 notices 的 push 加回 ⇒ 确认步 `inbound-notice-0` 取得到 ⇒ 本用例红
    mockDecode.mockResolvedValueOnce({ text: null, source: 'h5-dom-canvas', hint: '这张照片里没找到二维码。' })
    render(<WorkerInboundPage />)
    mockChooseImage.mockResolvedValueOnce({ tempFilePaths: ['blob:photo-a'], tempFiles: [{ originalFileObj: null }] })
    fireEvent.click(screen.getByTestId('inbound-pick'))
    await waitFor(() => expect(screen.getByTestId('inbound-recognize')).toBeTruthy())
    fireEvent.click(screen.getByTestId('inbound-recognize'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-confirm')).toBeTruthy())

    // ① 本次确实走了「本机解不出 ⇒ 服务端认」这条路（否则本判据是空断言）
    expect(mockDecode).toHaveBeenCalled()
    expect(mockRecognize).toHaveBeenCalled()
    // ② 识别成功 ⇒ 页面顶部零告警横幅（旧的「这张照片里没找到二维码。」/「系统换一种方式再认了一次…」都不在）
    expect(screen.queryByTestId('inbound-notice-0')).toBeNull()
    expect(screen.queryByText(/换一种方式再认/)).toBeNull()
    expect(screen.queryByText('这张照片里没找到二维码。')).toBeNull()
    // ③ 「不静默」仍在：确认卡标题说清「识别完成，请核对」，不再摆推导长句
    expect(screen.getByTestId('inbound-step-confirm').textContent).toContain('请核对')
    expect(screen.queryByTestId('inbound-prefill-notice')).toBeNull()

    // ④ 走到标签步也不许把识别阶段的叙述带上来（旧形态：切步不清空）
    fireEvent.click(screen.getByTestId('inbound-confirm-toggle'))
    fireEvent.click(screen.getByTestId('inbound-submit'))
    await waitFor(() => expect(screen.getByTestId('inbound-step-label')).toBeTruthy())
    expect(screen.queryByText(/换一种方式再认/)).toBeNull()
    expect(screen.queryByText('这张照片里没找到二维码。')).toBeNull()
  })

})
