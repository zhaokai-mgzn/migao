'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button, Select } from '@/components/ui'
import {
  customerPaymentIdentityApi,
  type CustomerPaymentIdentity,
  type CustomerPaymentIdentityChannel,
} from '@/lib/customer-payment-identity-api'

const CHANNELS = [
  { value: 'wechat', label: '微信' },
  { value: 'alipay', label: '支付宝' },
  { value: 'bank', label: '银行' },
  { value: 'all', label: '通用' },
]
const CHANNEL_LABEL: Record<string, string> = { wechat: '微信', alipay: '支付宝', bank: '银行', all: '通用' }
const SOURCE_LABEL: Record<string, string> = { manual: '手工维护', learned: '对账沉淀' }

export default function CustomerPaymentIdentitiesCard({ customerId, embedded = false }: { customerId: string; embedded?: boolean }) {
  const [identities, setIdentities] = useState<CustomerPaymentIdentity[]>([])
  const [channel, setChannel] = useState<CustomerPaymentIdentityChannel>('wechat')
  const [payerName, setPayerName] = useState('')
  const [payerAccount, setPayerAccount] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setIdentities((await customerPaymentIdentityApi.list(customerId)).data.data ?? [])
    } catch {
      toast.error('加载付款身份失败')
    }
  }, [customerId])

  useEffect(() => { void load() }, [load])

  const handleAdd = async () => {
    if (!payerName.trim()) return toast.error('请填写付款名称')
    setSaving(true)
    try {
      await customerPaymentIdentityApi.add(customerId, {
        channel,
        payerName: payerName.trim(),
        payerAccount: payerAccount.trim() || undefined,
        note: note.trim() || undefined,
      })
      toast.success('已添加付款身份，下次账单对账会自动匹配')
      setPayerName(''); setPayerAccount(''); setNote('')
      await load()
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message
      toast.error(msg || '添加付款身份失败')
    } finally { setSaving(false) }
  }

  const handleDelete = async (id: string) => {
    setDeletingId(id)
    try {
      await customerPaymentIdentityApi.remove(customerId, id)
      toast.success('已删除付款身份')
      await load()
    } catch { toast.error('删除付款身份失败') }
    finally { setDeletingId(null) }
  }

  return (
    <div className={embedded ? '' : 'bg-white border border-neutral-200 rounded-lg p-6'} data-testid="customer-payment-identities-card">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-neutral-900">付款身份</h3>
        <p className="mt-0.5 text-xs text-neutral-500">
          微信/支付宝/银行账单里的付款名或账号可能与客户姓名不一致；在这里维护一次，后续账单对账自动匹配。账号只展示尾号。
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Select label="渠道" value={channel} onChange={(e) => setChannel(e.target.value as CustomerPaymentIdentityChannel)} options={CHANNELS} />
        <label className="text-sm">
          <span className="mb-1 block text-xs text-neutral-500">付款名称</span>
          <input className="w-full rounded border border-neutral-300 px-3 py-2 text-sm" value={payerName}
            onChange={(e) => setPayerName(e.target.value)} placeholder="如 王老板 / 某某商贸" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-neutral-500">付款账号（可选）</span>
          <input className="w-full rounded border border-neutral-300 px-3 py-2 text-sm" value={payerAccount}
            onChange={(e) => setPayerAccount(e.target.value)} placeholder="银行卡号/支付宝账号" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-neutral-500">备注（可选）</span>
          <input className="w-full rounded border border-neutral-300 px-3 py-2 text-sm" value={note}
            onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <Button onClick={() => void handleAdd()} loading={saving} data-testid="add-payment-identity">添加</Button>
        </div>
      </div>
      {identities.length === 0 ? (
        <p className="mt-4 text-xs text-neutral-400">还没有付款身份；添加后对账会自动用到。</p>
      ) : (
        <ul className="mt-4 divide-y divide-neutral-100">
          {identities.map((it) => (
            <li key={it.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div>
                <span className="font-medium">{it.payerName}</span>
                <span className="ml-2 text-xs text-neutral-500">{CHANNEL_LABEL[it.channel] ?? '未知渠道'}</span>
                {it.accountTail && <span className="ml-2 text-xs text-neutral-500">尾号 {it.accountTail}</span>}
                <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-500">{SOURCE_LABEL[it.source] ?? '未知来源'}</span>
                {it.note && <div className="text-xs text-neutral-400">{it.note}</div>}
              </div>
              <button type="button" disabled={deletingId === it.id} onClick={() => void handleDelete(it.id)}
                className="text-xs text-neutral-400 hover:text-red-600">删除</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
