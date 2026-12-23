'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { extractApiErrorMessage } from '@/lib/api-error'
import { docHeaderApi } from '@/lib/api-doc-headers'
import type { DocHeader } from '@/lib/doc-header'

type Editing = null | 'new' | number

/**
 * 企业信息 · 单据抬头（issue #10373）。
 *
 * 管理多条「企业名称 / 地址 / 电话」：打印单据时默认用默认抬头，可在打印预览里切换。
 * 本面板只负责管理（增删改 / 设默认），打印取值由 `useDocHeaders` + `DocHeaderProvider` 承担。
 */
export default function DocHeadersPanel({ defaultCompanyName = '' }: { defaultCompanyName?: string }) {
  const [headers, setHeaders] = useState<DocHeader[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const [form, setForm] = useState({ companyName: '', address: '', phone: '' })
  const [saving, setSaving] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await docHeaderApi.listManage()
      setHeaders(Array.isArray(res.data?.data) ? res.data.data : [])
    } catch {
      // 读失败不画成「没有抬头」：显式报错 + 重试出口
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const startCreate = () => {
    setEditing('new')
    setConfirmDeleteId(null)
    setForm({ companyName: defaultCompanyName.trim(), address: '', phone: '' })
  }

  const startEdit = (header: DocHeader) => {
    setEditing(header.id)
    setConfirmDeleteId(null)
    setForm({ companyName: header.companyName, address: header.address ?? '', phone: header.phone ?? '' })
  }

  const submit = async () => {
    const companyName = form.companyName.trim()
    if (!companyName) {
      toast.error('请填写企业名称')
      return
    }
    setSaving(true)
    try {
      const payload = { companyName, address: form.address.trim(), phone: form.phone.trim() }
      if (editing === 'new') {
        await docHeaderApi.create(payload)
        toast.success('单据抬头已添加')
      } else if (typeof editing === 'number') {
        await docHeaderApi.update(editing, payload)
        toast.success('单据抬头已保存')
      }
      setEditing(null)
      await load()
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '保存单据抬头失败'))
    } finally {
      setSaving(false)
    }
  }

  const makeDefault = async (header: DocHeader) => {
    if (header.isDefault) return
    try {
      await docHeaderApi.update(header.id, {
        companyName: header.companyName,
        address: header.address ?? '',
        phone: header.phone ?? '',
        isDefault: true,
      })
      toast.success(`「${header.companyName}」已设为默认抬头`)
      await load()
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '设为默认失败'))
    }
  }

  const remove = async (header: DocHeader) => {
    if (headers.length <= 1) {
      toast.error('至少保留一个单据抬头')
      return
    }
    setDeletingId(header.id)
    try {
      await docHeaderApi.remove(header.id)
      setConfirmDeleteId(null)
      toast.success('单据抬头已删除')
      await load()
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '删除单据抬头失败'))
      setConfirmDeleteId(null)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div
      className="border-t border-neutral-100 pt-6"
      data-testid="doc-headers-panel"
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-base font-semibold text-neutral-900">单据抬头</h3>
          <p className="text-sm text-neutral-500 mt-0.5">
            打印报价单 / 销售单 / 加工单时，标题会印上这里的「企业名称」，下方印地址与电话。
            可维护多个抬头，打印时默认用默认抬头，也可在打印预览里切换。
          </p>
        </div>
        {editing === null && (
          <Button variant="secondary" size="sm" data-testid="doc-header-add" onClick={startCreate}>
            新增抬头
          </Button>
        )}
      </div>

      {editing !== null && (
        <div
          className="mb-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3"
          data-testid="doc-header-form"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1" htmlFor="doc-header-company-name">
                企业名称 <span className="text-red-500">*</span>
              </label>
              <input
                id="doc-header-company-name"
                data-testid="doc-header-company-name"
                aria-label="企业名称"
                className="w-full h-9 px-3 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                value={form.companyName}
                onChange={(e) => setForm((prev) => ({ ...prev, companyName: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1" htmlFor="doc-header-address">
                地址
              </label>
              <input
                id="doc-header-address"
                data-testid="doc-header-address"
                aria-label="地址"
                className="w-full h-9 px-3 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                value={form.address}
                onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1" htmlFor="doc-header-phone">
                电话
              </label>
              <input
                id="doc-header-phone"
                data-testid="doc-header-phone"
                aria-label="电话"
                className="w-full h-9 px-3 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                value={form.phone}
                onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" onClick={() => void submit()} loading={saving} data-testid="doc-header-save">
              保存
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing(null)}
              disabled={saving}
              data-testid="doc-header-cancel"
            >
              取消
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-neutral-500 py-4 text-center">加载中…</div>
      ) : loadError ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          单据抬头读取失败
          <button
            type="button"
            className="ml-2 font-medium text-primary-700 hover:underline"
            data-testid="doc-header-retry"
            onClick={() => void load()}
          >
            重试
          </button>
        </div>
      ) : headers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500">
          还没有单据抬头，点「新增抬头」添加第一条。
        </div>
      ) : (
        <ul className="space-y-2">
          {headers.map((header) => (
            <li
              key={header.id}
              data-testid={`doc-header-row-${header.id}`}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-neutral-200 p-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-neutral-900 break-words">
                    {header.companyName}
                  </span>
                  {header.isDefault && (
                    <span
                      data-testid={`doc-header-default-badge-${header.id}`}
                      className="rounded bg-primary-50 px-1.5 py-0.5 text-xs font-medium text-primary-700"
                    >
                      默认
                    </span>
                  )}
                </div>
                {header.address && (
                  <div className="mt-1 text-xs text-neutral-500 break-words">地址：{header.address}</div>
                )}
                {header.phone && (
                  <div className="mt-0.5 text-xs text-neutral-500 break-words">电话：{header.phone}</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid={`doc-header-edit-${header.id}`}
                  onClick={() => startEdit(header)}
                >
                  编辑
                </Button>
                {!header.isDefault && (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid={`doc-header-default-${header.id}`}
                    onClick={() => void makeDefault(header)}
                  >
                    设为默认
                  </Button>
                )}
                {confirmDeleteId === header.id ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600"
                      loading={deletingId === header.id}
                      data-testid={`doc-header-confirm-delete-${header.id}`}
                      onClick={() => void remove(header)}
                    >
                      确认删除
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmDeleteId(null)}
                      data-testid={`doc-header-cancel-delete-${header.id}`}
                    >
                      取消
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid={`doc-header-delete-${header.id}`}
                    disabled={headers.length <= 1}
                    title={headers.length <= 1 ? '至少保留一个单据抬头' : undefined}
                    onClick={() => setConfirmDeleteId(header.id)}
                  >
                    删除
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
