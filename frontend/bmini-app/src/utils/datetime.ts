/**
 * 时间展示的**单一真值**（issue #6666 判据 8；issue #10777 起按系统业务时区换算）
 *
 * 口径（取对话气泡那份，信息量最合手）：**今天只给 `HH:MM`，非今天给 `MM-DD HH:MM`**；
 * 解析不了 ⇒ 空串（**不编时间**）。
 */
import { formatBusinessDate, formatBusinessMessageTime } from './timezone'

export function formatMessageTime(value: string | null | undefined): string {
  if (!value) return ''
  if (!formatBusinessDate(value)) return ''
  return formatBusinessMessageTime(value)
}
