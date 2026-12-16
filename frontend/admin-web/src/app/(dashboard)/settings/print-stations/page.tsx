'use client'

/**
 * 设置 → 打印站（issue #9871 切片 3）。
 *
 * 这一页只做三件事：**生成一次性配对码**（10 分钟，打印站用它换设备 token）／
 * **看本租户的打印站**（在线态 + 本机打印机）／**撤销**。
 * 打印站客户端 = 已经装好的「生意管家终端」（内置打印站，终端仓 #66）；配对后
 * 生意管家的打印预览就能选它的打印机静默出纸 —— 没装终端的门店照旧用系统打印。
 * 历史独立打印站仓 migao-print-station 已归档只读（2026-12-15）。
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Printer, RefreshCw, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button, PageHeader } from '@/components/ui'
import { extractApiErrorMessage } from '@/lib/api-error'
import { printStationApi, type PrintStationView } from '@/lib/api-print-stations'

export default function PrintStationsPage() {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [pairCode, setPairCode] = useState<{ code: string; expiresAt: string } | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await printStationApi.list()
      setStations(res.data?.data ?? [])
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '加载打印站失败'))
      setStations([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const createPairCode = async () => {
    setCreating(true)
    try {
      const res = await printStationApi.createPairCode()
      const data = res.data?.data
      if (data?.code) {
        setPairCode(data)
        toast.success('配对码已生成')
      } else {
        toast.error('生成配对码失败，请重试')
      }
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '生成配对码失败'))
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (station: PrintStationView) => {
    try {
      await printStationApi.revoke(station.id)
      toast.success(`已撤销「${station.name}」`)
      await load()
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '撤销打印站失败'))
    }
  }

  const onlineCount = (stations ?? []).filter((station) => station.online).length

  return (
    <div className="space-y-6">
      <PageHeader
        title="打印站"
        subtitle="装在带打印机的那台电脑上的「生意管家终端」；配对后，打印预览里可直接选它的打印机出纸"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Link
              href="/settings"
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden />
              返回设置
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load()}
              loading={loading}
              icon={<RefreshCw className="w-4 h-4" />}
              data-testid="print-stations-refresh"
            >
              刷新
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] xl:items-start">
      <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-neutral-900">添加打印站</h2>
            <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-sm leading-6 text-neutral-600">
              <li>在带打印机的那台电脑上装好并打开「生意管家终端」（已内置打印站）。</li>
              <li>点下面「生成配对码」，在终端顶栏「打印站」里输入。</li>
              <li>配对成功后，这台打印站的打印机出现在下面的列表里。</li>
            </ol>
          </div>
          <Button
            onClick={() => void createPairCode()}
            loading={creating}
            className="w-full shrink-0 sm:w-auto"
            data-testid="print-station-create-code"
          >
            生成配对码
          </Button>
        </div>
        {pairCode && (
          <div
            className="mt-5 flex flex-col gap-2 rounded-lg border border-primary-100 bg-primary-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            data-testid="print-station-pair-code"
          >
            <div>
              <div className="text-xs text-neutral-500">配对码（10 分钟内有效，只能用一次）</div>
              <div className="mt-0.5 text-3xl font-semibold tracking-[0.35em] text-neutral-900">{pairCode.code}</div>
            </div>
            <p className="max-w-xs text-xs leading-5 text-neutral-500">
              到那台电脑的「生意管家终端」顶栏点「打印站」，把 6 位码填进去即可。
            </p>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-100">
              <Printer className="w-4 h-4 text-neutral-500" aria-hidden />
            </span>
            <h2 className="text-base font-semibold text-neutral-900">已配对的打印站</h2>
          </div>
          {stations && stations.length > 0 && (
            <span className="text-xs text-neutral-500">
              在线 {onlineCount} / {stations.length}
            </span>
          )}
        </div>

        {stations === null ? (
          <div className="mt-4 space-y-3" aria-busy="true" aria-label="加载打印站">
            <div className="h-4 w-1/3 animate-pulse rounded bg-neutral-100" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-neutral-100" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-neutral-100" />
          </div>
        ) : stations.length === 0 ? (
          <div
            className="mt-4 flex flex-col items-center gap-2 rounded-lg border border-dashed border-neutral-200 px-4 py-10 text-center"
            data-testid="print-stations-empty"
          >
            <Printer className="w-5 h-5 text-neutral-300" aria-hidden />
            <p className="text-sm text-neutral-500">
              还没有打印站。先在下面点「生成配对码」，再到那台电脑的「生意管家终端」顶栏「打印站」里输入。
            </p>
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-neutral-100" data-testid="print-stations-list">
            {stations.map((station) => (
              <li
                key={station.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
                data-testid={`print-station-${station.id}`}
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-100">
                      <Printer className="w-4 h-4 text-neutral-500" aria-hidden />
                    </span>
                    <span className="text-sm font-medium text-neutral-900">{station.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        station.online ? 'bg-green-50 text-green-700' : 'bg-neutral-100 text-neutral-500'
                      }`}
                    >
                      {station.online ? '在线' : '离线'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(station.printers ?? []).length === 0 ? (
                      <span className="text-xs text-neutral-400">还没有上报打印机</span>
                    ) : (
                      station.printers.map((printer) => (
                        <span
                          key={printer.name}
                          className="max-w-full break-all rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs text-neutral-600"
                          title={printer.name}
                        >
                          {printer.name}
                        </span>
                      ))
                    )}
                  </div>
                  <div className="text-xs text-neutral-400">
                    {station.platform ? `${station.platform} · ` : ''}
                    版本 {station.agentVersion || '—'}
                    {station.online ? '' : ' · 打印站那台电脑需开着并联网'}
                  </div>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void revoke(station)}
                  icon={<Trash2 className="w-4 h-4" />}
                  className="self-start"
                  data-testid={`print-station-revoke-${station.id}`}
                >
                  撤销
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
    </div>
  )
}
