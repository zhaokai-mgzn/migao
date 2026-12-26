'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Image from 'next/image'
import { Image as ImageIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { toastRequestError } from '@/lib/api-error'
import { resolveImageUrl } from '@/lib/utils'
import { imageRecognizeApi, uploadApi } from '@/lib/api'
import type { RecognizedField } from '@/lib/api'
import {
  filledFields,
  hasReference,
  MAX_RECOGNIZE_IMAGES,
  RECOGNIZE_NO_REASON,
  RECOGNIZE_SOURCE_TAG,
  referenceFields,
  type PageFillLineItem,
} from '@/lib/image-recognize'
import { parseDeclaredFacts } from '@/lib/declared-facts'
import FormInterpretCard, { type FormInterpretFields } from './FormInterpretCard'

/** 识别不出来时的统一提示（degraded 与「零个可用字段」两种情形同一条） */
export const RECOGNIZE_EMPTY_MESSAGE = '未识别到可用字段，请手工填写或换一张更清晰的图片'

/** 解读模式失败时的**可行动**文案（失败不能只说「失败」——要告诉商家下一步能做什么） */
export const INTERPRET_FAILURE_MESSAGE = '识别或解读失败，可重试或手工填写'
/** 解读回了计划但一个字段都没有（同样必须可行动，且**不渲染空卡片**） */
export const INTERPRET_EMPTY_MESSAGE = '这次没有可填的字段，可重试或手工填写'
/** 选图后的上传失败：草稿不成立，但可以重选（#9856） */
export const UPLOAD_FAILURE_MESSAGE = '图片上传失败，请重试'

interface ImageRecognizeButtonProps {
  targetType: 'product' | 'order'
  /**
   * 回传**有值**的字段候选（空值字段 —— 内核有意留空 —— 不在这里）；
   * **另带**「参考字段」（`reference`，issue #6529）：它们 `value` 为空、**不进表单**，
   * 调用方只用来「按名称查目录 / 展示」（订单侧明细就是这样拿到「目录里没有这个商品」的）。
   */
  onRecognized: (
    fields: RecognizedField[],
    /**
     * 计划的**行级结构**（issue #9677；只有订单侧 `interpret` 路径会给）——
     * 每行名称 / 数量 / 帘宽 / 帘高，供调用方按行落值（不猜、不自动建行）。
     */
    meta?: { lineItems?: PageFillLineItem[] },
  ) => void
  /**
   * 「识别 + **一次性**推理」模式（issue #6367 包 P3；建品页用）。
   *
   * 打开后：按钮旁多一个**可选的一句话要求**输入框与一个「生成」按钮：
   * 选图只上传并保留草稿（**不立刻识别**）；点「生成」才把草稿 URL + 那句话送
   * `imageRecognizeApi.interpret`（不是 `recognize`），结果先落成**内嵌卡片**
   * （分段 + 每格可勾选；商家写的那句话里的字面事实另成 `[商家填写]` 一段，issue #7528），
   * 由商家点「一键填入」才进表单 ——
   * 一次性、不留上下文、不追加轮次；改那句文字后再点「生成」复用已上传图片（不重传，#9856）。
   *
   * 缺省 = **纯识别链路**（`imageRecognizeApi.recognize`，一次 vision、结果直接回传）。
   * 现行两个页面（建品 / 建单）都显式传 `interpret`；不传的调用方仍走纯识别 ——
   * 防「必须有 LLM 才能用」那条判据（识别内核不依赖这条推理链）。
   */
  interpret?: boolean
  className?: string
}

/**
 * 预填来源徽标（`[图片识别]`）。
 *
 * 放在本文件是为了**不新增文件**：徽标文案与 `recognized-marker-*` testid 只有这一份实现，
 * 建品页（`ProductForm` 的 `FieldRow`）与建单页（收货信息四个字段）共用它。
 */
export function RecognizedBadge({ fieldKey }: { fieldKey: string }) {
  return (
    <span
      data-testid={`recognized-marker-${fieldKey}`}
      className="ml-1.5 inline-block align-middle whitespace-nowrap rounded border border-primary-200 bg-primary-50 px-1 text-[10px] leading-4 text-primary-600"
    >
      {RECOGNIZE_SOURCE_TAG}
    </span>
  )
}

/**
 * 「拍照 / 上传图片」+「生成」入口（issue #5321 包 1「页面快通道」；#9856 两段式）。
 *
 * 链路：选图 → `uploadApi.uploadImage`（既有上传）→ 识别 → 字段候选。
 * `interpret` 打开时走 {@link ImageRecognizeButtonProps.interpret} 描述的那条一次性推理链路；
 * #9856 起该链路拆成**两步**：选图只上传并保留草稿，点「生成」才调 `interpret`；
 * 改「补充一句」后再点「生成」复用已上传 URL（不重新上传）。
 *
 * 🔴 **绝不落库**：本组件只把识别到的字段**回传**给调用方填表，
 * **不发起任何 create/update/提交**（不碰 `productApi.createProduct` / `orderApi.createOrder`，
 * 也不提交任何 form）——「识别结果只填表，提交永远是人的动作」。
 * 两条链路共用这一点：解读模式同样只调 `onRecognized`（由结果卡的「一键填入」触发）。
 */
export default function ImageRecognizeButton({
  targetType,
  onRecognized,
  interpret = false,
  className,
}: ImageRecognizeButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fields, setFields] = useState<RecognizedField[]>([])
  // 解读模式的状态：那句可选要求 / 结果计划 / 缩略图 / 可行动的失败文案
  const [hint, setHint] = useState('')
  const [plan, setPlan] = useState<FormInterpretFields | null>(null)
  // 计划的**行级结构**（issue #9677）：与逐格 fields 分开存 —— 它驱动的不是某一格，而是「按行落值」
  const [lineItemsOfPlan, setLineItemsOfPlan] = useState<PageFillLineItem[]>([])
  const [imageUrl, setImageUrl] = useState('')
  const [failure, setFailure] = useState('')
  // #9856：已选图片的**草稿**（上传后的 URL，换图前一直有效）。改补充说明 / 再点生成都复用它。
  const [draftUrls, setDraftUrls] = useState<string[]>([])
  // 每次生成自增：结果卡按它换 key ⇒ 新一次生成清掉旧卡片的勾选状态
  const [generationSeq, setGenerationSeq] = useState(0)
  // 商家那句话里的**字面事实**（货号 / 门幅 / 颜色命名规则 / 规格属性，issue #7528）：
  // 确定性解析、零 LLM —— 与「推理结果」是两件事，所以单独算、单独成段（来源 `[商家填写]`）。
  // 商家改了那句话，这一段会**立刻**跟着变（不必再跑一次识别）。
  const declaredFacts = useMemo(() => parseDeclaredFacts(hint), [hint])
  /**
   * 结果卡的落点：建品页 `ProductForm` 的 `pf-interpret-slot`、建单页的 `of-interpret-slot`。
   *
   * 🔴 为什么走 portal：改前卡片是按钮的**兄弟节点**，而按钮被页面注入在标题行的**右侧栏**
   * （`pf-title-actions`）⇒ 卡片只能缩在 ~288px 的窄条里（用户 2026-11-06 反馈「竖版窄条非常
   * 占版面」）。挂到专属落点后，卡片铺成表单级整行宽，字段才能横向铺开。
   * 找不到落点时（独立复用 / 组件测试）退回内嵌形态，行为不变。
   */
  const [cardSlot, setCardSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setCardSlot(
      document.querySelector<HTMLElement>(
        '[data-testid="pf-interpret-slot"], [data-testid="of-interpret-slot"]',
      ),
    )
  }, [])

  /** 逐张上传，全部成功才返回 URL 清单（任何一张失败 ⇒ 整次选图不成立） */
  const uploadFiles = async (files: File[]): Promise<string[] | null> => {
    const uploads = await Promise.all(files.map((file) => uploadApi.uploadImage(file)))
    const urls = uploads
      .map((uploadRes) => uploadRes.data.data?.url)
      .filter((url): url is string => Boolean(url))
    return urls.length === files.length ? urls : null
  }

  /**
   * 选图 → 逐张上传 → **一次**识别 / 推理（issue #9666）。
   *
   * 多图是契约内的能力（`images` = 1..3 张）：手写单常分页拍，逐张识别会各跑一次模型，
   * 还会让尺寸落行错位 ⇒ 这里一次选、一次传完、一次问模型。超过上限**取前 3 张并提示**
   * （不静默丢，也不拿第 4 张白烧一次调用）。
   *
   * #9856：`interpret` 模式下选图只**上传并保留草稿**，**不**调 `interpret` ——
   * 识别 / 解读由「生成」按钮触发；纯识别链路（不传 `interpret`）保持原来的即时识别。
   */
  const handleFiles = async (picked: File[]) => {
    const files = picked.slice(0, MAX_RECOGNIZE_IMAGES)
    if (picked.length > MAX_RECOGNIZE_IMAGES) {
      toast.info(`最多识别 ${MAX_RECOGNIZE_IMAGES} 张图，已取前 ${MAX_RECOGNIZE_IMAGES} 张`)
    }
    if (files.length === 0) return

    if (interpret) {
      // 新的一次选图 = 新草稿：旧结果作废（不让人把旧图结果填进新图），旧失败文案也清掉
      setUploading(true)
      setDraftUrls([])
      setPlan(null)
      setLineItemsOfPlan([])
      setImageUrl('')
      setFailure('')
      try {
        const urls = await uploadFiles(files)
        if (!urls) {
          setFailure(UPLOAD_FAILURE_MESSAGE)
          toast.error(UPLOAD_FAILURE_MESSAGE)
          return
        }
        setDraftUrls(urls)
      } catch (error) {
        setFailure(UPLOAD_FAILURE_MESSAGE)
        toastRequestError(error, UPLOAD_FAILURE_MESSAGE)
      } finally {
        setUploading(false)
      }
      return
    }

    setLoading(true)
    try {
      const urls = await uploadFiles(files)
      if (!urls) {
        toast.error('图片上传失败，请重试')
        return
      }
      const res = await imageRecognizeApi.recognize(targetType, urls)
      const result = res.data.data
      const all = result?.fields || []
      const usable = filledFields(all)
      setFields(all)
      if (!result || result.degraded || usable.length === 0) {
        toast.error(RECOGNIZE_EMPTY_MESSAGE)
        return
      }
      onRecognized([...usable, ...referenceFields(all)])
    } catch (error) {
      // 后端错误已由 request.ts 拦截器统一提示；这里只兜底未经拦截器的异常
      toastRequestError(error, '图片识别失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  /**
   * 「生成」= 用**已选草稿图** + 当前「补充一句」跑一次 `interpret`（#9856）。
   *
   * 🔴 只复用 `draftUrls`（上传只发生一次）：改文字后再点生成不会重新上传；
   * 仍是一次性、不留上下文 —— 每次点生成都是一份新的字段计划，由「一键填入」决定进不进表单。
   */
  const handleGenerate = async () => {
    if (!interpret || draftUrls.length === 0 || uploading || loading) return
    setLoading(true)
    setFailure('')
    // 旧结果先清掉：生成中 / 失败时都不留一张可能被误填的旧卡片
    setPlan(null)
    setLineItemsOfPlan([])
    setImageUrl('')
    try {
      // 图 + 商家那句话 → 字段计划（每格的来源由服务端标注：抄的 / 推的）。
      // 空串提示由 `lib/api.ts` 统一丢掉该键（这里原样透传，不重复一份规则）。
      const res = await imageRecognizeApi.interpret(targetType, draftUrls, hint)
      const result = res.data.data
      if (!result || !Array.isArray(result.fields) || result.fields.length === 0) {
        setFailure(INTERPRET_EMPTY_MESSAGE)
        return
      }
      // 缩略图取**第一张**：就是这次识别用的那张（不是另拍的，也不是装饰）
      setImageUrl(draftUrls[0])
      setPlan(result.fields)
      setLineItemsOfPlan(result.line_items ?? [])
      setGenerationSeq((n) => n + 1)
    } catch (error) {
      setFailure(INTERPRET_FAILURE_MESSAGE)
      toastRequestError(error, '图片识别失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  // 结果卡：不是弹窗、不是对话、不留上下文（挂到落点时铺成整行宽；否则内嵌在按钮下方）
  const interpretCard =
    interpret && plan && imageUrl ? (
      <FormInterpretCard
        key={`${imageUrl}:${generationSeq}`}
        imageUrl={imageUrl}
        fields={plan}
        facts={declaredFacts}
        onFill={(picked) => onRecognized(picked, { lineItems: lineItemsOfPlan })}
      />
    ) : null

  // 已选草稿（生成前 / 重新生成中）：缩略图 + 一句状态，让人看得见「图还留着，改字不用重选」
  const draftPreview =
    interpret && draftUrls.length > 0 && !plan ? (
      <div
        data-testid="image-recognize-draft"
        className="w-full rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          {draftUrls.map((url, index) => (
            <Image
              key={`${url}:${index}`}
              src={resolveImageUrl(url)}
              alt={`已选图片 ${index + 1}`}
              width={36}
              height={36}
              unoptimized
              data-testid={`image-recognize-draft-thumb-${index}`}
              className="h-9 w-9 shrink-0 rounded border border-neutral-200 object-cover"
            />
          ))}
          <span
            data-testid="image-recognize-draft-summary"
            // issue #10563 F9：浅底信息性文字 ≥ AA ⇒ neutral-600（不再用 500）
            className="text-xs leading-5 text-neutral-600"
          >
            已选 {draftUrls.length} 张，点「生成」开始识别（改补充说明无需重选图）
          </span>
        </div>
      </div>
    ) : null

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => inputRef.current?.click()}
          loading={uploading}
          disabled={loading}
          data-testid="image-recognize-button"
        >
          <ImageIcon className="w-4 h-4 mr-1.5" />
          拍照 / 上传图片
        </Button>
        {interpret && (
          <>
            {/* 一句可选要求（如「客厅雪尼尔，韩褶，遮光」）：只喂给这一次生成，不留上下文 */}
            <input
              type="text"
              value={hint}
              maxLength={200}
              onChange={(e) => setHint(e.target.value)}
              placeholder="补充一句（可选）：如 客厅用、韩褶、遮光"
              aria-label="补充一句要求（可选）"
              data-testid="image-recognize-hint"
              // issue #10563 F9：placeholder 也是浅底信息性文字 ⇒ ≥ AA（neutral-600）
              className="h-9 w-40 rounded-lg border border-neutral-300 px-2.5 text-xs text-neutral-700 placeholder:text-neutral-600 focus:border-primary-400 focus:outline-none xl:w-44 2xl:w-56"
            />
            {/* issue #10563 F12：识别「生成」是辅助动作，不是页面主提交 ⇒ secondary
                （建品 / 建单两页的页面级唯一 primary 分别留给「提交并上架」/「提交订单」） */}
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleGenerate()}
              loading={loading}
              disabled={draftUrls.length === 0 || uploading}
              data-testid="image-recognize-generate"
            >
              生成
            </Button>
          </>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="image-recognize-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          // 清空 value：同一张图再选一次也要能触发 onChange
          e.target.value = ''
          if (files.length > 0 && !uploading && !loading) void handleFiles(files)
        }}
      />
      {failure && (
        <p data-testid="image-recognize-failure" className="mt-2 text-xs leading-5 text-red-600">
          {failure}
        </p>
      )}
      {draftPreview && (cardSlot ? createPortal(draftPreview, cardSlot) : draftPreview)}
      {interpretCard && (cardSlot ? createPortal(interpretCard, cardSlot) : interpretCard)}
      {fields.length > 0 && (
        <div
          data-testid="image-recognize-result"
          className="mt-2 space-y-0.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2"
        >
          {/* 逐字段来源：有值的标 `[图片识别]`，留空的连内核给的原因一起显示（不写进表单）；
              「参考」（图上读到、没采纳）**单独一行**如实说清 —— 它同样不写进表单 */}
          {fields.map((f) => (
            <div key={f.key}>
              <p
                data-testid={`image-recognize-field-${f.key}`}
                className="text-xs leading-5 text-neutral-600"
              >
                {typeof f.value === 'string' && f.value.trim() !== ''
                  ? `${RECOGNIZE_SOURCE_TAG} ${f.label}：${f.value}`
                  : `${f.label}：未识别（${f.reason || RECOGNIZE_NO_REASON}）`}
              </p>
              {hasReference(f) && (
                <p
                  data-testid={`image-recognize-reference-${f.key}`}
                  className="text-xs leading-5 text-amber-700"
                >
                  图上读到（未采纳，仅供查目录）：{f.reference}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
