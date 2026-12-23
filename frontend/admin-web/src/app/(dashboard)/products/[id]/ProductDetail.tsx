'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Edit, ArrowUpCircle, ArrowDownCircle } from 'lucide-react'
import Image from 'next/image'
import { Button, Badge, DecimalInput, Loading } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import BatchStockPanel from '@/components/products/BatchStockPanel'
import { productApi } from '@/lib/api'
import { ROLL_LENGTH_HINT, ROLL_LENGTH_LABEL, STOCK_UNIT } from '@/lib/product-roll-length'
import request from '@/lib/request'
import { useRouteId } from '@/lib/use-route-id'
import { resolveImageUrl } from '@/lib/utils'
import { sanitizeHtml } from '@/lib/sanitize-html'

/** 行内编辑 SKU 价格 */
function SkuPriceCell({ productId, sku, onUpdated }: {
  productId: string; sku: any; onUpdated: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  // 保存路径**有且只有一条**（`save`）：Enter 与失焦都走它 —— 退出口不落库是这条缺陷的形态
  // （issue #6662 判据 ①）。`savingRef` 防「Enter 触发卸载 → unmount 再触发一次 blur」的重复提交。
  const savingRef = useRef(false)
  /** 价格格的离线合法性（`DecimalInput` 不回调非法值）：非法时**不落库**、保持编辑态 */
  const priceOkRef = useRef(true)

  const startEdit = () => {
    setValue(sku.price?.toString() || '')
    setEditing(true)
  }

  const closeEditor = () => setEditing(false)

  const save = async () => {
    if (savingRef.current) return
    // 框里是非法值（3 位小数 / 负数 / 乱码）⇒ 拒绝落库并**保持编辑态**：
    // 话术已由 `DecimalInput` 显示在框下；此处不发请求、也不猜测商家想填什么
    if (!priceOkRef.current) return
    const raw = value.trim()
    // 原样不动 ⇒ 不是改动，直接收起（不为「点开又点走」发一次请求）。
    // ⚠️ 必须与「清空」分开判：`parseFloat('')` 是 NaN，拿值比较会把『清空』也当成「原样」。
    if (raw !== '' && Number(raw) === sku.price) { closeEditor(); return }
    const num = parseFloat(raw)
    // 坏值（清空 / 非数字 / 负数）⇒ 明确拒绝 + **保持编辑态**（不静默退出，商家能接着改）
    if (isNaN(num) || num < 0) { toast.error('请输入有效价格'); return }
    savingRef.current = true
    setLoading(true)
    try {
      await request.patch(`/api/admin/agent/products/${productId}/skus/${sku.id}`, { price: num })
      toast.success(`SKU 价格已更新`)
      closeEditor()
      onUpdated()
    } catch (e: any) {
      // 🔴 失败**不得静默退出编辑态**（保持框开着 + 值还在，商家知道自己还没存上）
      toast.error(apiErrorMessage(e, '改价失败'))
    } finally {
      savingRef.current = false
      setLoading(false)
    }
  }

  if (editing) {
    return (
      <div className="flex items-center gap-1 justify-end">
        {/* issue #8004：行内改价是**涉钱面** —— 共用 `DecimalInput`（`type="number"` 会吞 `12.` 与千分位） */}
        <DecimalInput
          autoFocus
          id="sku-price-editor"
          field="单价"
          min={0}
          onValidityChange={(ok) => { priceOkRef.current = ok }}
          className="w-20 h-7 px-1.5 text-xs border border-primary-300 rounded focus:outline-none focus:ring-1 focus:ring-primary-400 text-right"
          value={value}
          onChange={setValue}
          onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') closeEditor() }}
          // issue #6662 判据 ①：**失焦 = 落库**（或坏值显式拒绝并保留编辑态），不再无声丢弃改动
          onBlur={save}
          disabled={loading}
        />
      </div>
    )
  }

  const price = typeof sku.price === 'number' ? sku.price : null
  return (
    <button
      onClick={startEdit}
      className="hover:bg-primary-50 px-1.5 py-0.5 rounded transition-colors cursor-pointer"
      title="点击编辑价格"
    >
      {price != null ? `¥${price.toFixed(2)}` : '-'}
    </button>
  )
}
import { toast } from 'sonner'
import type { Product, ProductStatus, ProductSku } from '@/types'
import { ProductStatusLabels, PricingTypeLabels, SellingMethodLabels } from '@/types'

/** 从 axios 错误里取商家能读的文案（取不到就用兜底句，不把内部错误裸露上屏） */
function apiErrorMessage(e: any, fallback: string): string {
  return e?.response?.data?.error?.message || fallback
}

// specifications 中常见 key 的中文标签映射
const SPEC_LABELS: Record<string, string> = {
  weight: '克重',
  material: '材质',
  function: '功能',
  craft: '工艺',
  style: '风格',
  pattern: '图案',
  curtainType: '窗帘类型',
  fabric: '面料材质',
  shading: '遮光度',
  scene: '适用场景',
}

// 库存扣减方式：兼容后端 on_order/on_payment 与表单 on_place/on_pay 两套枚举
const STOCK_DEDUCTION_LABELS: Record<string, string> = {
  on_order: '拍下减库存',
  on_place: '拍下减库存',
  on_payment: '付款减库存',
  on_pay: '付款减库存',
}

/**
 * 页内一级区域卡（issue #8934，形态与订单详情同源）：
 * 卡头 = 主色竖条 + 区域标题（h2）；卡体 = 区域内子块。
 * 层级纪律：区域标题 h2，区域内的子块标题 h3（`SubSection`）—— 不再让所有块平铺成同权重的小灰卡。
 */
function DetailRegion({ title, testId, children }: {
  title: string
  testId: string
  children: React.ReactNode
}) {
  return (
    <section data-testid={testId} className="bg-white rounded-lg border border-neutral-200 shadow-card">
      <div className="flex items-center gap-2 border-b border-neutral-100 px-6 py-3.5">
        <span className="inline-block w-1 h-4 bg-primary-500 rounded-sm" />
        <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
      </div>
      <div className="px-6 py-5">{children}</div>
    </section>
  )
}

/** 区域内的子块（h3）：比区域标题低一档，不单独成卡（避免卡内套卡）。 */
function SubSection({ testId, title, divided = true, children }: {
  testId: string
  title: string
  /** 与上一子块之间画分隔线；区域内第一块传 false */
  divided?: boolean
  children: React.ReactNode
}) {
  return (
    <section data-testid={testId} className={divided ? 'border-t border-neutral-100 pt-6' : undefined}>
      <h3 className="text-sm font-semibold text-neutral-700 mb-3">{title}</h3>
      {children}
    </section>
  )
}

export default function ProductDetailPage() {
  const router = useRouter()
  const productId = useRouteId('id')

  const [product, setProduct] = useState<Product | null>(null)
  const [loading, setLoading] = useState(true)
  const [previewImg, setPreviewImg] = useState<string | null>(null)
  /**
   * 商品本体读失败（issue #8057，「四态契约」③）：修前 `catch` 是 `toast.error` +
   * `router.push('/products')`，随后 `if (!product) return null` ⇒ 没跳走时就是**整页空白**，
   * 屏上既没说「没读到」也没有重试出口。
   */
  const [loadError, setLoadError] = useState(false)

  const loadProduct = useCallback(async () => {
    if (!productId) return
    setLoading(true)
    setLoadError(false)
    try {
      const res = await productApi.getProduct(productId)
      setProduct(res.data.data)
    } catch (e) {
      console.error('加载商品失败:', e)
      toast.error('加载商品失败')
      // 失败**留在本页**（issue #8057）：修前这里 `router.push('/products')` + `return null`
      // ⇒ 故障被画成空白页，「没读到」在屏上没有任何常驻痕迹。
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [productId])

  useEffect(() => { loadProduct() }, [loadProduct])

  const handleStatusChange = async (newStatus: ProductStatus) => {
    if (!product) return
    try {
      await productApi.updateProductStatus(product.id, newStatus)
      toast.success(newStatus === 'on_sale' ? '已上架' : '已下架')
      setProduct({ ...product, status: newStatus })
    } catch (e) {
      // Error handled by API layer
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loading size="lg" text="加载中…" />
      </div>
    )
  }

  if (!product) {
    // 失败 ≠ 不存在 ≠ 空白页（issue #8057）：失败时说「没读到」+ 给重试出口，
    // 只有**服务端明确没这只商品**时才说「不存在」。
    if (loadError) {
      return (
        <div className="p-6 space-y-4">
          <ListLoadError
            testId="product-detail-load-error"
            message="商品详情加载失败 —— 不是「商品不存在」，是没读到。请检查网络后重试。"
            onRetry={() => void loadProduct()}
            retrying={loading}
          />
          <Button variant="secondary" onClick={() => router.push('/products')}>返回商品列表</Button>
        </div>
      )
    }
    return (
      <div className="p-6 text-center py-12">
        <p className="text-neutral-500 mb-4">商品不存在或已被删除</p>
        <Button onClick={() => router.push('/products')}>返回商品列表</Button>
      </div>
    )
  }

  const statusVariant: Record<ProductStatus, 'success' | 'default' | 'warning' | 'info'> = {
    on_sale: 'success',
    off_sale: 'default',
    under_review: 'info',
    draft: 'warning',
  }

  const allImages = [...(product.images || []), ...(product.detailImages || [])]

  // 计价单位：优先 pricingUnit，其次 specifications.unit，再次 product.unit
  const priceUnit =
    product.pricingUnit ||
    (product.specifications && product.specifications.unit) ||
    product.unit ||
    ''
  const priceText = priceUnit
    ? `¥${product.price.toFixed(2)}/${priceUnit}`
    : `¥${product.price.toFixed(2)}`

  // 商品属性条目（过滤空值）
  const specEntries: Array<{ key: string; label: string; value: string }> = []
  // 🔴 未识别的键**不单独立项**（issue #6662 判据 ④）：内部键名不得当标签上屏
  // （商家看到的是 `someUnknownKey` 这种内部标识）。值不丢 —— 归到「其他」一行，
  // 以「键：值」形态承载，商家据此能去商品表单里找回是哪一格。
  const otherSpecs: Array<{ key: string; value: string }> = []
  const specs = product.specifications || {}
  // 优先按预定义 key 顺序展示
  const orderedKeys = Object.keys(SPEC_LABELS)
  const seen = new Set<string>()
  for (const k of orderedKeys) {
    const v = specs[k]
    if (v && String(v).trim()) {
      specEntries.push({ key: k, label: SPEC_LABELS[k], value: String(v) })
      seen.add(k)
    }
  }
  const SKIP_SPEC_KEYS = new Set(['unit'])
  for (const [k, v] of Object.entries(specs)) {
    if (seen.has(k) || SKIP_SPEC_KEYS.has(k)) continue
    if (v && String(v).trim()) {
      otherSpecs.push({ key: k, value: String(v) })
    }
  }

  const skus: ProductSku[] = product.skus || []
  const stockDeductionLabel = product.stockDeductionMode
    ? STOCK_DEDUCTION_LABELS[product.stockDeductionMode]
    : undefined

  return (
    <div className="p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push('/products')}
            className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-neutral-900">{product.name}</h1>
            <div className="flex items-center gap-2 mt-1">
              <Badge variant={statusVariant[product.status]}>
                {ProductStatusLabels[product.status]}
              </Badge>
              {product.sku && (
                <span className="text-sm text-neutral-500 font-mono">SKU: {product.sku}</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {product.status === 'on_sale' ? (
            <Button variant="secondary" onClick={() => handleStatusChange('off_sale')}>
              <ArrowDownCircle className="w-4 h-4 mr-1.5" />
              下架
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => handleStatusChange('on_sale')}>
              <ArrowUpCircle className="w-4 h-4 mr-1.5" />
              上架
            </Button>
          )}
          <Button onClick={() => router.push(`/products/${product.id}/edit`)}>
            <Edit className="w-4 h-4 mr-1.5" />
            编辑
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-5">
        {/* ===== 商品信息区域（issue #8934）=====
            商品是什么 = 一个整体：基础信息 / 商品属性 / 销售信息（SKU）/ 商品颜色 / 商品描述 / 商品图片。
            🔴 批次与库存（另一个整体）整块放到本区域之后，不再插在「商品属性」和「销售信息」之间。 */}
        <DetailRegion title="商品信息" testId="product-info-region">
          <div className="space-y-6">
            <SubSection testId="product-basic-info" title="基本信息" divided={false}>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                <div>
                  <dt className="text-xs text-neutral-500">分类</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">{product.categoryName || '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">品牌</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">{product.brand || '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">计价方式</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">
                    {product.pricingType ? PricingTypeLabels[product.pricingType] : '-'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">单价</dt>
                  <dd className="text-sm font-medium text-neutral-900 mt-0.5">{priceText}</dd>
                </div>
                {product.costPrice !== undefined && (
                  <div>
                    <dt className="text-xs text-neutral-500">成本价</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">¥{product.costPrice.toFixed(2)}</dd>
                  </div>
                )}
                {/* 库存口径（总量 / 扣减方式 / 预警阈值）统一落在「批次与库存」区域的库存概览，
                    不在商品信息里重复一遍（用户 2026-11-20 口径：信息不要重复展示）。 */}
                {product.skuCode && (
                  <div>
                    <dt className="text-xs text-neutral-500">货号</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5 font-mono">{product.skuCode}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-neutral-500">在售颜色</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">{product.colorCount ?? (product.colors?.length ?? '-')}</dd>
                </div>
                {/* 售卖方式（商品级基础属性）与 1 卷米数（商品货号级基础参数） */}
                {product.sellingMethods && product.sellingMethods.length > 0 && (
                  <div>
                    <dt className="text-xs text-neutral-500">售卖方式</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">
                      {product.sellingMethods
                        .map((m) => SellingMethodLabels[m] || m)
                        .join(' / ')}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-neutral-500">{ROLL_LENGTH_LABEL}</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">
                    {product.rollLengthM != null ? `${product.rollLengthM} 米` : '未配置'}
                  </dd>
                  {/* 副说明与商品表单**同源**（issue #5919）：只作建单默认值与整卷换算 */}
                  <p className="mt-1 text-xs text-neutral-400 leading-relaxed" data-testid="roll-length-hint">
                    {ROLL_LENGTH_HINT}
                  </p>
                </div>
                {product.salesCount != null && (
                  <div>
                    <dt className="text-xs text-neutral-500">累计销量</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">{product.salesCount}</dd>
                  </div>
                )}
                {product.salesAmount != null && (
                  <div>
                    <dt className="text-xs text-neutral-500">累计销售额</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">¥{product.salesAmount.toFixed(2)}</dd>
                  </div>
                )}
                {product.editedBy && (
                  <div>
                    <dt className="text-xs text-neutral-500">最后编辑人</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">
                      {product.editedBy === 'internal-service' ? '生意管家机器人' : product.editedBy}
                    </dd>
                  </div>
                )}
                {product.editedAt && (
                  <div>
                    <dt className="text-xs text-neutral-500">最后编辑时间</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">{product.editedAt}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-neutral-500">创建时间</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">{product.createdAt || '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">更新时间</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5">{product.updatedAt || '-'}</dd>
                </div>
              </dl>
            </SubSection>

            {/* 商品属性 */}
            {(specEntries.length > 0 || otherSpecs.length > 0) && (
              <SubSection testId="product-attributes" title="商品属性">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                  {specEntries.map((item) => (
                    <div key={item.key}>
                      <dt className="text-xs text-neutral-500">{item.label}</dt>
                      <dd className="text-sm text-neutral-900 mt-0.5">{item.value}</dd>
                    </div>
                  ))}
                  {/* 未识别的规格：**一行「其他」**承载全部（键名不进标签位，只进「键：值」文本） */}
                  {otherSpecs.length > 0 && (
                    <div className="col-span-2">
                      <dt className="text-xs text-neutral-500">其他</dt>
                      <dd className="text-sm text-neutral-900 mt-0.5 break-words">
                        {otherSpecs.map((item) => `${item.key}：${item.value}`).join('；')}
                      </dd>
                    </div>
                  )}
                </dl>
              </SubSection>
            )}

            {/* 销售信息（SKU 组合 = 颜色 × 门幅；售卖方式 / 卷长是商品级基础属性，见「基本信息」） */}
            {skus.length > 0 && (
              <SubSection testId="product-sales-info" title="销售信息">
                <div className="overflow-x-auto rounded-md border border-neutral-200 bg-white">
                  <table className="min-w-full text-sm" data-testid="sales-sku-table">
                    <thead className="bg-neutral-50 text-neutral-600">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">颜色</th>
                        <th className="px-3 py-2 text-left font-medium">门幅</th>
                        <th className="px-3 py-2 text-left font-medium">货号</th>
                        <th className="px-3 py-2 text-right font-medium">库存（{STOCK_UNIT}）</th>
                        <th className="px-3 py-2 text-right font-medium">价格</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {skus.map((sku) => (
                        <tr key={sku.id} className="text-neutral-900">
                          <td className="px-3 py-2">{sku.colorName || '-'}</td>
                          <td className="px-3 py-2">{sku.doorWidth || '-'}</td>
                          <td className="px-3 py-2 font-mono text-xs">{sku.skuCode || '-'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{sku.stock ?? '-'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            <SkuPriceCell
                              productId={product.id}
                              sku={sku}
                              onUpdated={loadProduct}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SubSection>
            )}

            {/* 颜色列表 */}
            {product.colors && product.colors.length > 0 && (
              <SubSection testId="product-colors" title="商品颜色">
                <div className="flex flex-wrap gap-2">
                  {product.colors.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-neutral-200 bg-white text-sm"
                    >
                      {c.mainColorHex && (
                        <span
                          className="w-4 h-4 rounded-full border border-neutral-300 shrink-0"
                          style={{ backgroundColor: c.mainColorHex }}
                        />
                      )}
                      <span>{c.colorName}</span>
                    </div>
                  ))}
                </div>
              </SubSection>
            )}

            {/* 商品描述 */}
            {product.description && (
              <SubSection testId="product-description" title="商品描述">
                {/^\s*</.test(product.description) ? (
                  <div
                    className="product-description text-sm text-neutral-700 leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(product.description) }}
                  />
                ) : (
                  <p className="text-sm text-neutral-600 whitespace-pre-wrap">{product.description}</p>
                )}
              </SubSection>
            )}

            {/* 商品图片 */}
            <SubSection testId="product-images" title="商品图片">
              {allImages.length > 0 ? (
                <div className="space-y-3">
                  {/* Main image */}
                  {product.images?.[0] && (
                    <div
                      className="w-full max-w-sm aspect-square rounded-lg overflow-hidden bg-white cursor-pointer"
                      onClick={() => setPreviewImg(product.images[0])}
                    >
                      <Image src={resolveImageUrl(product.images[0])} alt={product.name} width={400} height={400} className="w-full h-full object-cover" unoptimized />
                    </div>
                  )}
                  {/* Detail images grid */}
                  {(product.detailImages?.length ?? 0) > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {product.detailImages!.map((url, i) => (
                        <div
                          key={i}
                          className="aspect-square rounded-md overflow-hidden bg-white cursor-pointer"
                          onClick={() => setPreviewImg(url)}
                        >
                          <Image src={resolveImageUrl(url)} alt={`详情图 ${i + 1}`} width={200} height={200} className="w-full h-full object-cover" unoptimized />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                // 空态说清「去哪补」（issue #8057 第 2 条）：裸「暂无图片」不说下一步。
                // 🔴 这里**有意不配失败锚点**（issue #8062 裁定，台账 `EMPTY_STATE_LEDGER` 保留这一条）：
                //    图集随商品载荷一起下发（`product.images`），**没有独立读接口** ⇒ 不存在
                //    「图片没读到 vs 商品真的没有图」的分歧：能走到这里就说明商品详情本身读到了
                //    （详情读失败走 `product-detail-load-error` 那一支，根本不渲染这一块）。
                //    归零判据 = 将来图集接入独立读接口时，同批补失败锚并删台账条目。
                <div
                  className="w-full aspect-square rounded-lg bg-neutral-200 flex flex-col items-center justify-center gap-1 text-neutral-400"
                  data-testid="product-images-empty"
                >
                  <span>暂无图片</span>
                  <span className="text-xs">在「编辑商品」里上传主图或详情图</span>
                </div>
              )}
            </SubSection>
          </div>
        </DetailRegion>

        {/* ===== 批次与库存区域（issue #8934）=====
            有多少、批次账怎么对 = 另一个整体：库存概览 / 批次余量 / 按批次盘点 / 剩余量分布 / 库存对账。
            位置固定在商品信息区域之后（两区不穿插）；库存总量 / 扣减方式 / 预警阈值只在这里出现一次。 */}
        <DetailRegion title="批次与库存" testId="product-stock-region">
          <div className="space-y-6">
            <SubSection testId="product-stock-summary" title="库存概览" divided={false}>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-neutral-500">库存（{STOCK_UNIT}）</dt>
                  <dd className="text-sm text-neutral-900 mt-0.5 tabular-nums" data-testid="stock-total">
                    {product.totalStock ?? product.stock ?? '-'}
                  </dd>
                </div>
                {stockDeductionLabel && (
                  <div>
                    <dt className="text-xs text-neutral-500">库存扣减方式</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">{stockDeductionLabel}</dd>
                  </div>
                )}
                {product.stockWarningThreshold != null && (
                  <div>
                    <dt className="text-xs text-neutral-500">库存预警阈值</dt>
                    <dd className="text-sm text-neutral-900 mt-0.5">{product.stockWarningThreshold}</dd>
                  </div>
                )}
              </dl>
            </SubSection>

            {/* 批次账四块（余量 / 盘点 / 分布 / 对账）自带子块标题与分隔线 */}
            {productId && <BatchStockPanel productId={productId} />}
          </div>
        </DetailRegion>
      </div>

      {/* Image preview */}
      {previewImg && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 cursor-pointer"
          onClick={() => setPreviewImg(null)}
        >
          <Image src={resolveImageUrl(previewImg)} alt="预览" width={1200} height={900} className="max-w-full max-h-[85vh] object-contain rounded-lg" unoptimized />
        </div>
      )}
    </div>
  )
}
