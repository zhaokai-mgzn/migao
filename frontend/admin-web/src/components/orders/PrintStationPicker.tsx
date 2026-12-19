'use client'

/**
 * 打印出纸位置选择（issue #10157）—— 一个下拉，按「本机（这台电脑）/ 远程打印站」分组。
 *
 * 打印站 = 装在带打印机那台电脑上的「生意管家终端」（已配对一次；之后开机自启托盘常驻）。
 * 「本机」只是**这台电脑上那台打印站**的标签（由配对关系自动认出，判不出来不猜），
 * 不是第二道配对。没有打印站 / 无权限 ⇒ 本组件不渲染，原系统打印路径照常可用。
 *
 * 本组件只负责「选」：选中即写入按单据+纸型的记忆（调用方 `onChange` 负责落盘），
 * 真正的出纸由主「打印」按钮触发（系统打印 → 原链路；打印站 → 服务器下发静默出纸）。
 */
import { SELECT_CONTROL } from '@/components/ui/Select'
import type { PrintStationView } from '@/lib/api-print-stations'
import {
  destinationValue,
  parseDestinationValue,
  type PrintDestination,
} from '@/lib/print-destination'

interface PrintStationPickerProps {
  stations: readonly PrintStationView[]
  /** 本机（这台电脑）的打印站 id；判不出来 ⇒ `null` */
  localStationId: number | null
  value: PrintDestination
  onChange: (dest: PrintDestination) => void
}

export default function PrintStationPicker({
  stations,
  localStationId,
  value,
  onChange,
}: PrintStationPickerProps) {
  const local = localStationId !== null ? stations.find((station) => station.id === localStationId) : undefined
  const remote = stations.filter((station) => station.id !== local?.id)
  const hasLocalPrinters = (local?.printers ?? []).length > 0
  const hasRemotePrinters = remote.some((station) => (station.printers ?? []).length > 0)
  if (!hasLocalPrinters && !hasRemotePrinters) return null

  // 记忆里的目标此刻不可用（离线 / 已撤销）⇒ 显示回退后的值，不摆一个选不中的空选项
  const known =
    value.kind === 'system' ||
    stations.some(
      (station) =>
        station.id === value.stationId &&
        station.online &&
        (station.printers ?? []).some((printer) => printer.name === value.printerName),
    )
  const selectValue = known ? destinationValue(value) : 'system'

  return (
    <select
      data-testid="print-station-select"
      aria-label="选择打印机"
      className={SELECT_CONTROL}
      value={selectValue}
      onChange={(event) => {
        const next = parseDestinationValue(event.target.value, stations)
        if (next) onChange(next)
      }}
    >
      <optgroup label="本机（这台电脑）">
        <option value="system">系统打印…（弹出系统面板）</option>
        {local &&
          (local.printers ?? []).map((printer) => (
            <option
              key={`${local.id}::${printer.name}`}
              value={`station:${local.id}::${printer.name}`}
              disabled={!local.online}
            >
              {printer.name} · 本机打印站{local.online ? '' : ' · 离线'}
            </option>
          ))}
      </optgroup>
      {hasRemotePrinters && (
        <optgroup label="远程打印站">
          {remote.flatMap((station) =>
            (station.printers ?? []).map((printer) => (
              <option
                key={`${station.id}::${printer.name}`}
                value={`station:${station.id}::${printer.name}`}
                disabled={!station.online}
              >
                {printer.name} · {station.name}
                {station.online ? '' : ' · 离线'}
              </option>
            )),
          )}
        </optgroup>
      )}
    </select>
  )
}
