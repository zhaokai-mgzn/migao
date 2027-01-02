import { useMemo, useState } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import {
  reportFullRollOutbound,
  type CutBatchData,
  type FullRollItem,
} from '../services/cutBatchService'

interface Props {
  code: string
  data: CutBatchData
  onDone: () => Promise<void>
}

function fmt(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  const num = Number(value)
  return Number.isFinite(num) ? String(num) : '—'
}

function rollCountOf(item: FullRollItem): number {
  const n = Number(item.roll_count)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

/**
 * 整卷面料单扫码出库面板（issue #11062）：按卷逐卷选/扫布料批次，提交后只登记出库
 * （扣批次账 + 原料出库单）；订单仍待发货。复用整单扫码报工页的登录/短码/幂等流程。
 */
export default function FullRollOutboundPanel({ code, data, onDone }: Props) {
  const items = useMemo(() => data.full_roll_items ?? [], [data.full_roll_items])
  const registered = Boolean(data.outbound_registered)
  const [values, setValues] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const keyOf = (itemId: string, index: number) => `${itemId}#${index}`
  const missing = items.reduce((count, item) => {
    const n = rollCountOf(item)
    for (let i = 0; i < n; i += 1) {
      if ((values[keyOf(item.order_item_id, i)] ?? '').trim() === '') count += 1
    }
    return count
  }, 0)
  const canSubmit = missing === 0

  const submit = async () => {
    if (submitting || missing > 0) return
    setSubmitting(true)
    setError('')
    setSuccess('')
    const rolls = items.flatMap((item) => {
      const n = rollCountOf(item)
      return Array.from({ length: n }, (_, i) => ({
        order_item_id: item.order_item_id,
        batch_no: (values[keyOf(item.order_item_id, i)] ?? '').trim(),
      }))
    })
    const res = await reportFullRollOutbound(code, rolls)
    setSubmitting(false)
    if (!res.success || !res.data) {
      setError(res.message || '整卷出库登记失败，请重试')
      return
    }
    setSuccess(`已登记出库${res.data.outbound_no ? `（出库单 ${res.data.outbound_no}）` : ''}`)
    await onDone()
  }

  return (
    <>
      <View className='cut-batch-page__panel' data-testid='full-roll-summary'>
        <Text className='cut-batch-page__order' data-testid='full-roll-order-no'>
          面料单 {data.processing_order_no}
        </Text>
        <Text className='cut-batch-page__counts'>
          {registered
            ? '整卷出库已登记'
            : `整卷 ${items.reduce((n, item) => n + rollCountOf(item), 0)} 卷 · 待选批次`}
        </Text>
        <View className='cut-batch-page__order-info' data-testid='full-roll-order-info'>
          <Text className='cut-batch-page__meta'>订单号：{data.order_no || '—'}</Text>
          <Text className='cut-batch-page__meta'>客户：{data.customer_name || '—'}</Text>
          <Text className='cut-batch-page__meta'>制单人：{data.created_by_name || '—'}</Text>
        </View>
        <Text className='cut-batch-page__hint'>
          整卷出库：请按卷逐一扫/选布料批次；登记后只扣批次账并生成原料出库单，订单仍需另行发货。
        </Text>
        {registered ? (
          <Text className='cut-batch-page__success' data-testid='full-roll-registered'>
            已登记出库{data.outbound_no ? `：出库单 ${data.outbound_no}` : ''}
          </Text>
        ) : null}
        {success !== '' ? (
          <Text className='cut-batch-page__success' data-testid='full-roll-success'>
            {success}
          </Text>
        ) : null}
        {error !== '' ? (
          <Text className='cut-batch-page__error' data-testid='full-roll-error'>
            {error}
          </Text>
        ) : null}
      </View>

      {items.map((item) => {
        const n = rollCountOf(item)
        const candidates = item.candidates ?? []
        return (
          <View
            className='cut-batch-page__set'
            key={item.order_item_id}
            data-testid={`full-roll-item-${item.order_item_id}`}
          >
            <Text className='cut-batch-page__set-title'>{item.product_name || '—'}</Text>
            <Text className='cut-batch-page__set-meta'>
              货号 {item.sku || '—'} · 整卷 {n} 卷 × 每卷 {fmt(item.roll_length_m)} 米 · 数量 {fmt(item.quantity)} 米
            </Text>

            {registered ? (
              (item.outbound_batches ?? []).map((batch, index) => (
                <Text
                  className='cut-batch-page__item-meta'
                  key={`${batch.batch_no}-${index}`}
                  data-testid={`full-roll-registered-batch-${item.order_item_id}-${index}`}
                >
                  第 {index + 1} 卷：批次 {batch.batch_no} · {fmt(batch.meters)} 米
                </Text>
              ))
            ) : (
              Array.from({ length: n }, (_, index) => {
                const key = keyOf(item.order_item_id, index)
                const value = values[key] ?? ''
                const query = value.trim().toLowerCase()
                const shown = candidates.filter(
                  (c) => query === '' || c.batch_no.toLowerCase().includes(query),
                )
                return (
                  <View
                    className='cut-batch-page__op'
                    key={key}
                    data-testid={`full-roll-roll-${item.order_item_id}-${index}`}
                  >
                    <Text className='cut-batch-page__op-name'>第 {index + 1} 卷</Text>
                    <View className='cut-batch-page__batch'>
                      <Input
                        className='cut-batch-page__input'
                        data-testid={`full-roll-batch-input-${item.order_item_id}-${index}`}
                        value={value}
                        placeholder='扫/填布料批次号'
                        onFocus={() => setOpen((prev) => ({ ...prev, [key]: true }))}
                        onInput={(event: any) => {
                          const next = String(event?.detail?.value ?? '')
                          setValues((prev) => ({ ...prev, [key]: next }))
                          setOpen((prev) => ({ ...prev, [key]: true }))
                        }}
                      />
                      {open[key] ? (
                        <View
                          className='cut-batch-page__candidates'
                          data-testid={`full-roll-batch-candidates-${item.order_item_id}-${index}`}
                        >
                          {shown.length === 0 ? (
                            <Text className='cut-batch-page__hint'>没有匹配的候选批次，可照卷上批次号填写</Text>
                          ) : (
                            shown.map((candidate) => (
                              <Button
                                key={candidate.batch_no}
                                className='cut-batch-page__candidate'
                                onClick={() => {
                                  setValues((prev) => ({ ...prev, [key]: candidate.batch_no }))
                                  setOpen((prev) => ({ ...prev, [key]: false }))
                                }}
                              >
                                {candidate.batch_no}
                                {candidate.remaining_meters != null ? ` · 余${fmt(candidate.remaining_meters)}m` : ''}
                              </Button>
                            ))
                          )}
                        </View>
                      ) : null}
                    </View>
                  </View>
                )
              })
            )}
          </View>
        )
      })}

      {!registered ? (
        <View className='cut-batch-page__panel'>
          <Text className='cut-batch-page__hint'>
            {missing > 0 ? `还有 ${missing} 卷没有选择批次，全部选完后才能登记出库。` : '登记后只扣批次账并生成原料出库单；订单仍待发货。'}
          </Text>
          <Button
            className='cut-batch-page__primary'
            data-testid='full-roll-submit'
            disabled={submitting || !canSubmit ? true : undefined}
            onClick={() => void submit()}
          >
            {submitting ? '登记中…' : '登记整卷出库'}
          </Button>
        </View>
      ) : null}
    </>
  )
}
