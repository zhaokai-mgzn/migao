'use client'

/**
 * 打印站打印机选择（issue #9871）—— 打印预览的**可选增强**入口。
 *
 * 带打印机的电脑上「生意管家终端」内置打印站在线时，它的打印机出现在这里；
 * 选中 + 发送 ⇒ `POST /api/admin/print-stations/jobs`（服务器沿 SSE 长连接推给打印站、
 * 由打印站静默出纸）。**原来的「打印」按钮（window.print() 系统对话框）完全不动**。
 *
 * 没有打印站 / 全离线 ⇒ 本组件**不渲染**（不占位、不摆空下拉、不去装样子）。
 * 调用方负责按权限门控（本组件自己会发 `GET /api/admin/print-stations`，该面要求 system:manage）。
 */
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { SELECT_CONTROL } from '@/components/ui/Select'
import { extractApiErrorMessage } from '@/lib/api-error'
import {
  printStationApi,
  type PrintStationDocTarget,
  type PrintStationJobView,
  type PrintStationView,
} from '@/lib/api-print-stations'

interface PrintStationPickerProps {
  docTarget: PrintStationDocTarget
  orderId: string
  mediaId: string
  /** 任务已下发（status=dispatched）后回调 —— 联合打印据此把「当前这一张」记为已出纸（issue #9971） */
  onSent?: (job: PrintStationJobView) => void
  /** 是否有在线可选打印站（≥1 台在线且有打印机）—— 联合打印据此决定要不要自动弹浏览器对话框（issue #10147） */
  onAvailableChange?: (available: boolean) => void
}

export default function PrintStationPicker({
  docTarget,
  orderId,
  mediaId,
  onSent,
  onAvailableChange,
}: PrintStationPickerProps) {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const [selected, setSelected] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  // 默认收起（2026-12-16 界面简化）：只露出「打印站打印」入口，点开才出现打印机下拉 + 发送。
  const [open, setOpen] = useState(false)

  // 换单据（联合打印逐张 / 预览切换）⇒ 上一张的「已发送」回执不再对应当前这张
  useEffect(() => {
    setNotice('')
  }, [docTarget, orderId])

  useEffect(() => {
    let alive = true
    printStationApi
      .list()
      .then((res) => {
        if (!alive) return
        const list = res.data?.data ?? []
        setStations(list)
        onAvailableChange?.(list.some((station) => station.online && station.printers.length > 0))
      })
      .catch(() => {
        // 读不到（无权限/网络）⇒ 当作没有打印站：不打扰商家（原打印路径照常可用）
        if (alive) {
          setStations([])
          onAvailableChange?.(false)
        }
      })
    return () => {
      alive = false
    }
  }, [onAvailableChange])

  const options = useMemo(
    () =>
      (stations ?? []).flatMap((station) =>
        station.online
          ? station.printers.map((printer) => ({
              value: `${station.id}::${printer.name}`,
              label: `${printer.name} · ${station.name}`,
              stationId: station.id,
              stationName: station.name,
              printerName: printer.name,
            }))
          : [],
      ),
    [stations],
  )

  if (!stations || options.length === 0) {
    return null
  }

  const send = async () => {
    const picked = options.find((option) => option.value === selected)
    if (!picked) {
      toast.error('请先选择一台打印站打印机')
      return
    }
    setSending(true)
    setNotice('')
    try {
      const res = await printStationApi.createJob({
        stationId: picked.stationId,
        printerName: picked.printerName,
        docTarget,
        orderId,
        mediaId,
      })
      const job = res.data?.data
      if (job?.status === 'dispatched') {
        toast.success(`已发送到「${picked.stationName}」的 ${picked.printerName}，请到那台打印机取纸`)
        setNotice(`已发送（任务 #${job.id}）`)
        onSent?.(job)
      } else {
        toast.error(job?.errorMessage || '打印任务未下发')
      }
    } catch (error) {
      toast.error(extractApiErrorMessage(error, '发送到打印站失败'))
    } finally {
      setSending(false)
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="print-station-picker">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        data-testid="print-station-toggle"
      >
        打印站打印
      </Button>
      {open && (
        <>
          <select
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            data-testid="print-station-select"
            aria-label="选择打印站打印机"
            className={SELECT_CONTROL}
          >
            <option value="">选择打印机…</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void send()}
            loading={sending}
            data-testid="print-station-send"
          >
            发送
          </Button>
        </>
      )}
      {notice && (
        <span className="text-xs text-neutral-500" data-testid="print-station-notice">
          {notice}
        </span>
      )}
    </span>
  )
}
