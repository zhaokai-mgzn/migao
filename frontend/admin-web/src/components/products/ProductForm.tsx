'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, RotateCcw, Settings2, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Input, Loading, Modal, NumberInput, Select } from '@/components/ui'
import ImageUploader from './ImageUploader'
import ProductImageAI from './ProductImageAI'
import SkuMatrix from './SkuMatrix'
import ProductAttributes from './ProductAttributes'
import RichTextEditor from './RichTextEditor'
import CategoryTree from './CategoryTree'
import CategoryDialog from './CategoryDialog'
import { RecognizedBadge } from '@/components/image-recognize/ImageRecognizeButton'
import { InterpretedBadge } from '@/components/image-recognize/InterpretedBadge'
import { categoryApi } from '@/lib/api'
import { ROLL_LENGTH_FORM_NOTE, ROLL_LENGTH_HINT, ROLL_LENGTH_LABEL, STOCK_UNIT } from '@/lib/product-roll-length'
import { validateProductForm, derivePrice } from '@/lib/product-utils'
import { toChineseSpecKeys, SPEC_EN_TO_CN } from '@/lib/attribute-keys'
import type {
  ProductFormData,
  ProductStatus,
  Category,
  ProductColor,
  ProductSku,
  SellingMethod,
  StockDeductionMode,
  CategoryFormData,
} from '@/types'
import { SellingMethodLabels } from '@/types'

interface ProductFormProps {
  initialData?: Partial<ProductFormData>
  /**
   * 表单提交回调。第二个参数为提交按钮决策的目标状态。
   */
  onSubmit: (data: ProductFormData, targetStatus: ProductStatus) => Promise<void>
  submitText?: string
  /**
   * 已被**图片识别**预填的字段键（issue #5321 包 1）—— **可选**，只影响渲染：
   * 在对应字段旁显示 `[图片识别]` 徽标提醒商家复核，**不参与提交**（不新增/不改任何载荷字段）。
   */
  recognizedFields?: string[]
  /**
   * 已被**生意管家解读 / 推荐**预填的字段键（issue #5368 包 2 · Agent 深通道）—— **可选**，
   * 只影响渲染：在对应字段旁显示 `[生意管家解读]` 徽标。
   *
   * 🔴 与 {@link ProductFormProps.recognizedFields} **必须是两枚不同的徽标**：
   * 「图上抄下来的」与「生意管家推的」可信度不同，标注相同 ⇒ 商家无从判断该信哪一格
   * （同一格只挂一枚：调用方把解读键从 `recognizedFields` 里摘掉后再传）。
   * 同样**不参与提交**（不新增/不改任何载荷字段）。
   */
  interpretedFields?: string[]
  /**
   * 标题卡片**标题行右侧**的动作槽（issue #5918）—— 页面级动作（如「拍照 / 上传识别」）由调用方
   * 注入，落点固定在标题卡片内、「重置」之前（识别在前）。
   *
   * 🔴 为什么不让页面自己渲染：改前正是页面把它渲染成一个**游离在卡片之外**的独立容器
   * （页面底色上、`pt-4` 的一段空白里），而建单页的**同一个组件**在「商品信息」卡标题行里
   * ⇒ 同一个入口两种版式。槽位把「落点」交给卡片决定，页面只负责内容与回调。
   */
  titleActions?: React.ReactNode
}

// 字段在 DOM 中的可滚动锚点 ID
const ANCHORS = {
  name: 'pf-name',
  skuCode: 'pf-sku-code',
  unit: 'pf-unit',
  categoryId: 'pf-category',
  images: 'pf-images',
  // 售卖方式 / 卷长已上移为**商品基础属性**（不再是 SKU 矩阵里的维度）
  sellingMethods: 'pf-selling-methods',
  rollLengthM: 'pf-roll-length',
  colors: 'pf-colors',
  doorWidths: 'pf-door-widths',
  // #2908: skus 错误锚点指向 SkuMatrix 内警示横幅本身（否则滚到矩阵顶部，
  // 表格下方的小字提示仍可能不可见）
  skus: 'pf-skus-error',
} as const

/**
 * 售卖方式选项（**商品级基础属性**）。
 *
 * ⚠️ 它不是 SKU 的组合项：SKU 由 **颜色 × 门幅** 组成（唯一键 `(product_id, color_id, door_width)`）。
 * 用户裁定（2026-09）：「商品的售卖方式整卷/散件不能作为 SKU 的组合项，只能作为基础属性」。
 */
const SELLING_METHOD_OPTIONS: SellingMethod[] = ['bulk_cut', 'full_roll']

// 扁平化分类树为下拉选项
function flattenCategories(
  categories: Category[],
  level = 0
): { value: string; label: string }[] {
  const result: { value: string; label: string }[] = []
  for (const cat of categories) {
    const prefix = '\u00A0\u00A0'.repeat(level)
    result.push({
      value: cat.id,
      label: `${prefix}${level > 0 ? '└ ' : ''}${cat.name}`,
    })
    if (cat.children && cat.children.length > 0) {
      result.push(...flattenCategories(cat.children, level + 1))
    }
  }
  return result
}

const TITLE_MAX = 60
/** 主图 / 详情图张数上限 —— 上传控件与 AI 落位共用这一份（避免「控件 5 张、落位按 9 张算」这类漂移）。 */
const MAIN_IMAGE_MAX = 5
const DETAIL_IMAGE_MAX = 9
const DEFAULT_FORM: ProductFormData = {
  name: '',
  sku: '',
  skuCode: '',
  brand: '',
  categoryId: '',
  description: '',
  pricingType: 'fixed',
  price: 0,
  costPrice: undefined,
  unit: '',
  stockDeductionMode: 'on_place',
  allowReturnRestock: false,
  status: 'draft',
  images: [],
  detailImages: [],
  specifications: {},
  colors: [],
  sellingMethods: [],
  rollLengthM: null,
  doorWidths: [],
  skus: [],
}

export default function ProductForm({
  initialData,
  onSubmit,
  submitText,
  recognizedFields,
  interpretedFields,
  titleActions,
}: ProductFormProps) {
  const router = useRouter()
  const [submitting, setSubmitting] = useState<ProductStatus | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  // 校验结果的**同步**副本：`handleSaveDraftAndLeave` 要在 `handleSubmit` 返回后立刻读到
  // 刚落进去的错误（`setErrors` 是异步的，同 tick 读 state 读到的是旧值）—— issue #6662 判据 ②
  const errorsRef = useRef<Record<string, string>>({})
  const formRef = useRef<HTMLDivElement>(null)
  const isEdit = !!initialData

  // 图片识别预填的字段键（issue #5321）——只驱动 `[图片识别]` 徽标；规格属性用表单内部的英文 key
  const recognized = recognizedFields || []
  const recognizedSpecKeys = Object.keys(SPEC_EN_TO_CN).filter((k) => recognized.includes(k))
  // 生意管家解读来源的键（issue #5368 包 2）：另一枚徽标、另一套配色 —— 与识别徽标不可混同
  const interpreted = interpretedFields || []
  const interpretedSpecKeys = Object.keys(SPEC_EN_TO_CN).filter((k) => interpreted.includes(k))

  // #1403: 管理分类弹窗状态
  const [catModalOpen, setCatModalOpen] = useState(false)
  const [catModalLoading, setCatModalLoading] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [catDialogOpen, setCatDialogOpen] = useState(false)
  const [catDeleteTarget, setCatDeleteTarget] = useState<Category | null>(null)
  const [catDeleting, setCatDeleting] = useState(false)

  // ---- 离开确认：脏状态追踪 ----
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  const [showLeaveModal, setShowLeaveModal] = useState(false)
  const pendingNavRef = useRef<string | null>(null)
  const [draftSaving, setDraftSaving] = useState(false)
  // 「存草稿并离开」失败时列进弹窗的错误清单（issue #6662 判据 ②）——空数组 = 没失败过
  const [leaveSaveErrors, setLeaveSaveErrors] = useState<string[]>([])
  const bypassGuardRef = useRef(false)

  const markClean = useCallback(() => {
    dirtyRef.current = false
    setDirty(false)
  }, [])

  const [form, setForm] = useState<ProductFormData>({
    ...DEFAULT_FORM,
    ...initialData,
  })

  // 加载分类
  useEffect(() => {
    const load = async () => {
      try {
        const catRes = await categoryApi.getCategories()
        setCategories(catRes.data.data || [])
      } catch (e) {
        // Errors handled by API layer
      }
    }
    load()
  }, [])

  /**
   * 编辑场景同步 initialData —— **按「内容」同步，不按对象身份**（issue #7720）。
   *
   * 🔴 改前按对象身份（`[initialData]`）触发：调用方 `/products/[id]/edit` 每次渲染都新建一个
   * `initialData` 字面量 ⇒ **父组件任何一次重渲染**都会把表单 merge 回服务端旧值 ——
   * 商家刚填的字、以及 AI 生图刚落位的图片位都会被抹掉（2026-10-25 线上实证：生成图 10:57 落位、
   * 10:58 保存时载荷里已没有它 ⇒ #7533 的落位修复在真实编辑页上「看着没生效」）。
   *
   * 按内容比较：同一次加载的 `initialData` 无论渲染多少遍签名都不变 ⇒ 不覆盖；
   * 真换了商品 / 服务端真刷新出不同内容 ⇒ 签名变了 ⇒ 照旧同步。
   */
  const initialSignatureRef = useRef<string | null>(null)
  useEffect(() => {
    if (!initialData) return
    const signature = JSON.stringify(initialData)
    if (initialSignatureRef.current === signature) return
    initialSignatureRef.current = signature
    setForm((prev) => ({ ...prev, ...initialData }))
  }, [initialData])

  const updateField = <K extends keyof ProductFormData>(
    key: K,
    value: ProductFormData[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    dirtyRef.current = true
    setDirty(true)
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  const updateMany = (patch: Partial<ProductFormData>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    dirtyRef.current = true
    setDirty(true)
    if (Object.keys(patch).some((k) => errors[k])) {
      setErrors((prev) => {
        const next = { ...prev }
        Object.keys(patch).forEach((k) => delete next[k])
        return next
      })
    }
  }

  /**
   * AI 生成图落位（issue #7533 / #7773）：**只追加，不覆盖**。
   *
   * 用户 2026-10-25 18:00 逐字：「生图不能保存到详情图，主图可以，生成的图片不要直接覆盖，
   * 默认添加到主图或者详情图」。改前两条都是「覆盖」语义，都会吃掉商家已有的图：
   *   ① 主图写进 `images[0]`（抢封面，把商家自己的封面挤到第 2 位，满 5 张时还会静默丢掉末位）；
   *   ② 「再生成一张」按 `replaceUrl` 把上一张从**两个列表里都摘掉** ⇒ 先出详情图、再出主图，
   *      详情图那张会被悄悄删掉（用户看到的「详情图存不下来」）。
   * 现在：主图追加到主图末尾、细节/工艺/场景追加到详情图末尾，**任何一张都不会被摘掉**。
   *
   * 容量沿用既有口径（主图 5 / 详情图 9）：满了 ⇒ 返回 false，由调用方面向商家提示「先删一张」，
   * **不**静默 slice 丢图。
   *
   * 🔴 仍走**函数式**更新：生图要 1~2 分钟，落位发生在那之后 —— 若按点击时的 `form` 快照计算，
   * 这期间商家新加 / 删除的图会被覆盖（删掉的图复活、新图丢失）。判据见
   * `ProductFormAIImage.test.tsx` 的「生成中改过图片列表」。
   */
  const applyAiImage = (slot: 'main' | 'detail', url: string): boolean => {
    const target = slot === 'main' ? form.images || [] : form.detailImages || []
    const max = slot === 'main' ? MAIN_IMAGE_MAX : DETAIL_IMAGE_MAX
    if (target.length >= max) return false
    setForm((prev) => {
      const images = prev.images || []
      const detailImages = prev.detailImages || []
      if (slot === 'main') {
        if (images.length >= MAIN_IMAGE_MAX) return prev
        return { ...prev, images: [...images, url] }
      }
      if (detailImages.length >= DETAIL_IMAGE_MAX) return prev
      return { ...prev, detailImages: [...detailImages, url] }
    })
    dirtyRef.current = true
    setDirty(true)
    // 落位后「请上传商品主图」这类错误立即失效（与 updateField 同一口径）
    setErrors((prev) => {
      if (!prev.images) return prev
      const next = { ...prev }
      delete next.images
      return next
    })
    return true
  }

  const titleCount = form.name.length

  const categoryOptions = useMemo(
    () => flattenCategories(categories),
    [categories]
  )

  // ========== 表单校验 ==========

  const scrollToFirstError = (errorKeys: string[]) => {
    for (const key of errorKeys) {
      const anchorId = ANCHORS[key as keyof typeof ANCHORS]
      if (!anchorId) continue
      const el = document.getElementById(anchorId)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        break
      }
    }
  }

  const validate = (targetStatus: ProductStatus): boolean => {
    const errs = validateProductForm(form, targetStatus)
    errorsRef.current = errs
    setErrors(errs)
    if (Object.keys(errs).length > 0) {
      scrollToFirstError(Object.keys(errs))
    }
    return Object.keys(errs).length === 0
  }

  // ========== 提交 ==========

  /**
   * `true` = 真的提交成功。
   *
   * 🔴 issue #6662 判据 ②：改前本函数在**校验失败时裸 `return`**（既不抛、也不回值）⇒
   * 调用方 `handleSaveDraftAndLeave` 的 `catch` 永不触发、`finally` 无条件关弹窗
   * ⇒「存草稿并离开」在**最常见路径**（表单本来就不完整）上**谎报已存**。
   * 现在返回值是唯一判据：**没提交成功就是 `false`**，调用方据此决定关不关弹窗。
   */
  const handleSubmit = async (targetStatus: ProductStatus): Promise<boolean> => {
    if (!validate(targetStatus)) return false
    setSubmitting(targetStatus)
    try {
      const payload: ProductFormData = {
        ...form,
        sku: form.skuCode || form.sku,
        // 过滤未选中的空占位值，保证后端拿到干净数据
        sellingMethods: (form.sellingMethods || []).filter(Boolean),
        // 1 卷 = 多少米（商品货号级基础参数）—— **顶层**提交，未配置即 null
        rollLengthM: form.rollLengthM ?? null,
        doorWidths: (form.doorWidths || []).filter(Boolean),
        price: derivePrice(form.skus || [], form.price),
        status: targetStatus,
        // 提交归一化：表单内部英文 key（weight/...）→ 落库中文 key（克重/...），
        // 与 ai-agent 建品风格统一，详情页天然中文展示（issue #3044）
        specifications: toChineseSpecKeys(form.specifications || {}),
      }
      await onSubmit(payload, targetStatus)
      const labelMap: Record<ProductStatus, string> = {
        on_sale: '已上架',
        under_review: '已提交审核',
        draft: '已存为草稿',
        off_sale: '已下架',
      }
      toast.success(labelMap[targetStatus])
      bypassGuardRef.current = true
      markClean()
      router.push('/products')
      return true
    } catch (error) {
      console.error(`保存商品失败 (${targetStatus}):`, error)
      // Axios 错误已在 request.ts 响应拦截器中统一弹 toast，
      // 此处仅对非 Axios 错误（如 JS 异常）做兜底提示，避免重复弹框
      if (error instanceof Error && !(error as any).isAxiosError) {
        toast.error(error.message || '保存失败，请重试')
      }
      return false
    } finally {
      setSubmitting(null)
    }
  }

  // ========== 重置 ==========

  const handleReset = () => {
    if (!confirm('确定要重置当前表单吗？已填写的内容将被清空。')) return
    setForm({ ...DEFAULT_FORM, ...(initialData || {}) })
    setErrors({})
    markClean()
    toast.info('表单已重置')
  }

  // ---- 离开确认：拦截导航 ----

  useEffect(() => {
    if (!dirty) return

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)

    window.history.pushState({ __leave_block: true }, '', window.location.href)
    const onPopState = () => {
      if (bypassGuardRef.current) { bypassGuardRef.current = false; return }
      window.history.pushState({ __leave_block: true }, '', window.location.href)
      pendingNavRef.current = '__back__'
      setShowLeaveModal(true)
    }
    window.addEventListener('popstate', onPopState)

    const onClick = (e: MouseEvent) => {
      if (bypassGuardRef.current) { bypassGuardRef.current = false; return }
      const el = (e.target as HTMLElement).closest('a')
      if (!el) return
      const href = el.getAttribute('href')
      if (!href) return
      if (href.startsWith('http') || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return
      const current = window.location.pathname + window.location.search
      if (href === current || href === window.location.pathname) return
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation()
      pendingNavRef.current = href
      setShowLeaveModal(true)
    }
    document.addEventListener('click', onClick, true)

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('popstate', onPopState)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty])

  const handleLeaveWithoutSaving = () => {
    bypassGuardRef.current = true
    markClean()
    setShowLeaveModal(false)
    const target = pendingNavRef.current
    pendingNavRef.current = null
    if (target === '__back__') window.history.back()
    else if (target) router.push(target)
  }

  /**
   * 「存草稿并离开」。
   *
   * 🔴 issue #6662 判据 ②：**只有真提交成功才关弹窗并离开**。改前是
   * 改前形态：`try`/`catch` 之后**无条件关弹窗**（把关闭写在 `finally` 里）——
   * 而校验失败走的是裸 `return`（不抛异常）⇒ 关弹窗照旧执行 ⇒
   * **弹窗关了、草稿没存、人也没离开**（商家以为存上了）。
   *
   * 失败时：弹窗保持打开 + `leaveSaveErrors` 逐条列出还差什么（**指向行动**），
   * 并明确「草稿未保存」——绝不谎报。
   */
  const handleSaveDraftAndLeave = async () => {
    setDraftSaving(true)
    setLeaveSaveErrors([])
    try {
      const ok = await handleSubmit('draft')
      if (ok) {
        setShowLeaveModal(false)
        return
      }
      if (dirtyRef.current) {
        // 未保存（页面上）⇒ 把还差的必填项逐条带进弹窗（商家不用关掉弹窗去猜）
        setLeaveSaveErrors(Object.values(errorsRef.current))
      }
    } finally {
      // ⚠️ 这里**不**关弹窗：关闭的唯一依据是「提交成功」（上面那条 return）
      setDraftSaving(false)
    }
  }

  // ========== 管理分类弹窗 (#1403) ==========

  const openCatModal = async () => {
    setCatModalOpen(true)
    setCatModalLoading(true)
    try {
      const res = await categoryApi.getCategories()
      setCategories(res.data.data || [])
    } catch (e) {
      // Error handled by API layer
    } finally {
      setCatModalLoading(false)
    }
  }

  const handleCatAdd = () => {
    setEditingCategory(null)
    setCatDialogOpen(true)
  }

  const handleCatEdit = (category: Category) => {
    setEditingCategory(category)
    setCatDialogOpen(true)
  }

  // issue #2905：上下移动分类（上移/下移后刷新弹窗内列表）
  const handleCatMoveUp = async (category: Category) => {
    try {
      await categoryApi.moveCategory(category.id, 'up')
      toast.success(`「${category.name}」已上移`)
      const res = await categoryApi.getCategories()
      setCategories(res.data.data || [])
    } catch (e) {
      // Error handled by API layer
    }
  }

  const handleCatMoveDown = async (category: Category) => {
    try {
      await categoryApi.moveCategory(category.id, 'down')
      toast.success(`「${category.name}」已下移`)
      const res = await categoryApi.getCategories()
      setCategories(res.data.data || [])
    } catch (e) {
      // Error handled by API layer
    }
  }

  const handleCatSubmit = async (data: CategoryFormData) => {
    if (editingCategory) {
      await categoryApi.updateCategory(editingCategory.id, data)
      toast.success('分类已更新')
    } else {
      await categoryApi.createCategory(data)
      toast.success('分类已创建')
    }
    const res = await categoryApi.getCategories()
    setCategories(res.data.data || [])
  }

  const handleCatDelete = async () => {
    if (!catDeleteTarget) return
    setCatDeleting(true)
    try {
      await categoryApi.deleteCategory(catDeleteTarget.id)
      toast.success('分类已删除')
      setCatDeleteTarget(null)
      const res = await categoryApi.getCategories()
      setCategories(res.data.data || [])
    } catch (e) {
      // Error handled by API layer
    } finally {
      setCatDeleting(false)
    }
  }

  // ========== 总库存 ==========

  const totalStock = useMemo(() => {
    const list = form.skus || []
    return list.reduce((sum, s) => sum + (Number(s.stock) || 0), 0)
  }, [form.skus])

  // ========== SKU 子组件 ==========

  const skuValue = useMemo(
    () => ({
      colors: form.colors || [],
      doorWidths: form.doorWidths || [],
      skus: form.skus || [],
    }),
    [form.colors, form.doorWidths, form.skus]
  )

  const handleSkuChange = (v: {
    colors: ProductColor[]
    doorWidths: string[]
    skus: ProductSku[]
  }) => {
    updateMany({
      colors: v.colors,
      doorWidths: v.doorWidths,
      skus: v.skus,
    })
  }

  return (
    <div ref={formRef} className="w-full min-w-0 p-4 2xl:p-5">
      {/* ============ 顶部标题栏 ============ */}
      <div
        data-testid="pf-title-card"
        className="px-6 py-4 mb-4 bg-white border border-neutral-200 rounded-lg"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-neutral-900">
            {isEdit ? '编辑商品' : '新增商品'}
          </h2>
          {/* 标题行右侧 = 页面级动作：识别入口（由页面经 `titleActions` 注入，issue #5918）+ 重置 */}
          <div data-testid="pf-title-actions" className="flex items-center gap-2">
            {titleActions}
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-sm text-neutral-600 hover:text-primary-600 hover:bg-neutral-50 rounded transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
        </div>
        {/*
          识别结果卡的落点（横版 · 整行宽）：`ImageRecognizeButton` 用 portal 把卡片投到这里，
          卡片因此**不再挤在标题行的右侧栏**里（改前 `w-72` 竖版窄条，字段一行一个，非常占版面）。
          留空时不占版面；没提供落点的复用方保持内嵌形态（组件测试/别处不受影响）。
        */}
        <div data-testid="pf-interpret-slot" />
      </div>

      {/* #2908: 表单级校验失败汇总提示（提交校验不通过时醒目可见） */}
      {Object.keys(errors).length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 px-4 py-3 mb-4 rounded-lg border border-red-300 bg-red-50"
        >
          <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-red-600" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-red-700 leading-relaxed">
              <span className="font-medium">表单校验未通过：</span>
              还有{' '}
              <span className="font-semibold">{Object.keys(errors).length}</span>{' '}
              处必填内容未完成，请检查标红的字段。
            </p>
          </div>
          <button
            type="button"
            onClick={() => scrollToFirstError(Object.keys(errors))}
            className="shrink-0 h-8 px-3 rounded-md border border-red-300 bg-white text-sm font-medium text-red-600 hover:bg-red-100 transition-colors"
          >
            查看第一处问题
          </button>
        </div>
      )}

      {/* ============ 基础信息 ============ */}
      <Section title="基础信息">
        <div className="space-y-5">
          {/* 商品分类 */}
          <FieldRow label="商品分类" required>
            <div className="flex items-center gap-2">
              <div id={ANCHORS.categoryId} className="max-w-md flex-1">
                <Select
                  options={categoryOptions}
                  placeholder="请选择"
                  value={form.categoryId}
                  onChange={(e) => updateField('categoryId', e.target.value)}
                  error={errors.categoryId}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={openCatModal}
              >
                <Settings2 className="w-3.5 h-3.5 mr-1" />
                管理分类
              </Button>
            </div>
          </FieldRow>

          {/* 商品标题 */}
          <FieldRow
            label="商品标题"
            required
            badge={
              recognized.includes('name') ? (
                <RecognizedBadge fieldKey="name" />
              ) : interpreted.includes('name') ? (
                <InterpretedBadge fieldKey="name" />
              ) : undefined
            }
          >
            <div id={ANCHORS.name} className="relative max-w-3xl">
              <Input
                maxLength={TITLE_MAX}
                placeholder="最多可输入50汉字（100字符）"
                value={form.name}
                onChange={(e) => updateField('name', e.target.value)}
                error={errors.name}
                className="pr-14"
              />
              <span
                className={`absolute right-3 top-2.5 text-xs tabular-nums pointer-events-none ${
                  titleCount > TITLE_MAX ? 'text-red-500' : 'text-neutral-400'
                }`}
              >
                {titleCount}/{TITLE_MAX}
              </span>
            </div>
          </FieldRow>

          {/* 商品主图 */}
          <FieldRow label="商品主图" required alignTop>
            <div id={ANCHORS.images}>
              <p className="text-xs text-neutral-500 mb-2">
                照片要求：比例为 1:1，像素尺寸 1440×1440 及以上；至多可上传 5 张，拖拽可调整顺序
              </p>
              <ImageUploader
                value={form.images}
                onChange={(urls) => updateField('images', urls)}
                max={MAIN_IMAGE_MAX}
                multiple
                showOrderBadge
                confirmRemove
              />
              <ProductImageAI
                sampleImages={Array.from(new Set([...(form.images || []), ...(form.detailImages || [])]))}
                productName={form.name}
                onApplyMain={(url) => applyAiImage('main', url)}
                onApplyDetail={(url) => applyAiImage('detail', url)}
              />
              {errors.images && (
                <p className="text-sm text-red-600 mt-2">{errors.images}</p>
              )}
            </div>
          </FieldRow>

          {/* 商品属性（材质 / 工艺 可由图片识别预填；生意管家解读来源用另一枚徽标） */}
          <FieldRow
            label="商品属性"
            alignTop
            badge={[
              ...recognizedSpecKeys.map((k) => <RecognizedBadge key={`r-${k}`} fieldKey={k} />),
              ...interpretedSpecKeys.map((k) => <InterpretedBadge key={`i-${k}`} fieldKey={k} />),
            ]}
          >
            <ProductAttributes
              value={{
                skuCode: form.skuCode || '',
                brand: form.brand || '',
                unit: form.unit || '',
                specifications: form.specifications || {},
              }}
              onChange={(patch) => updateMany(patch)}
              errors={{ skuCode: errors.skuCode, unit: errors.unit }}
            />
          </FieldRow>

          {/* 售卖方式（**商品级基础属性** —— 用户裁定：整卷/散件不能作为 SKU 的组合项） */}
          <FieldRow label="售卖方式" required alignTop>
            <div id={ANCHORS.sellingMethods} data-testid="pf-selling-methods">
              <div className="flex flex-wrap items-center gap-5 pt-2">
                {SELLING_METHOD_OPTIONS.map((m) => {
                  const checked = (form.sellingMethods || []).includes(m)
                  return (
                    <label
                      key={m}
                      className="inline-flex items-center gap-1.5 text-sm cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="w-4 h-4 rounded border-neutral-300 accent-primary-600"
                        checked={checked}
                        onChange={() =>
                          updateField(
                            'sellingMethods',
                            checked
                              ? (form.sellingMethods || []).filter((x) => x !== m)
                              : [...(form.sellingMethods || []), m]
                          )
                        }
                      />
                      <span className={checked ? 'text-neutral-800' : 'text-neutral-600'}>
                        {SellingMethodLabels[m]}
                      </span>
                    </label>
                  )
                })}
              </div>
              <p className="mt-1.5 text-xs text-neutral-500">
                商品的基础属性（不是 SKU 组合项）：SKU 由「颜色 × 门幅」组成；
                客户下单时可要求优先按整卷发货，订单里再体现分配
              </p>
              {errors.sellingMethods && (
                <p className="text-sm text-red-600 mt-2">{errors.sellingMethods}</p>
              )}
            </div>
          </FieldRow>

          {/* 卷长（商品货号级基础参数）：文案与商品详情页**同源**，见 lib/product-roll-length.ts */}
          <FieldRow label={ROLL_LENGTH_LABEL} alignTop>
            <div id={ANCHORS.rollLengthM} data-testid="pf-roll-length">
              <div className="relative w-44">
                {/* issue #5218 #4：旧形态 `type="number"` + `Number(e.target.value)` 往返 ⇒
                    "0." 这类中间态在浏览器层就丢（受控回写把小数点吞掉）。改用共享 NumberInput。 */}
                <NumberInput
                  min={0}
                  placeholder="未配置"
                  value={form.rollLengthM ?? null}
                  onChange={(v) => updateField('rollLengthM', v)}
                  className="w-full h-9 px-3 pr-8 text-sm rounded border border-neutral-300 bg-white focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400">
                  米
                </span>
              </div>
              <p className="mt-1.5 text-xs text-neutral-500" data-testid="roll-length-hint">
                {ROLL_LENGTH_HINT}。{ROLL_LENGTH_FORM_NOTE}
              </p>
              {errors.rollLengthM && (
                <p className="text-sm text-red-600 mt-2">{errors.rollLengthM}</p>
              )}
            </div>
          </FieldRow>
        </div>
      </Section>

      {/* ============ 销售信息 ============ */}
      <Section title="销售信息">
        <div className="space-y-7">
          <div id={ANCHORS.colors}>
            <div id={ANCHORS.doorWidths} />
            <div id={ANCHORS.skus} />
            <SkuMatrix
              value={skuValue}
              onChange={handleSkuChange}
              errors={{
                colors: errors.colors,
                doorWidths: errors.doorWidths,
                skus: errors.skus,
              }}
              recognizedFields={recognized}
            />
          </div>

          {/* 总库存（只读） */}
          <FieldRow label="总库存" alignTop>
            <div className="flex items-center gap-2">
              <div className="relative w-44">
                <input
                  readOnly
                  value={totalStock}
                  className="w-full h-9 px-3 pr-8 text-sm rounded border border-neutral-200 bg-neutral-50 text-neutral-700 cursor-not-allowed"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400">
                  {STOCK_UNIT}
                </span>
              </div>
            </div>
            <p className="mt-1.5 text-xs text-neutral-500">
              各销售规格的账面合计（只读）。商品资料不再录入库存：新商品从 0 起算，
              库存以入库单 / 库存明细为准
            </p>
          </FieldRow>

          {/* 拍下减库存 */}
          <FieldRow label="拍下减库存" required alignTop>
            <RadioGroup<StockDeductionMode>
              value={form.stockDeductionMode || 'on_place'}
              onChange={(v) => updateField('stockDeductionMode', v)}
              options={[
                { value: 'on_place', label: '是' },
                { value: 'on_pay', label: '否（付款减库存）' },
              ]}
            />
          </FieldRow>

          {/* 退货回补库存（issue #2991） */}
          <FieldRow label="退货回补库存" alignTop>
            <div className="space-y-2">
              <RadioGroup<boolean>
                value={!!form.allowReturnRestock}
                onChange={(v) => updateField('allowReturnRestock', v)}
                options={[
                  { value: true, label: '允许' },
                  { value: false, label: '不允许' },
                ]}
              />
              <p className="text-xs text-neutral-500">
                窗帘行业定制商品退货后无法再次出售，默认不允许回补库存；
                标准件/配件等可再售商品可开启，售后工单退款/退货完成时自动恢复库存
              </p>
            </div>
          </FieldRow>

          {/* 发货方式 */}
          <FieldRow label="发货方式">
            <span className="text-sm text-neutral-600">
              物流发货 <span className="text-neutral-400 mx-1">·</span> 邮费到付
            </span>
          </FieldRow>
        </div>
      </Section>

      {/* ============ 图文描述 ============ */}
      <Section title="图文描述">
        {/* 商品描述（issue #6362）：生意管家解读产生的**文案**（不是图上抄下来的事实）⇒ 挂 `[生意管家解读]`
            徽标提醒复核；空值时不预填、键不出现 ⇒ 商家自己写的描述一个字都不会动。 */}
        <FieldRow
          label="商品描述"
          alignTop
          badge={
            interpreted.includes('description') ? (
              <InterpretedBadge fieldKey="description" />
            ) : undefined
          }
        >
          <RichTextEditor
            value={form.description || ''}
            onChange={(html) => updateField('description', html)}
            placeholder="图文介绍商品卖点、规格、使用场景等。支持加粗、标题、列表、图片、链接等"
            minHeight={300}
          />
          <p className="mt-1.5 text-xs text-neutral-500">
            支持插入图片与链接；插入的图片将上传到 OSS
          </p>
        </FieldRow>

        <div className="mt-5">
          <FieldRow label="详情图" alignTop>
            <ImageUploader
              value={form.detailImages || []}
              onChange={(urls) => updateField('detailImages', urls)}
              max={DETAIL_IMAGE_MAX}
              multiple
              hint="最多 9 张，可拖拽排序"
            />
          </FieldRow>
        </div>
      </Section>

      {/* ============ 底部吸底操作条 ============ */}
      {/* issue #10170：固定全屏条改为页内吸底条 —— 与内容同宽、不再盖住侧边栏/左侧「重置」，
          也不再用 `max-w-6xl` 把宽屏内容锁在 1152px 窄栏里。 */}
      <div className="sticky bottom-0 z-20 mt-4 rounded-xl border border-neutral-200 bg-white/95 px-4 py-1.5 backdrop-blur shadow-[0_-2px_12px_rgba(0,0,0,0.05)]">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 h-9 text-sm text-neutral-600 hover:text-primary-600 hover:bg-neutral-50 rounded transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            重置
          </button>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              onClick={() => handleSubmit('draft')}
              loading={submitting === 'draft'}
              disabled={submitting !== null && submitting !== 'draft'}
            >
              存草稿
            </Button>
            <Button
              onClick={() => handleSubmit('on_sale')}
              loading={submitting === 'on_sale'}
              disabled={submitting !== null && submitting !== 'on_sale'}
            >
              {submitText || '提交并上架'}
            </Button>
          </div>
        </div>
      </div>


      {/* ========== 离开确认弹窗 ========== */}
      <Modal
        open={showLeaveModal}
        onClose={() => setShowLeaveModal(false)}
        title="确认离开"
        maskClosable={false}
        footer={
          <>
            <Button variant="secondary" onClick={handleLeaveWithoutSaving}>
              直接退出
            </Button>
            <Button onClick={handleSaveDraftAndLeave} loading={draftSaving} disabled={draftSaving}>
              存草稿
            </Button>
          </>
        }
      >
        <p className="text-sm text-neutral-600">
          当前表单内容尚未保存，离开后将丢失已填写的内容。
        </p>
        {/* 🔴 存草稿失败后：**留在弹窗里**说明还差什么（issue #6662 判据 ②）——
            改前这里什么都不显示、弹窗还关了，商家以为已经存上。
            文案只陈述事实 + 该做什么：不责备、不催促（同 §31 P4）。 */}
        {leaveSaveErrors.length > 0 && (
          <div
            role="alert"
            data-testid="leave-save-errors"
            className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2.5"
          >
            <p className="text-sm font-medium text-red-700">草稿未保存，还差这些内容：</p>
            <ul className="mt-1.5 space-y-1 list-disc list-inside">
              {leaveSaveErrors.map((msg, i) => (
                <li key={i} className="text-sm text-red-700 leading-relaxed">{msg}</li>
              ))}
            </ul>
          </div>
        )}
      </Modal>
      {/* ============ 管理分类弹窗 (#1403) ============ */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="分类管理"
        width={640}
        footer={
          <Button variant="secondary" onClick={() => setCatModalOpen(false)}>
            关闭
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-neutral-500">管理商品分类：新增、编辑、删除和排序</p>
            <Button onClick={handleCatAdd} size="sm">
              <Plus className="w-4 h-4 mr-1" />
              添加分类
            </Button>
          </div>
          <div className="bg-neutral-50 rounded-lg border border-neutral-200 p-4 max-h-96 overflow-y-auto">
            {catModalLoading ? (
              <div className="py-12">
                <Loading text="加载中..." />
              </div>
            ) : categories.length === 0 ? (
              <div className="py-12 text-center text-sm text-neutral-500">
                管理商品分类：新增、编辑、删除和排序
              </div>
            ) : (
              <CategoryTree
                categories={categories}
                onEdit={handleCatEdit}
                onDelete={setCatDeleteTarget}
                onMoveUp={handleCatMoveUp}
                onMoveDown={handleCatMoveDown}
              />
            )}
          </div>
        </div>
      </Modal>

      {/* 添加/编辑分类子弹窗 */}
      <CategoryDialog
        open={catDialogOpen}
        onClose={() => setCatDialogOpen(false)}
        onSubmit={handleCatSubmit}
        category={editingCategory}
        categories={categories}
      />

      {/* 删除确认 */}
      <Modal
        open={!!catDeleteTarget}
        onClose={() => setCatDeleteTarget(null)}
        title="确认删除"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCatDeleteTarget(null)} disabled={catDeleting}>
              取消
            </Button>
            <Button variant="danger" onClick={handleCatDelete} loading={catDeleting}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-neutral-600">
          确定要删除分类 <span className="font-medium text-neutral-900">{catDeleteTarget?.name}</span> 吗？
        </p>
      </Modal>
    </div>
  )
}

// ========== 辅助子组件 ==========

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="bg-white rounded-lg border border-neutral-200 shadow-card mb-5 overflow-hidden">
      <header className="px-6 py-3.5 border-b border-neutral-100">
        <h3 className="text-base font-semibold text-neutral-900 flex items-center gap-2">
          <span className="inline-block w-1 h-4 bg-primary-600 rounded" />
          {title}
        </h3>
      </header>
      <div className="px-6 py-5">{children}</div>
    </section>
  )
}

function FieldRow({
  label,
  required,
  alignTop,
  badge,
  children,
}: {
  label: string
  required?: boolean
  alignTop?: boolean
  /** 标签旁的来源徽标（如 `[图片识别]`，issue #5321） */
  badge?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className={`flex gap-4 ${alignTop ? 'items-start' : 'items-center'}`}>
      <label
        className={`shrink-0 w-28 text-sm text-neutral-700 text-right text-balance ${
          alignTop ? 'pt-2' : ''
        }`}
      >
        {required && <span className="text-red-500 mr-0.5">*</span>}
        {label}
        {badge}
      </label>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}

interface RadioOption<T> {
  value: T
  label: string
}

function RadioGroup<T extends string | number | boolean>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: RadioOption<T>[]
}) {
  return (
    <div className="flex flex-wrap items-center gap-5 pt-2">
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <label
            key={String(opt.value)}
            className="inline-flex items-center gap-1.5 text-sm cursor-pointer"
          >
            <span
              className={`w-4 h-4 rounded-full border flex items-center justify-center transition-colors ${
                active
                  ? 'border-primary-500'
                  : 'border-neutral-300'
              }`}
            >
              {active && (
                <span className="w-2 h-2 rounded-full bg-primary-500" />
              )}
            </span>
            <input
              type="radio"
              className="sr-only"
              checked={active}
              onChange={() => onChange(opt.value)}
            />
            <span className={active ? 'text-neutral-800' : 'text-neutral-600'}>
              {opt.label}
            </span>
          </label>
        )
      })}

    </div>
  )
}
