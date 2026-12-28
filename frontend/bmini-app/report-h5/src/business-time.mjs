// 业务时区时间展示的单一真值（issue #10439；issue #10777 起时区读取系统配置）。
//
// 与 bmini Taro 侧共用 `shared/worker/timezone.mjs`（同一套换算规则，不再各写一份）：
//   · 带时区（`Z` / `±HH:MM`）⇒ 按系统业务时区（缺省 Asia/Shanghai）换算；
//   · 不带时区（老形态 / 本地日期时间）⇒ 保持「只切不改」；
//   · 缺值 / 太短 / 解析失败 ⇒ 空串（不编时间）。
export {
  businessClockText,
  businessDateTimeText,
  formatBusinessClock,
  formatBusinessDate,
  formatBusinessDateTime,
  getBusinessTimeZone,
  isValidBusinessTimeZone,
  setBusinessTimeZone,
} from '../../shared/worker/timezone.mjs'
