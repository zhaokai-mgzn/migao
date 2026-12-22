'use client'

import { useState } from 'react'
import { Button, Input, Modal } from '@/components/ui'
import type { LogisticsFormData } from '@/types'
import { useEmployeeNameOptions } from '@/lib/use-employee-name-options'

interface LogisticsFormProps {
  open: boolean
  onClose: () => void
  onSubmit: (data: LogisticsFormData) => Promise<void>
  initialData?: Partial<LogisticsFormData>
}

export default function LogisticsForm({ open, onClose, onSubmit, initialData }: LogisticsFormProps) {
  const [company, setCompany] = useState(initialData?.company || '')
  const [trackingNo, setTrackingNo] = useState(initialData?.trackingNo || '')
  // 发货人（发货单「经手人」，issue #3768）：回填已有值供纠正；留空则下发时省略，
  // 后端保留原发货人（不会被本次编辑人顶替）—— 存量订单为空时也可在此手工补齐
  const [shipperName, setShipperName] = useState(initialData?.shipperName || '')
  const [loading, setLoading] = useState(false)
  const { names: shipperNameOptions, failed: shipperOptionsFailed } = useEmployeeNameOptions(open)
  const shipperDatalistId = 'logistics-shipper-options'
  const [errors, setErrors] = useState<{ company?: string; trackingNo?: string }>({})

  const validate = (): boolean => {
    const newErrors: { company?: string; trackingNo?: string } = {}
    if (!company.trim()) newErrors.company = '请输入物流公司'
    if (!trackingNo.trim()) newErrors.trackingNo = '请输入运单号'
    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async () => {
    if (!validate()) return
    setLoading(true)
    try {
      await onSubmit({
        company: company.trim(),
        trackingNo: trackingNo.trim(),
        // 🔴 发货方式**回填什么提交什么**（issue #6254）：这里改前**硬编码** `'logistics'`，
        // `initialData.shippingMethod` 一字不读（死 prop）⇒ ① 记录里存的是 `none`（无需物流，
        // 用户在发货页选的）会被**静默改成** `logistics`；② 记录里是 NULL（未采集：工人/商家发货
        // 写面从不写这一列）会被**凭空写成** `logistics`（造数据）。
        // 未采集（undefined）⇒ 下发时省略该键 ⇒ 后端「不传 = 不改」⇒ 仍是未采集。
        shippingMethod: initialData?.shippingMethod,
        shipperName: shipperName.trim(),
      })
      onClose()
    } catch (e) {
      // error handled by parent
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="物流信息"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            取消
          </Button>
          <Button onClick={handleSubmit} loading={loading}>
            确认保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input
          label="物流公司"
          placeholder="如：顺丰、中通、韵达"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          error={errors.company}
          required
        />
        <Input
          label="运单号"
          placeholder="请输入运单号"
          value={trackingNo}
          onChange={(e) => setTrackingNo(e.target.value)}
          error={errors.trackingNo}
          required
        />
        <div>
          <Input
            label="发货人"
            list={shipperDatalistId}
            placeholder="发货单「经手人」；留空则保留原发货人"
            value={shipperName}
            onChange={(e) => setShipperName(e.target.value)}
          />
          <datalist id={shipperDatalistId}>
            {shipperNameOptions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {shipperOptionsFailed && (
            <p className="mt-1 text-xs text-neutral-500">员工档案读取失败，可直接填写实际经手人</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
