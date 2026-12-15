'use client'

/**
 * 打印站打印机选择（issue #9871）—— 打印预览的**可选增强**入口。
 *
 * 装在带打印机的电脑上的「生意管家打印站」在线时，它的打印机出现在这里；
 * 选中 + 发送 ⇒ `POST /api/admin/print-stations/jobs`（服务器沿 SSE 长连接推给打印站、
 * 由打印站静默出纸）。**原来的「打印」按钮（window.print() 系统对话框）完全不动**。
 *
 * 没有打印站 / 全离线 ⇒ 本组件**不渲染**（不占位、不摆空下拉、不去装样子）。
 * 调用方负责按权限门控（本组件自己会发 `GET /api/admin/print-stations`，该面要求 system:manage）。
 */
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { extractApiErrorMessage } from '@/lib/api-error'
import { printStationApi, type PrintStationDocTarget, type PrintStationView } from '@/lib/api'

interface PrintStationPickerProps {
  docTarget: PrintStationDocTarget
  orderId: string
  mediaId: string
}

export default function PrintStationPicker({ docTarget, orderId, mediaId }: PrintStationPickerProps) {
  const [stations, setStations] = useState<PrintStationView[] | null>(null)
  const [selected, setSelected] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true
    printStationApi
      .list()
      .then((res) => {
        if (alive) setStations(res.data?.data ?? [])
      })
      .catch(() => {
        // 读不到（无权限/网络）⇒ 当作没有打印站：不打扰商家（原打印路径照常可用）
        if (alive) setStations([])
      })
    return () => {
      alive = false
    }
  }, [])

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
    <span className="inline-flex items-center gap-1" data-testid="print-station-picker">
      <select
        value={selected}
        onChange={(event) => setSelected(event.target.value)}
        data-testid="print-station-select"
        aria-label="选择打印站打印机"
        className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-xs text-neutral-800 outline-none focus:border-primary-400"
      >
        <option value="">打印站打印…</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Button variant="secondary" size="sm" onClick={() => void send()} loading={sending} data-testid="print-station-send">
        发送
      </Button>
      {notice && (
        <span className="text-xs text-neutral-500" data-testid="print-station-notice">
          {notice}
        </span>
      )}
    </span>
  )
}
