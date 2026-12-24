'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { extractApiErrorMessage } from '@/lib/api-error'
import { printFieldsApi } from '@/lib/api-print-fields'
import {
  allFieldIds,
  normalizePrintFieldsConfig,
  presetFieldIds,
  presetOf,
  PRINT_FIELD_DOC_LABELS,
  PRINT_FIELD_DOCS,
  PRINT_FIELD_GROUP_LABELS,
  PRINT_FIELD_PRESET_DESCRIPTIONS,
  PRINT_FIELD_PRESET_LABELS,
  PRINT_FIELD_PRESETS,
  PRINT_FIELD_SCHEMA,
  type PrintFieldDoc,
  type PrintFieldGroup,
  type PrintFieldPreset,
  type PrintFieldsConfig,
} from '@/lib/print-fields'
import { useRefreshPrintFields } from '@/lib/print-fields-context'

const GROUPS: PrintFieldGroup[] = ['header', 'column', 'extra']

/**
 * 企业信息 · 打印字段（issue #10475）。
 *
 * 按单据勾选「哪些字段上纸」：保存后落租户级配置（`tenants.print_fields`，跨设备 / 跨账号生效）。
 * 未改动的单据保持缺省 = 全部字段（不改既有纸面）。
 */
export default function PrintFieldsPanel() {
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
    return new Set(saved === undefined ? allFieldIds(doc) : saved)
  }, [config, doc])

  const activePreset = useMemo(() => presetOf(doc, config[doc]), [config, doc])

  const groups = useMemo(
    () =>
      GROUPS.map((group) => ({
        group,
        fields: PRINT_FIELD_SCHEMA[doc].filter((field) => field.group === group),
      })).filter((item) => item.fields.length > 0),
    [doc]
  )

  const apply = async (next: Set<string>) => {
    // 明细列至少保留一列（后端也会兜底，但前端先兜住，避免发出一个「全关」的中间态）
    const hasColumn = PRINT_FIELD_SCHEMA[doc].some(
      (field) => field.group === 'column' && next.has(field.id)
    )
    if (!hasColumn) {
      toast.error('明细列至少保留一列')
      return
    }
    const nextConfig: PrintFieldsConfig = {
      ...config,
      [doc]: PRINT_FIELD_SCHEMA[doc].filter((field) => next.has(field.id)).map((field) => field.id),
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

  const applyPreset = (preset: PrintFieldPreset) => {
    void apply(new Set(presetFieldIds(doc, preset)))
  }

  return (
    <div className="border-t border-neutral-100 pt-6" data-testid="print-fields-panel">
      <div className="mb-3">
        <h3 className="text-base font-semibold text-neutral-900">打印字段</h3>
        <p className="text-sm text-neutral-500 mt-0.5">
          选择每张单据要印多少内容，点选后即时保存；需要逐项取舍时再展开高级自定义。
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
          <div>
            <div className="text-xs font-medium text-neutral-500 mb-1.5">打印内容</div>
            <div role="radiogroup" aria-label="打印内容预设" className="grid gap-2 sm:grid-cols-2">
              {PRINT_FIELD_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  role="radio"
                  aria-checked={activePreset === preset}
                  disabled={saving}
                  onClick={() => applyPreset(preset)}
                  data-testid={`print-field-preset-${preset}`}
                  className={
                    activePreset === preset
                      ? 'rounded-lg border border-primary-500 bg-primary-50 px-3 py-2 text-left'
                      : 'rounded-lg border border-neutral-200 px-3 py-2 text-left hover:bg-neutral-50'
                  }
                >
                  <div className="text-sm font-medium text-neutral-900">
                    {PRINT_FIELD_PRESET_LABELS[preset]}
                  </div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    {PRINT_FIELD_PRESET_DESCRIPTIONS[preset]}
                  </div>
                </button>
              ))}
            </div>
            <p className="text-xs text-neutral-400 mt-1.5">
              当前：{activePreset === 'custom' ? `自定义（已选 ${selected.size} 项）` : PRINT_FIELD_PRESET_LABELS[activePreset]}
            </p>
          </div>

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
                onClick={() => void apply(new Set(allFieldIds(doc)))}
              >
                恢复标准版（全选）
              </Button>
            </div>
          </details>
          {saving && <span className="text-xs text-neutral-400">保存中…</span>}
        </div>
      )}
    </div>
  )
}
