/**
 * 交付日期提示（#10465 / #10710）—— 工人端报工页与裁高计算页共用的**唯一**呈现件。
 *
 * 状态由服务端按业务日算好（`delivery_state` / `delivery_date` / `delivery_days_left`），
 * 本组件只把 `reportDeliveryView` 的三档结果落成屏幕：
 * - 超期 / 今天 / 临近 ⇒ 强提示条（左侧警示圆牌 + 标题 + 日期），不可关闭、不阻断操作；
 * - 正常 / 未设置 ⇒ 一行次要文字；
 * - closed / 旧后端缺字段 ⇒ 什么都不渲染。
 */
import { Text, View } from '@tarojs/components'
import { reportDeliveryView, type DeliverySource } from '../utils/reportDelivery'
import './DeliveryHint.scss'

interface DeliveryHintProps {
  source: DeliverySource | null | undefined
  testId: string
  lineTestId: string
  className?: string
}

export function DeliveryHint({ source, testId, lineTestId, className }: DeliveryHintProps) {
  const view = reportDeliveryView(source)
  if (view.tone === 'none') return null
  const extra = className ? ` ${className}` : ''
  if (view.tone === 'normal' || view.tone === 'unset') {
    return (
      <Text className={`delivery-hint-line${extra}`} data-testid={lineTestId}>
        {view.title}
      </Text>
    )
  }
  return (
    <View
      className={`delivery-hint is-${view.tone}${extra}`}
      data-testid={testId}
      data-tone={view.tone}
    >
      <View className='delivery-hint__badge' aria-hidden='true'>
        <Text className='delivery-hint__mark'>!</Text>
      </View>
      <View className='delivery-hint__body'>
        <Text className='delivery-hint__title'>{view.title}</Text>
        {view.detail ? <Text className='delivery-hint__detail'>{view.detail}</Text> : null}
      </View>
    </View>
  )
}

export default DeliveryHint
