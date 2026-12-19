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
import { ArrowLeft, FileText, Printer, RefreshCw, Trash2, Wifi } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button, EmptyState, PageCard, PageHeader } from '@/components/ui'
import ListLoadError from '@/components/common/ListLoadError'
import { extractApiErrorMessage } from '@/lib/api-error'
import { printStationApi, type PrintStationView } from '@/lib/api-print-stations'
import {
  getLocalStationId,
  markPairingStarted,
  maybeBindLocalStation,
  setLocalStationId,
} from '@/lib/print-station-local'

export default function PrintStationsPage() {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pairCode, setPairCode] = useState<{ code: string; expiresAt: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const [localStationId, setLocalStationIdState] = useState<number | null>(() => getLocalStationId())

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await printStationApi.list()
      const list = res.data?.data ?? []
      setStations(list)
      // 终端用本机生成的配对码上线后，新出现的那一台自动认领为「这台电脑」的打印站
      setLocalStationIdState(maybeBindLocalStation(list))
      setLoadFailed(false)
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '加载打印站失败'))
      setStations(null)
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 配对码生成后，终端一上线（列表里多出打印站）就自动认领为「本机」并停止轮询（issue #10157）
  useEffect(() => {
    if (!pairCode || localStationId !== null) return
    const expiresAt = Date.parse(pairCode.expiresAt)
    const timer = window.setInterval(() => {
      if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
        window.clearInterval(timer)
        return
      }
      void load()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [pairCode, localStationId, load])

  const createPairCode = async () => {
    setCreating(true)
    try {
      const res = await printStationApi.createPairCode()
      const data = res.data?.data
      if (data?.code) {
        // 记下这次配对的起点：终端用这个码上线后，列表里新出现的那一台就是「这台电脑」的打印站
        markPairingStarted((stations ?? []).map((station) => station.id))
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

  const printerCount = (stations ?? []).reduce((sum, station) => sum + (station.printers?.length ?? 0), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        className="flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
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

      <div className="grid gap-4 sm:grid-cols-3">
        <PageCard className="flex items-center gap-3 p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-50">
            <Printer className="w-5 h-5 text-primary-600" aria-hidden />
          </span>
          <div>
            <div className="text-xs text-neutral-500">已配对打印站</div>
            <div className="text-xl font-semibold text-neutral-900" data-testid="print-stations-metric-total">{stations === null || loadFailed ? '—' : stations.length}</div>
          </div>
        </PageCard>
        <PageCard className="flex items-center gap-3 p-4">
          <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${onlineCount > 0 ? 'bg-green-50' : 'bg-neutral-100'}`}>
            <Wifi className={`w-5 h-5 ${onlineCount > 0 ? 'text-green-600' : 'text-neutral-400'}`} aria-hidden />
          </span>
          <div>
            <div className="text-xs text-neutral-500">当前在线</div>
            <div className="text-xl font-semibold text-neutral-900" data-testid="print-stations-metric-online">{stations === null || loadFailed ? '—' : onlineCount}</div>
          </div>
        </PageCard>
        <PageCard className="flex items-center gap-3 p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100">
            <FileText className="w-5 h-5 text-neutral-500" aria-hidden />
          </span>
          <div>
            <div className="text-xs text-neutral-500">已上报打印机</div>
            <div className="text-xl font-semibold text-neutral-900" data-testid="print-stations-metric-printers">{stations === null || loadFailed ? '—' : printerCount}</div>
          </div>
        </PageCard>
      </div>

      <PageCard padded={false} className="overflow-hidden">
        <div className="grid xl:grid-cols-[minmax(0,1fr)_380px]">
          <section className="p-5 sm:p-6" data-testid="print-stations-list-section">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-neutral-900">已配对的打印站</h2>
                <p className="mt-1 text-sm text-neutral-500">一台电脑一条记录；在打印预览里按「打印机 · 打印站」选择目标。</p>
              </div>
              {stations && stations.length > 0 && (
                <span className="rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs text-neutral-500">
                  在线 {onlineCount} / {stations.length}
                </span>
              )}
            </div>

            {loadFailed && (
              <div className="mt-4">
                <ListLoadError
                  testId="print-stations-load-error"
                  message="打印站列表没读到（不是没有打印站，可能是网络或服务暂时不可用）"
                  onRetry={() => void load()}
                  retrying={loading}
                />
              </div>
            )}
            {stations === null && !loadFailed ? (
              <div className="mt-5 space-y-3 rounded-lg border border-neutral-100 p-4" aria-busy="true" aria-label="加载打印站">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 animate-pulse rounded-lg bg-neutral-100" />
                  <div className="h-4 w-40 animate-pulse rounded bg-neutral-100" />
                </div>
                <div className="h-3 w-2/3 animate-pulse rounded bg-neutral-100" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-neutral-100" />
              </div>
            ) : stations === null ? null
            : stations.length === 0 && !loadFailed ? (
              <EmptyState
                icon="inbox"
                title="还没有打印站"
                description="在右侧生成 6 位配对码，到那台电脑的「生意管家终端」顶栏「打印站」里输入即可配对。"
                testId="print-stations-empty"
                className="py-10"
              />
            ) : (
              <ul className="mt-2 divide-y divide-neutral-100" data-testid="print-stations-list">
                {stations.map((station) => (
                  <li
                    key={station.id}
                    className="flex flex-col gap-3 py-4 first:pt-2 sm:flex-row sm:items-start sm:justify-between"
                    data-testid={`print-station-${station.id}`}
                  >
                    <div className="flex min-w-0 gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100">
                        <Printer className="w-4 h-4 text-neutral-500" aria-hidden />
                      </span>
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-semibold text-neutral-900">{station.name}</span>
                          {station.id === localStationId && (
                            <span
                              className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700"
                              data-testid={`print-station-local-badge-${station.id}`}
                            >
                              这台电脑
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
                            <span className={`h-1.5 w-1.5 rounded-full ${station.online ? 'bg-green-500' : 'bg-neutral-300'}`} aria-hidden />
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
                    </div>
                    <div className="flex flex-wrap items-center gap-2 self-start">
                      {station.id === localStationId ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setLocalStationId(null)
                            setLocalStationIdState(null)
                          }}
                          data-testid={`print-station-clear-local-${station.id}`}
                        >
                          取消本机标记
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setLocalStationId(station.id)
                            setLocalStationIdState(station.id)
                          }}
                          data-testid={`print-station-set-local-${station.id}`}
                        >
                          设为本机
                        </Button>
                      )}
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void revoke(station)}
                        icon={<Trash2 className="w-4 h-4" />}
                        data-testid={`print-station-revoke-${station.id}`}
                      >
                        撤销
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="border-t border-neutral-100 bg-neutral-50/40 p-5 sm:p-6 xl:border-l xl:border-t-0">
            <h2 className="text-base font-semibold text-neutral-900">添加打印站</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-4 text-sm leading-6 text-neutral-600">
              <li>在带打印机的那台电脑上装好并打开「生意管家终端」。</li>
              <li>在带打印机的那台电脑上点「生成配对码」，到这台电脑的终端顶栏「打印站」里输入。</li>
              <li>配对成功后会自动记作这台电脑的打印站；在别的设备生成码时，可在左侧点「设为本机」。</li>
            </ol>
            <Button
              onClick={() => void createPairCode()}
              loading={creating}
              className="mt-4 w-full"
              data-testid="print-station-create-code"
            >
              生成配对码
            </Button>
            {pairCode ? (
              <div className="mt-4 rounded-lg border border-primary-200 bg-white p-4" data-testid="print-station-pair-code">
                <div className="text-xs text-neutral-500">配对码（10 分钟内有效，只能用一次）</div>
                <div className="mt-1 text-3xl font-semibold tracking-[0.35em] text-neutral-900">{pairCode.code}</div>
                <p className="mt-2 text-xs leading-5 text-neutral-500">
                  到那台电脑的「生意管家终端」顶栏点「打印站」，把 6 位码填进去即可。
                </p>
              </div>
            ) : (
              <p className="mt-4 rounded-lg border border-dashed border-neutral-200 px-3 py-3 text-xs leading-5 text-neutral-500">
                配对码一次只能配一台电脑；配第二台时再生成一个新码。
              </p>
            )}
            <p className="mt-4 text-xs leading-5 text-neutral-400">
              找不到入口？在商家后台「企业基础设置 → 企业信息 → 打印站」生成。
            </p>
          </aside>
        </div>
        <div className="border-t border-neutral-100 bg-neutral-50/40 px-5 py-3 text-xs leading-5 text-neutral-500 sm:px-6">
          打印站只建立出站连接，不需要在路由器上开放端口。若显示离线，先确认那台电脑开着、终端正在运行且已联网。
        </div>
      </PageCard>
    </div>
  )
}
