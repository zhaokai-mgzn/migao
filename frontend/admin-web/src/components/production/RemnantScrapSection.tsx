'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Button, Pagination } from '@/components/ui'
import { remnantScrapApi } from '@/lib/remnant-scrap-api'
import type { PageResponse } from '@/types'
import type { RawScrapLine } from '@/types/remnant-scrap'

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100]

function scrapReadErrorCopy(err: unknown): string {
  const status =
    (err as { response?: { status?: number } })?.response?.status ??
    (err as { status?: number })?.status
  if (status === 403) {
    return '你没有查看「余料台账」的权限（本页属于生产管理）—— 请联系管理员开通「生产管理」查看权限后重试'
  }
  return '报废原料暂时读不到（读数服务暂时不可用）—— 请稍后重试'
}

function num(value?: number | null): string {
  return value === undefined || value === null ? '—' : Number(value).toFixed(2)
}

function time(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN')
}

/** 余料台账页的「报废原料」分区（issue #10469）：不新增菜单，只读列表。 */
export default function RemnantScrapSection() {
  const [data, setData] = useState<PageResponse<RawScrapLine> | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[3])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await remnantScrapApi.list({ page, size: pageSize })
      setData(res.data?.data ?? null)
    } catch (e) {
      setData(null)
      setError(scrapReadErrorCopy(e))
    }
    setLoading(false)
  }, [page, pageSize])

  useEffect(() => {
    void load()
  }, [load])

  const rows = data?.items ?? []

  return (
    <div data-testid="raw-scrap-section" className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-neutral-900">报废原料</h2>
          <p className="text-xs text-neutral-500">
            裁剪后订单终止时不可回库的批次原料（零价值，只记实物数量与来源）
          </p>
        </div>
        <span className="text-xs text-neutral-500">共 {error ? '—' : (data?.total ?? 0)} 条</span>
      </div>
      {error && (
        <div
          data-testid="raw-scrap-load-failed"
          role="alert"
          className="flex shrink-0 items-start gap-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            重试
          </Button>
        </div>
      )}
      <div
        data-testid="raw-scrap-table-scroll"
        className="min-h-0 flex-1 overflow-auto rounded-lg border border-neutral-200 bg-white"
      >
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-neutral-50 text-neutral-500">
            <tr>
              {['来源订单', '加工单', '商品', '来源批次', '缸号', '报废米数', '原因', '登记'].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-neutral-400">
                  读取中…
                </td>
              </tr>
            )}
            {!loading && !error && rows.length === 0 && (
              <tr>
                <td colSpan={8} data-testid="raw-scrap-empty" className="px-3 py-6 text-center text-neutral-400">
                  还没有报废原料记录
                </td>
              </tr>
            )}
            {!loading &&
              rows.map((row) => (
                <tr key={row.id} data-testid={`raw-scrap-row-${row.id}`} className="border-t border-neutral-100">
                  <td className="whitespace-nowrap px-3 py-1.5">{row.sourceOrderNo}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{row.sourceProcessingOrderNo}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    {row.productName || row.productId}
                    {row.skuCode ? <span className="ml-1 text-neutral-400">{row.skuCode}</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5">{row.batchNo}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{row.dyeLot || '—'}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{num(row.scrapMeters)} 米</td>
                  <td className="px-3 py-1.5">{row.scrapReason}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    {row.createdBy || '—'} · {time(row.createdAt)}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {!loading && !error && (data?.total ?? 0) > 0 && (
        <div data-testid="raw-scrap-pagination" className="shrink-0 rounded-lg border border-neutral-200 bg-white">
          <Pagination
            current={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            onChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size)
              setPage(1)
            }}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
          />
        </div>
      )}
    </div>
  )
}
