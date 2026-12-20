'use client'

/**
 * 「修改订单」弹窗的**选择客户**子弹层（issue #10283）：
 * 选已有客户 ⇒ 带出收货信息 + 常用物流（仍可手动改；不写 userId —— 与新增订单页同口径）。
 * 从 `EditOrderContentModal` 拆出（单文件行数棘轮），读面复用 `customerApi.getCustomers`。
 */

import { useCallback, useEffect, useState } from 'react'
import { MapPin, Phone, User } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import { customerApi } from '@/lib/api'
import { toastRequestError } from '@/lib/api-error'
import type { Customer } from '@/types'

export interface EditOrderCustomerPickerProps {
  open: boolean
  onClose: () => void
  onPick: (customer: Customer) => void
}

const inputClass =
  'w-full px-3 py-2 text-sm rounded border border-neutral-300 bg-white focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15'

export default function EditOrderCustomerPicker({ open, onClose, onPick }: EditOrderCustomerPickerProps) {
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState<Customer[]>([])
  const [loading, setLoading] = useState(false)

  const searchCustomers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await customerApi.getCustomers({
        keyword: keyword.trim() || undefined,
        page: 1,
        size: 30,
      })
      setResults(res.data?.data?.items || [])
    } catch (e) {
      toastRequestError(e, '搜索客户失败')
    } finally {
      setLoading(false)
    }
  }, [keyword])

  useEffect(() => {
    if (open) {
      searchCustomers()
    } else {
      setKeyword('')
      setResults([])
    }
  }, [open, searchCustomers])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="选择客户"
      width={560}
      footer={
        <Button variant="secondary" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <input
            data-testid="edit-customer-keyword"
            placeholder="搜索客户姓名 / 手机号"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchCustomers()}
            className={inputClass}
          />
          <Button
            data-testid="edit-customer-search"
            onClick={searchCustomers}
            loading={loading}
            className="shrink-0"
          >
            搜索
          </Button>
        </div>
        <div className="max-h-[380px] overflow-y-auto -mx-2 px-2">
          {loading ? (
            <p className="text-center text-neutral-400 py-8 text-sm">加载中…</p>
          ) : results.length === 0 ? (
            <p className="text-center text-neutral-400 py-8 text-sm">
              {keyword ? '未找到相关客户，可关闭后手动填写收货信息' : '暂无可选客户'}
            </p>
          ) : (
            <div className="space-y-2">
              {results.map((c) => {
                const name = c.defaultReceiverName || c.wechatNickname || c.name || c.nickname || '未命名客户'
                const region = [c.regionProvince, c.regionCity, c.regionDistrict].filter(Boolean).join(' ')
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`edit-customer-option-${c.id}`}
                    onClick={() => onPick(c)}
                    className="flex w-full items-center gap-3 p-3 rounded-lg border border-neutral-200 bg-white hover:border-primary-400 hover:bg-primary-50/40 transition-colors text-left"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-600">
                      <User className="h-4 w-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-neutral-900 truncate">{name}</div>
                      <div className="text-xs text-neutral-400 mt-0.5 flex items-center gap-3">
                        {c.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {c.phone}
                          </span>
                        )}
                        {region && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="w-3 h-3 shrink-0" />
                            {region}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
