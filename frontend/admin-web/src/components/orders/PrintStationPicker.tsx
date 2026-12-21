'use client'

/**
 * 出纸位置选择（issue #10157）—— 一个下拉，按「本机（这台电脑）/ 远程打印站」分组。
 *
 * - 本机：终端在运行就自动列出的本机打印机（不需要配对）+「系统打印…」兜底；
 * - 远程：已配对的打印站（按站点名列出，离线置灰）。
 *
 * 本组件只负责「选」：选中即写入按单据+纸型的记忆（调用方 `onChange` 负责落盘），
 * 真正的出纸由主「打印」按钮触发（本机 / 远程 → 静默出纸；系统打印 → 原链路）。
 */
import { SELECT_CONTROL } from '@/components/ui/Select'
import type { PrintStationView } from '@/lib/api-print-stations'
import type { LocalPrinter } from '@/lib/local-print-agent'
import {
  destinationValue,
  parseDestinationValue,
  type PrintDestination,
} from '@/lib/print-destination'

interface PrintStationPickerProps {
  /** 远程打印站（已配对） */
  stations: readonly PrintStationView[]
  /** 本机打印机（终端本机服务自动发现；没开终端 ⇒ 空数组） */
  localPrinters: readonly LocalPrinter[]
  value: PrintDestination
  onChange: (dest: PrintDestination) => void
}

export default function PrintStationPicker({
  stations,
  localPrinters,
  value,
  onChange,
}: PrintStationPickerProps) {
  const remote = stations.filter((station) => (station.printers ?? []).length > 0)
  if (localPrinters.length === 0 && remote.length === 0) return null

  // 记忆里的目标此刻不可用 ⇒ 显示回退后的值，不摆一个选不中的空选项
  const known =
    value.kind === 'system' ||
    (value.kind === 'local' && localPrinters.some((printer) => printer.name === value.printerName)) ||
    (value.kind === 'station' &&
      stations.some(
        (station) =>
          station.id === value.stationId &&
          station.online &&
          (station.printers ?? []).some((printer) => printer.name === value.printerName),
      ))
  const selectValue = known ? destinationValue(value) : 'system'

  return (
    <select
      data-testid="print-station-select"
      aria-label="选择打印机"
      className={SELECT_CONTROL}
      value={selectValue}
      onChange={(event) => {
        const next = parseDestinationValue(event.target.value, stations, localPrinters)
        if (next) onChange(next)
      }}
    >
      <optgroup label="本机（这台电脑）">
        <option value="system">系统打印…（弹出系统面板）</option>
        {localPrinters.map((printer) => (
          <option key={printer.name} value={`local::${printer.name}`}>
            {printer.name} · 本机打印机
          </option>
        ))}
      </optgroup>
      {remote.length > 0 && (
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
