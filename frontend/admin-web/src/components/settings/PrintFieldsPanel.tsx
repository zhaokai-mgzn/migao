'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { extractApiErrorMessage } from '@/lib/api-error'
import { printFieldsApi } from '@/lib/api-print-fields'
import {
  balancedFieldIds,
  isBalancedSelection,
  normalizePrintFieldsConfig,
  PRINT_FIELD_DOC_LABELS,
  PRINT_FIELD_DOCS,
  PRINT_FIELD_GROUP_LABELS,
  PRINT_FIELD_SCHEMA,
  type PrintFieldDoc,
  type PrintFieldGroup,
  type PrintFieldsConfig,
} from '@/lib/print-fields'
import { useRefreshPrintFields } from '@/lib/print-fields-context'

const GROUPS: PrintFieldGroup[] = ['header', 'column', 'extra']

/**
 * 打印字段（issue #10475；issue #10491 移到打印预览的「打印设置」里）。
 *
 * 按单据勾选「哪些字段上纸」：保存后落租户级配置（`tenant_print_fields`，跨设备 / 跨账号生效）。
 * 未改动的单据走「省纸 + 关键信息」平衡默认；`embedded` 用于嵌进打印设置面板时去掉外层分隔。
 */
export default function PrintFieldsPanel({ embedded = false }: { embedded?: boolean }) {
  const refreshShared = useRefreshPrintFields()
  const [doc, setDoc] = useState<PrintFieldDoc>('quotation')
  const [config, setConfig] = useState<PrintFieldsConfig>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await printFieldsApi.getManage()
      setConfig(normalizePrintFieldsConfig(res.data?.data))
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const selected = useMemo(() => {
    const saved = config[doc]
    return new Set(saved === undefined ? balancedFieldIds(doc) : saved)
  }, [config, doc])

  const balanced = useMemo(() => isBalancedSelection(doc, config[doc]), [config, doc])

  const groups = useMemo(
    () =>
      GROUPS.map((group) => ({
        group,
        fields: PRINT_FIELD_SCHEMA[doc].filter((field) => field.group === group),
      })).filter((item) => item.fields.length > 0),
    [doc]
  )

  /** 逐项保存；`next = null` 表示「恢复推荐」= 删除该单据的覆盖，回到未配置默认。 */
  const apply = async (next: Set<string> | null) => {
    if (next !== null) {
      // 明细列至少保留一列（后端也会兜底，但前端先兜住，避免发出一个「全关」的中间态）
      const hasColumn = PRINT_FIELD_SCHEMA[doc].some(
        (field) => field.group === 'column' && next.has(field.id)
      )
      if (!hasColumn) {
        toast.error('明细列至少保留一列')
        return
      }
    }
    const nextConfig: PrintFieldsConfig = { ...config }
    if (next === null) {
      delete nextConfig[doc]
    } else {
      nextConfig[doc] = PRINT_FIELD_SCHEMA[doc]
        .filter((field) => next.has(field.id))
        .map((field) => field.id)
    }
    const prev = config
    setConfig(nextConfig)
    setSaving(true)
    try {
      await printFieldsApi.save(nextConfig)
      await refreshShared()
      toast.success('打印字段已保存')
    } catch (error) {
      setConfig(prev)
      toast.error(extractApiErrorMessage(error, '保存打印字段失败'))
    } finally {
      setSaving(false)
    }
  }

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(selected)
    if (checked) next.add(id)
    else next.delete(id)
    void apply(next)
  }

  return (
    <div className={embedded ? '' : 'border-t border-neutral-100 pt-6'} data-testid="print-fields-panel">
      <div className={embedded ? 'mb-2' : 'mb-3'}>
        <h3 className={embedded ? 'text-sm font-semibold text-neutral-900' : 'text-base font-semibold text-neutral-900'}>
          打印字段
        </h3>
        <p className="text-sm text-neutral-500 mt-0.5">
          默认已按「省纸 + 关键信息」平衡预选：保留安装位置、加工费、金额汇总等关键项；点选即保存，需要增减时展开高级自定义。
        </p>
      </div>

      <div role="tablist" aria-label="选择单据" className="flex flex-wrap gap-1.5 mb-3">
        {PRINT_FIELD_DOCS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={doc === item}
            onClick={() => setDoc(item)}
            className={
              doc === item
                ? 'h-8 px-3 rounded border border-primary-500 bg-primary-50 text-sm text-primary-700 font-medium'
                : 'h-8 px-3 rounded border border-neutral-200 text-sm text-neutral-600 hover:bg-neutral-50'
            }
          >
            {PRINT_FIELD_DOC_LABELS[item]}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-sm text-neutral-500 py-4">加载中…</div>
      ) : loadError ? (
        <div className="flex items-center gap-3 text-sm text-neutral-600 py-2">
          <span>打印字段读取失败</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            重试
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-neutral-400">
            当前：{balanced ? `推荐平衡（已选 ${selected.size} 项）` : `自定义（已选 ${selected.size} 项）`}
          </p>

          <details
            data-testid="print-fields-advanced"
            className="rounded border border-neutral-200 px-3 py-2"
          >
            <summary className="cursor-pointer text-sm text-neutral-700">
              高级自定义（逐项勾选）
            </summary>
            <div className="space-y-4 pt-3">
              {groups.map(({ group, fields }) => (
                <div key={group}>
                  <div className="text-xs font-medium text-neutral-500 mb-1.5">
                    {PRINT_FIELD_GROUP_LABELS[group]}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {fields.map((field) => (
                      <label
                        key={field.id}
                        className="inline-flex items-center gap-1.5 text-sm text-neutral-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selected.has(field.id)}
                          disabled={saving}
                          onChange={(e) => toggle(field.id, e.target.checked)}
                          data-testid={`print-field-${doc}-${field.id}`}
                        />
                        {field.label}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => void apply(null)}
                data-testid="print-fields-restore-balanced"
              >
                恢复推荐（平衡）
              </Button>
            </div>
          </details>
          {saving && <span className="text-xs text-neutral-400">保存中…</span>}
        </div>
      )}
    </div>
  )
}
