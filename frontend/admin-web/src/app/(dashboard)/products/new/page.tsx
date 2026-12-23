'use client'

import { useCallback, useEffect, useState } from 'react'
import ProductForm from '@/components/products/ProductForm'
import ImageRecognizeButton from '@/components/image-recognize/ImageRecognizeButton'
import { productApi } from '@/lib/api'
import type { RecognizedField } from '@/lib/api'
import { buildProductPrefill } from '@/lib/image-recognize'
import {
  PAGE_FILL_SOURCE_DECLARED,
  PAGE_FILL_SOURCE_INTERPRETED,
  PAGE_FILL_SOURCE_RECOGNIZED,
  fieldsOfSource,
  subscribePageFill,
} from '@/lib/agent-page-fill'
import type { ProductFormData } from '@/types'

export default function NewProductPage() {
  // 图片识别预填：**一个内核、两个入口**（issue #5321 包 1 页面快通道 / issue #5368 包 2 深通道）
  // —— 识别结果**只填表**，提交仍是人点「提交并上架」。
  const [prefill, setPrefill] = useState<Partial<ProductFormData> | null>(null)
  const [recognizedFields, setRecognizedFields] = useState<string[]>([])
  const [interpretedFields, setInterpretedFields] = useState<string[]>([])

  const handleSubmit = async (data: ProductFormData) => {
    await productApi.createProduct(data)
  }

  /**
   * **两个入口共用同一份映射**（`buildProductPrefill`）⇒ 同一张图，快通道与深通道填同一组键
   * （只有一处映射表，不存在「两处必须一致」这种要靠人记的约定）。
   *
   * `interpretedKeys` = 生意管家**解读/推荐**来源的键：它们进的是同一份 `initialData`，
   * 但**徽标不同**（`[生意管家解读]`）—— 同一格只挂一枚，故从识别清单里摘掉。
   */
  const applyFields = useCallback((all: RecognizedField[], interpretedKeys: string[]) => {
    const next = buildProductPrefill(all)
    const interpreted = new Set(interpretedKeys)
    // 「商家填写」的格子（issue #7528：货号 / 门幅 / 规格属性）**不挂徽标** ——
    // 它们不是从图上抄的、也不是生意管家推的，商人自己刚写的，不需要再提醒他复核自己（§31 信息不重复）。
    const declared = new Set(
      all.filter((field) => field.source === PAGE_FILL_SOURCE_DECLARED).map((field) => field.key),
    )
    setPrefill(next.initialData)
    setRecognizedFields(
      next.recognizedFields.filter((key) => !interpreted.has(key) && !declared.has(key)),
    )
    setInterpretedFields(
      next.recognizedFields.filter((key) => interpreted.has(key) && !declared.has(key)),
    )
  }, [])

  /**
   * 表单内「识别 + 一次性推理」入口（issue #6367 包 P3）与快通道**共用这一条回调**：
   * 每格自带 `source` ⇒ 页面在这里按来源分流徽标（不让调用方再传一份键清单，
   * 也不新增第二条填充路径 —— 填充永远只经 `applyFields`）。
   * 纯识别链路的格子 `source` 都是 `[图片识别]` ⇒ 分流结果与改前一致（零行为变化）。
   */
  const handleRecognized = useCallback(
    (fields: RecognizedField[]) =>
      applyFields(
        fields,
        fields.filter((field) => field.source === PAGE_FILL_SOURCE_INTERPRETED).map((f) => f.key),
      ),
    [applyFields],
  )

  // 深通道（issue #5368 包 2）：生意管家识别结果经 **SSE → store → 浏览器内存事件**推到本页
  // （浮动面板就在表单上方，不需要跳转）。两条口径与后端一致：
  //   ① 只收 `target_type=product` 的计划（别页的计划本页忽略）；
  //   ② 只收**值非空**的格子 —— 歧义格（有候选、值为空）**一格都不填**，由商家自己挑。
  useEffect(
    () =>
      subscribePageFill('product', (plan) => {
        applyFields(
          [
            ...fieldsOfSource(plan, PAGE_FILL_SOURCE_RECOGNIZED),
            ...fieldsOfSource(plan, PAGE_FILL_SOURCE_INTERPRETED),
          ],
          fieldsOfSource(plan, PAGE_FILL_SOURCE_INTERPRETED).map((field) => field.key),
        )
      }),
    [applyFields],
  )

  return (
    <>
      {/* 快通道入口：拍照/上传识别 → 字段候选（映射不到的键一律不填，见 lib/image-recognize.ts）。
          🔴 这条入口**不依赖生意管家**（判据 5）：没有 LLM 也能用。
          🔴 落点由 `ProductForm` 的标题卡片决定（issue #5918）：改前这里是页面自己的一个 `pt-4`
          容器 —— 按钮悬在表单卡片**外面**，与 /orders/new 的同一入口两种版式。 */}
      {/* 未识别前 `initialData` 传 `undefined` —— `ProductForm` 以 `!!initialData` 判「编辑态」，
          传 `{}` 会让新增页标题变成「编辑商品」 */}
      <ProductForm
        initialData={prefill ?? undefined}
        onSubmit={handleSubmit}
        submitText="提交并上架"
        titleActions={
          <ImageRecognizeButton targetType="product" interpret onRecognized={handleRecognized} />
        }
        recognizedFields={recognizedFields}
        interpretedFields={interpretedFields}
      />
    </>
  )
}