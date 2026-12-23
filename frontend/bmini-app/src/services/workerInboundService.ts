/**
 * 工人**拍照入库**服务（issue #5052 P3）—— 全部端点都在 `/api/worker/inbound/**`，**零商家权限码**
 *
 * ## 端点字面量的真值在服务端（不是"照语义推测"）
 *
 * 六个端点与幂等头名逐字来自后端控制器（`WorkerInboundController` / `WorkerInboundLabelController`
 * / `WorkerInboundUploadController`）；守卫
 * `frontend/bmini-app/tests/inbound-api-contract.test.ts` 直接解析那三个 Java 源**逐值比对**
 * （端点多一个 / 少一个 / 拼错一个 ⇒ 红）。本仓有过「契约里的技术字面量凭语义推测」的实证
 * （`migao-dev-flow` §17.3）：写错的端点名在端侧**永远 404**，而类型检查与单测都不会报。
 *
 * ## 身份
 *
 * 一律 `workerSessionHeaders()`（`X-Worker-Session-Id`）。**请求体里没有** `worker_id` /
 * `operator` / `tenantId`（服务端 DTO 里根本没这些键）—— 身份真值只在服务端。
 *
 * ## 不新造
 *
 * 过账走既有 `POST /api/worker/inbound/drafts/{id}/post`（P1，内部复用
 * `InboundOrderService.post`）；标签读面/打印留痕走 P2。本文件**没有**任何建商品 / 建 SKU /
 * 改库存的调用（"零命中不自动建品"在端侧是结构事实）。
 */
import Taro from '@tarojs/taro'
import { get, post } from '../utils/request'
import { API_BASE_URL } from '../utils/constants'
import { workerSessionHeaders } from '../utils/workerSession'
import type { RecognizeLike, SkuMatch } from '../utils/inbound/recognizeGate'
import type { InboundLabelView } from '../utils/inbound/labelLayout'

/**
 * 端点字面量（守卫按后端 Java 逐值核验；占位符用服务端的写法 `{id}` / `{shortCode}`）。
 */
export const INBOUND_ENDPOINTS = {
  upload: '/api/worker/inbound/upload',
  recognize: '/api/worker/inbound/recognize',
  drafts: '/api/worker/inbound/drafts',
  draftPost: '/api/worker/inbound/drafts/{id}/post',
  labelDetail: '/api/worker/inbound/labels/{shortCode}',
  labelPrint: '/api/worker/inbound/labels/{shortCode}/print',
  /** 只读：按货号 / 色名搜既有货号（issue #7759；零命中时工人的唯一出口） */
  search: '/api/worker/inbound/skus',
  /** 只读：供应商档案下拉（issue #10388；工人给入库单选供应商，不再手打名字） */
  suppliers: '/api/worker/inbound/suppliers',
} as const

/**
 * 幂等键请求头 —— 逐字等于 `WorkerInboundController.IDEMPOTENCY_HEADER`。
 * ⚠️ 与报工那条链的 `X-Client-Request-Id` **不是同一个头**：入库端点读的是 `Idempotency-Key`
 * （设计 §5.2 逐字），写错 ⇒ 幂等**静默失效**（重复提交会真的入两次库，而两次都返回 200）。
 */
export const INBOUND_IDEMPOTENCY_HEADER = 'Idempotency-Key'

let requestSeq = 0

/** 生成一次入库动作的幂等键（重试沿用原键；前缀 `inbound-` 便于在服务端台账里一眼看出调用来源） */
export function newInboundRequestId(): string {
  requestSeq += 1
  const nativeUuid = (globalThis as any)?.crypto?.randomUUID
  const suffix =
    typeof nativeUuid === 'function'
      ? nativeUuid.call((globalThis as any).crypto)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  return `inbound-${suffix}-${requestSeq}`
}

/** 统一响应（沿用 bmini 既有形状：`success` + `data` + `message`，见 `productionService`） */
export interface InboundResponse<T> {
  success: boolean
  data?: T
  message: string
  /** 传输层失败（断网/超时）—— 有 HTTP 状态码 = 服务端已答复 */
  offline?: boolean
  /**
   * HTTP 状态码（issue #5640）：**404 与 410 是两件事** ——
   * 「查无此码」（可能是抄错）与「该标签已撤销」（码是对的、纸已失效）的处置完全不同，
   * 而它们**只**能从状态码/错误码上分辨 ⇒ 不带上它，端侧就只能把两种处境压成一句"标签有问题"。
   */
  statusCode?: number
  /** 服务端错误码（`NOT_FOUND` / `LABEL_REVOKED` …；比状态码更权威的那一半） */
  code?: string
  /** 服务端给的可行动建议（`ApiResponse.suggestion`）—— 原样上屏，端侧不另写一份 */
  suggestion?: string
}

/** 上传回执（`UploadedFileInfo`） */
export interface UploadedFileInfo {
  id?: string
  url: string
  name?: string
  size?: number
  type?: string
}

/** 草稿 / 过账回执（`WorkerInboundDraftView`） */
export interface InboundDraftView {
  draftId: string
  inboundNo: string
  status: string
  source?: string
  needsConfirmation?: boolean
  replayed?: boolean
  items?: {
    /** 雪花号 id：后端出参是**字符串**（> 2^53，JSON number 会丢精度，issue #6340） */
    skuId?: string
    skuCode?: string | null
    quantity?: number | string | null
    batchNo?: string | null
    /** 过账后每行一个短码（草稿态为 null）—— P3 用它出 50×80mm 标签 */
    shortCode?: string | null
    printCount?: number | null
  }[]
}

export type { InboundLabelView, RecognizeLike, SkuMatch }

/** 建草稿请求（**结构上没有任何"任意调整"字段**：无 `adjustment` / `delta` / `setStock` / `operator`） */
/** 供应商下拉选项（issue #10388）：只给 id + 名称，不含联系人与账期。 */
export interface WorkerInboundSupplierOption {
  id: string
  name: string
}

export interface InboundDraftRequest {
  productId: string
  /** 雪花号 id：**原样字符串**透传，禁止 Number()/parseInt()（后端出参形态，issue #6340） */
  skuId: string
  /** **卷数**（issue #6812 起「数量」= 卷数，默认 `1`；服务端要求正整数） */
  quantity: string | number
  unitCost?: string | number | null
  dyeLot?: string | null
  supplier?: string | null
  /** 选中的供应商档案 id（issue #10388）；只给名称文本的旧请求仍兼容 */
  supplierId?: string | null
  supplierDocNo?: string | null
  warehouse?: string | null
  /** **每卷米数**（issue #6812；字段名逐字等于后端 `WorkerInboundDraftRequest.rollLengthM`）。
   * 空 ⇒ 传 `null`；数值口径（`> 0`、≤2 位小数、乘积为 0.1 的整数倍）由服务端判，端侧原样透传 */
  rollLengthM?: string | number | null
  remark?: string | null
}

/** 归一化后端响应（HTTP 200 但 `success=false` 的业务拒绝也要把文案透出到页面） */
function toResponse<T>(res: any, fallback: string): InboundResponse<T> {
  const message = res?.message || res?.error?.message || fallback
  return {
    success: !!res?.success && res?.data !== undefined,
    data: res?.data,
    message,
    code: res?.error?.code,
    suggestion: res?.suggestion,
  }
}

function failure<T>(error: any, fallback: string): InboundResponse<T> {
  return {
    success: false,
    message: error?.data?.error?.message || error?.data?.message || error?.message || fallback,
    offline: !error?.statusCode,
    statusCode: error?.statusCode,
    code: error?.data?.error?.code,
    suggestion: error?.data?.suggestion,
  }
}

/**
 * 把上传回执归一成**单张**（`data` 是数组 ⇒ 取第 0 张）。
 *
 * 🔴 服务端 `WorkerInboundUploadController#upload` 的返回类型是 `ApiResponse<List<UploadedFileInfo>>`
 * —— **`data` 是数组**（后端用例逐字断言 `$.data[0].url`；前端守卫 `inbound-api-contract.test.ts` 判据 C6
 * 把这个形状钉成两侧共同的事实）。端侧一次只传一张 ⇒ 取第 0 张。
 *
 * 按**对象**读 `data.url` 会恒为 `undefined` ⇒ 每一次上传都落进「失败」分支，而服务端其实已经
 * 成功落盘（2026-10-14 线上实证：nginx 200 / admin-api「照片已上传 count=1, storage=oss」/
 * 端侧仍报「照片上传失败，请重试」）。
 *
 * 归一化只放在**服务层这一处**：两个消费方（拍照入库 / 拍照发货）都只读 `data.url`，不各判一次形状。
 */
function firstUploadedOf(body: any): any {
  if (Array.isArray(body?.data)) {
    return { ...body, data: body.data[0] }
  }
  return body
}

/**
 * 上传**一张**照片（`multipart`，字段名 `files`；服务端要求每次 1~3 张）。
 *
 * 为什么逐张传：`Taro.uploadFile` 一次只装一个文件（两端实现同此），而多张时我们本来也只需要
 * 「解出码的那一张」或「最多 3 张」——逐张传让「传几张」这件事在上层**可数、可判据化**。
 */
export async function uploadInboundPhoto(filePath: string): Promise<InboundResponse<UploadedFileInfo>> {
  try {
    const res: any = await Taro.uploadFile({
      url: `${API_BASE_URL}${INBOUND_ENDPOINTS.upload}`,
      filePath,
      name: 'files',
      header: workerSessionHeaders(),
    })
    let body: any = res?.data
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        return { success: false, message: '上传返回的不是 JSON，请重试' }
      }
    }
    return toResponse<UploadedFileInfo>(firstUploadedOf(body), '照片上传失败，请重试')
  } catch (error: any) {
    return failure<UploadedFileInfo>(error, '照片上传失败，请重试')
  }
}

/**
 * 上传一张照片（**Blob 直传**：h5 专用，绕开 `Taro.uploadFile` —— issue #8307）。
 *
 * 为什么不能再用 `Taro.uploadFile`：它对 `filePath` 一律先做 `convertObjectUrlToBlob()`，
 * 里面是**只有 `onload` 的裸 XHR**（没有 `onerror` / `ontimeout` / `onabort`）——
 * 真机（商米 V2s / WebView 83）上这一步不回调 ⇒ 整个上传 promise **永不 settle**，
 * 页面停在「正在上传照片…」直到我们加的超时兜底（issue #8307 现场读数：t=3s 上传中、t=24s 超时）。
 *
 * 这里直接用 `FormData` + `fetch` 打**同一个**端点：字段名 `files`、身份仍是 `workerSessionHeaders()`，
 * 响应归一化沿用 `firstUploadedOf` + `toResponse`（与服务端 `ApiResponse<List<UploadedFileInfo>>` 同口径）。
 * 🔴 不设 `Content-Type`：multipart 的 boundary 必须由浏览器自己生成。
 */
export async function uploadInboundPhotoBlob(
  blob: Blob,
  fileName?: string,
): Promise<InboundResponse<UploadedFileInfo>> {
  try {
    const form = new FormData()
    form.append('files', blob, fileName || 'photo.jpg')
    const res = await fetch(`${API_BASE_URL}${INBOUND_ENDPOINTS.upload}`, {
      method: 'POST',
      headers: workerSessionHeaders(),
      body: form,
    })
    const text = await res.text()
    let body: any
    try {
      body = JSON.parse(text)
    } catch {
      return { success: false, message: '上传返回的不是 JSON，请重试' }
    }
    return toResponse<UploadedFileInfo>(firstUploadedOf(body), '照片上传失败，请重试')
  } catch (error: any) {
    return failure<UploadedFileInfo>(error, '照片上传失败，请重试')
  }
}

/**
 * 把「已选照片」变成可直传的 Blob（h5；取不到 ⇒ `null`，由调用方回落 `Taro.uploadFile`）。
 *
 * 两条来源：① Taro `chooseImage` 给的 `originalFileObj`（真 `File`，最省事，不用再拉一次）；
 * ② 只有 `blob:` / `content:` 串时，用 `fetch` 读成 Blob —— `fetch` 有正常 reject 语义，
 * 不会像上面那个裸 XHR 一样静默吊死。
 */
export async function resolvePhotoBlob(photo: {
  file?: Blob | string | null
  tempFilePath?: string | null
}): Promise<Blob | null> {
  const raw = photo?.file
  // Blob / File 的**形态判定**：不用 `instanceof`（跨 realm 与老 jsdom 都不可靠），
  // 也不用 `arrayBuffer`（jsdom 的 Blob 没有这个方法）—— 看 `size` + `slice` 这两件 Blob 必有的事。
  const isBlobLike =
    !!raw && typeof raw === 'object' && typeof (raw as any).size === 'number' && typeof (raw as any).slice === 'function'
  if (isBlobLike) return raw as Blob
  const path = photo?.tempFilePath || (typeof raw === 'string' ? raw : '')
  if (!path || typeof fetch !== 'function') return null
  try {
    const res = await fetch(path)
    if (!res.ok) return null
    return await res.blob()
  } catch {
    return null
  }
}

/**
 * 上传一张照片的**唯一入口**（页面只许用它）：h5 优先 Blob 直传，取不到 Blob 才回落 `Taro.uploadFile`。
 *
 * 判据 = `frontend/bmini-app/tests/inbound-upload-blob.test.ts`（把 `Taro.uploadFile` mock 成
 * **永不返回** ⇒ 这条路径仍必须成功，证明不依赖它）。
 */
export async function uploadInboundPhotoSmart(photo: {
  file?: Blob | string | null
  tempFilePath?: string | null
}): Promise<InboundResponse<UploadedFileInfo>> {
  const blob = await resolvePhotoBlob(photo)
  if (blob) return uploadInboundPhotoBlob(blob)
  return uploadInboundPhoto(String(photo?.tempFilePath || photo?.file || ''))
}

/**
 * 识别候选（**不落库、不动库存**）。
 *
 * 🔴 `barcode` 非空 ⇒ 服务端走解码优先路径、**零 LLM 调用**（设计 §6.1 的成本守卫）。
 */
export async function recognizeInbound(payload: {
  images: string[]
  barcode?: string | null
}): Promise<InboundResponse<RecognizeLike>> {
  try {
    const body: Record<string, unknown> = { images: payload.images }
    if (payload.barcode) body.barcode = payload.barcode
    const res = await post<any>(INBOUND_ENDPOINTS.recognize, body, {
      baseURL: API_BASE_URL,
      headers: workerSessionHeaders(),
    })
    return toResponse<RecognizeLike>(res, '识别失败，请重试或手工录入')
  } catch (error: any) {
    return failure<RecognizeLike>(error, '识别失败，请重试或手工录入')
  }
}

/**
 * 按**货号 / 色名**搜已有货号（issue #7759；**只读** —— 不建品、不改库存）。
 *
 * 为什么需要它：零命中时页面原来只有一句「请从已有商品里选一个」，而工人面**没有任何可选的地方**。
 * 搜索词由工人自己输入（货号片段或色名片段），服务端在**既有** product_skus 里找。
 */
export async function searchInboundSkus(query: string): Promise<InboundResponse<SkuMatch[]>> {
  try {
    const url = `${INBOUND_ENDPOINTS.search}?q=${encodeURIComponent(query)}`
    const res = await get<any>(url, { baseURL: API_BASE_URL, headers: workerSessionHeaders() })
    return toResponse<SkuMatch[]>(res, '搜索失败，请重试')
  } catch (error: any) {
    return failure<SkuMatch[]>(error, '搜索失败，请重试')
  }
}

/**
 * 供应商档案下拉（issue #10388；**只读**）：只列在用采购供应商。
 * 工人零商家权限码 ⇒ 走 `/api/worker/inbound/suppliers`，由工人 session 准入。
 */
export async function listInboundSuppliers(): Promise<InboundResponse<WorkerInboundSupplierOption[]>> {
  try {
    const res = await get<any>(INBOUND_ENDPOINTS.suppliers, {
      baseURL: API_BASE_URL,
      headers: workerSessionHeaders(),
    })
    return toResponse<WorkerInboundSupplierOption[]>(res, '读取供应商失败，请重试')
  } catch (error: any) {
    return failure<WorkerInboundSupplierOption[]>(error, '读取供应商失败，请重试')
  }
}

/** 建入库单草稿（**不动库存**；带幂等键：手机重试不会建出两张单） */
export async function createInboundDraft(
  payload: InboundDraftRequest,
  requestId?: string,
): Promise<InboundResponse<InboundDraftView>> {
  try {
    const res = await post<any>(INBOUND_ENDPOINTS.drafts, payload, {
      baseURL: API_BASE_URL,
      headers: { [INBOUND_IDEMPOTENCY_HEADER]: requestId || newInboundRequestId(), ...workerSessionHeaders() },
    })
    return toResponse<InboundDraftView>(res, '建单失败，请重试')
  } catch (error: any) {
    return failure<InboundDraftView>(error, '建单失败，请重试')
  }
}

/**
 * 提交过账（**过账才动库存**；不可逆）。
 *
 * 🔴 `confirmed: true` 是服务端要求的**人工确认标记**（缺它 ⇒ 409）。这个字段**不是装饰**：
 * §6.5「不做免确认」靠它区分「工人确认过」与「跳过确认的提交」。
 */
export async function postInboundDraft(
  draftId: string,
  requestId?: string,
): Promise<InboundResponse<InboundDraftView>> {
  try {
    const url = INBOUND_ENDPOINTS.draftPost.replace('{id}', encodeURIComponent(draftId))
    const res = await post<any>(
      url,
      { confirmed: true },
      {
        baseURL: API_BASE_URL,
        headers: {
          [INBOUND_IDEMPOTENCY_HEADER]: requestId || newInboundRequestId(),
          ...workerSessionHeaders(),
        },
      },
    )
    return toResponse<InboundDraftView>(res, '过账失败，请重试')
  } catch (error: any) {
    return failure<InboundDraftView>(error, '过账失败，请重试')
  }
}

/** 按短码读标签详情（50×80mm 渲染所需的全部业务字段；跨租户 404 / 已撤销 410） */
export async function getInboundLabel(shortCode: string): Promise<InboundResponse<InboundLabelView>> {
  try {
    const url = INBOUND_ENDPOINTS.labelDetail.replace('{shortCode}', encodeURIComponent(shortCode))
    const res = await get<any>(url, { baseURL: API_BASE_URL, headers: workerSessionHeaders() })
    return toResponse<InboundLabelView>(res, '读标签详情失败，请重试')
  } catch (error: any) {
    return failure<InboundLabelView>(error, '读标签详情失败，请重试')
  }
}

/**
 * **打印留痕**（`print_count` 原子自增 + `audit_logs`）—— 设备侧打印**前**必调。
 *
 * 返回值里的 `printCount` 是**服务端读数**（第几次）：前端**原样展示**，不本地计数。
 */
export async function recordInboundLabelPrint(
  shortCode: string,
): Promise<InboundResponse<{ shortCode: string; printCount: number }>> {
  try {
    const url = INBOUND_ENDPOINTS.labelPrint.replace('{shortCode}', encodeURIComponent(shortCode))
    const res = await post<any>(url, {}, { baseURL: API_BASE_URL, headers: workerSessionHeaders() })
    return toResponse<{ shortCode: string; printCount: number }>(res, '打印留痕失败，请重试')
  } catch (error: any) {
    return failure<{ shortCode: string; printCount: number }>(error, '打印留痕失败，请重试')
  }
}

export default {
  INBOUND_ENDPOINTS,
  INBOUND_IDEMPOTENCY_HEADER,
  newInboundRequestId,
  uploadInboundPhoto,
  recognizeInbound,
  createInboundDraft,
  postInboundDraft,
  getInboundLabel,
  recordInboundLabelPrint,
  searchInboundSkus,
  listInboundSuppliers,
}
