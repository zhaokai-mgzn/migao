'use client'

/**
 * 设置 → 打印站（issue #9871 切片 3）。
 *
 * 这一页只做三件事：**生成一次性配对码**（10 分钟，打印站用它换设备 token）／
 * **看本租户的打印站**（在线态 + 本机打印机）／**撤销**。
 * 打印站客户端可以是用已经装好的「生意管家终端」（内置打印站，终端仓 #66）或独立仓
 * migao-print-station；配对后 MIGAO 的打印预览就能选它的打印机静默出纸 ——
 * 不装打印站的门店照旧用系统打印。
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
        subtitle="装在带打印机的电脑上的程序；配对后，MIGAO 的打印预览里可直接选它的打印机出纸"
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/settings"
              className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-800"
            >
              <ArrowLeft className="w-4 h-4" />
              返回设置
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load()}
              loading={loading}
              data-testid="print-stations-refresh"
            >
              <RefreshCw className="w-4 h-4" />
              刷新
            </Button>
          </div>
        }
      />

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">添加打印站</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-sm text-neutral-600">
              <li>在带打印机的那台电脑上装好并打开「生意管家终端」（已内置打印站），或安装独立的「生意管家打印站」。</li>
              <li>点下面「生成配对码」：终端里在顶栏「打印站」输入；独立打印站直接输入。</li>
              <li>配对成功后，这台打印站的打印机出现在下面的列表里。</li>
            </ol>
          </div>
          <Button onClick={() => void createPairCode()} loading={creating} data-testid="print-station-create-code">
            生成配对码
          </Button>
        </div>
        {pairCode && (
          <div className="mt-4 rounded-md bg-primary-50 px-4 py-3" data-testid="print-station-pair-code">
            <div className="text-xs text-neutral-500">配对码（10 分钟内有效，只能用一次）</div>
            <div className="text-2xl font-semibold tracking-[0.3em] text-neutral-900">{pairCode.code}</div>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-900">已配对的打印站</h2>
          {stations && stations.length > 0 && (
            <span className="text-xs text-neutral-500">
              在线 {onlineCount} / {stations.length}
            </span>
          )}
        </div>
        {stations === null ? (
          <div className="py-8 text-center text-sm text-neutral-500">加载中…</div>
        ) : stations.length === 0 ? (
          <div className="py-8 text-center text-sm text-neutral-500" data-testid="print-stations-empty">
            还没有打印站。先在带打印机的电脑上用「生意管家终端」（顶栏 → 打印站）或独立「生意管家打印站」完成配对，再回来生成配对码。
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100" data-testid="print-stations-list">
            {stations.map((station) => (
              <li
                key={station.id}
                className="flex items-start justify-between gap-4 py-3"
                data-testid={`print-station-${station.id}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Printer className="w-4 h-4 text-neutral-400" />
                    <span className="text-sm font-medium text-neutral-900">{station.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        station.online ? 'bg-green-50 text-green-700' : 'bg-neutral-100 text-neutral-500'
                      }`}
                    >
                      {station.online ? '在线' : '离线'}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {(station.printers ?? []).length === 0 ? (
                      <span className="text-xs text-neutral-400">还没有上报打印机</span>
                    ) : (
                      station.printers.map((printer) => (
                        <span
                          key={printer.name}
                          className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600"
                        >
                          {printer.name}
                        </span>
                      ))
                    )}
                  </div>
                  <div className="mt-1 text-xs text-neutral-400">
                    {station.platform ? `${station.platform} · ` : ''}
                    版本 {station.agentVersion || '—'}
                    {station.online ? '' : ' · 打印站那台电脑需开着并联网'}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void revoke(station)}
                  data-testid={`print-station-revoke-${station.id}`}
                >
                  <Trash2 className="w-4 h-4" />
                  撤销
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
