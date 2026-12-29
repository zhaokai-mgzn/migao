// case_ids: CU-002, CU-009, CU-010, CU-013, CU-014, UI-214, UI-219
// 2026-12-29（issue #10837）：详情页去掉授信与往来 / 标签 / 会话历史；客户信息与收货信息合并；
// 收款偏好与付款身份合并为「付款偏好」；重新排版后保留的读写能力判据。
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

// Mock sonner toast
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}))

// Mock useRouteId to return a valid customer ID
vi.mock('@/lib/use-route-id', () => ({
  useRouteId: () => 'cus-001',
}))

// Mock UI components — only the ones used by CustomerDetail
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    Button: ({ children, onClick, loading, ...props }: any) => (
      <button onClick={onClick} disabled={loading} {...props}>{children}</button>
    ),
    StatusBadge: ({ label, color, dot, className, onClick }: any) => React.createElement('span', { onClick, className, title: label }, dot ? React.createElement('span', { className: 'w-1.5 h-1.5 rounded-full' }) : null, label),
    Badge: ({ children, variant }: any) => <span data-variant={variant}>{children}</span>,
  }
})

// Mock dayjs
vi.mock('dayjs', () => ({
  default: (date?: string) => ({
    format: (fmt: string) => {
      if (!date) return ''
      if (fmt === 'YYYY-MM-DD') return '2026-01-15'
      return '2026-04-20 14:30'
    },
  }),
}))

// Mock lucide-react — icons used by CustomerDetail / embedded cards
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const stub = (name: string) => (props: any) => <span data-testid={`icon-${name}`} {...props} />
  return {
    ...actual,
    ArrowLeft: stub('arrow-left'),
    Phone: stub('phone'),
    MapPin: stub('map-pin'),
    Star: stub('star'),
    Plus: stub('plus'),
    X: stub('x'),
    MessageSquare: stub('message-square'),
    ShoppingCart: stub('shopping-cart'),
    StickyNote: stub('sticky-note'),
    Save: stub('save'),
  }
})

// 付款身份（独立模块）—— 详情页合并进「付款偏好」后仍会加载
vi.mock('@/lib/customer-payment-identity-api', () => ({
  customerPaymentIdentityApi: {
    list: vi.fn().mockResolvedValue({ data: { data: [] } }),
    add: vi.fn().mockResolvedValue({ data: { data: { id: 'i1' } } }),
    remove: vi.fn().mockResolvedValue({ data: { data: null } }),
  },
}))

// Mock customerApi — 模拟后端真实响应（{ id, profile, tags, orders, sessions }）
vi.mock('@/lib/api', () => {
  const mockDetail = {
    id: 'cus-001',
    profile: {
      id: 'cus-001',
      wechatNickname: '张三',
      phone: '13800138000',
      sourceChannel: 'wechat_mini',
      vipLevel: 'vip1',
      agentNotes: '老客户，偏好遮光窗帘',
      lastActiveAt: '2026-04-20T14:30:00',
      registeredAt: '2026-01-15T10:00:00',
      defaultReceiverName: '张三',
      defaultReceiverPhone: '13800138000',
      defaultReceiverAddress: '浙江省杭州市西湖区文三路1号1幢101室',
      defaultLogisticsType: 'logistics',
      defaultLogisticsCompany: '四季安物流',
      defaultPaymentMethod: 'bank_transfer',
      defaultPaymentMethodRemark: '郑州银行',
      washLabelTitle: '亿家专属布艺',
    },
    tags: [
      { id: 't1', name: 'VIP客户', color: '#EF4444' },
      { id: 't2', name: '窗帘定制', color: '#48618f' },
    ],
    orders: [
      { id: 'o1', orderNo: 'ORD20260415001', totalAmount: 2680, status: 'completed', createdAt: '2026-04-15T10:00:00' },
    ],
    sessions: [
      { id: 's1', lastMessage: '我想看看新款遮光窗帘', channel: 'wechat_mini', isAI: true, createdAt: '2026-04-20T14:30:00' },
    ],
  }
  return {
    // #10465：客户详情「付款偏好」复用历史收款方式候选（hook 读 orderApi）
    orderApi: {
      getPaymentMethodOptions: vi.fn().mockResolvedValue({ data: { data: [] } }),
    },
    customerApi: {
      getCustomer: vi.fn().mockResolvedValue({ data: { data: mockDetail } }),
      getCustomerTags: vi.fn().mockResolvedValue({ data: { data: [] } }),
      getCredit: vi.fn().mockResolvedValue({ data: { data: null } }),
      updateCredit: vi.fn().mockResolvedValue({ data: { data: null } }),
      addTagToCustomer: vi.fn().mockResolvedValue({ data: { success: true } }),
      removeTagFromCustomer: vi.fn().mockResolvedValue({ data: { success: true } }),
      updateCustomer: vi.fn().mockResolvedValue({ data: { success: true } }),
    },
  }
})

import CustomerDetailPage from '@/app/(dashboard)/customers/[id]/CustomerDetail'
import { customerApi } from '@/lib/api'
import { toast } from 'sonner'

describe('CustomerDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows loading state initially', () => {
    render(<CustomerDetailPage />)
    expect(screen.getByText('加载中…')).toBeInTheDocument()
  })

  it('loads and displays real customer name from API (not hardcoded)', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(customerApi.getCustomer).toHaveBeenCalledWith('cus-001')
    })
    await waitFor(() => {
      expect(screen.getAllByText('张三').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('张美丽')).not.toBeInTheDocument()
  })

  it('displays customer phone from API', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('13800138000')).toBeInTheDocument()
    })
  })

  it('已移除模块不上屏：授信与往来 / 标签 / 会话历史（负控：客户信息与订单历史仍在）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('customer-info-card')).toBeInTheDocument()
    })
    expect(screen.queryByText('授信与往来')).not.toBeInTheDocument()
    expect(screen.queryByTestId('credit-limit')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '添加标签' })).not.toBeInTheDocument()
    expect(screen.queryByText('VIP客户')).not.toBeInTheDocument()
    expect(screen.queryByText('会话历史')).not.toBeInTheDocument()
    expect(screen.queryByText('订单历史')).toBeInTheDocument()
    expect(screen.queryByText('ORD20260415001')).toBeInTheDocument()
  })

  it('客户信息与收货信息合并到同一卡片', async () => {
    render(<CustomerDetailPage />)
    const infoCard = await screen.findByTestId('customer-info-card')
    expect(within(infoCard).getByTestId('receiver-card')).toBeInTheDocument()
    expect(within(infoCard).getByText('客户信息')).toBeInTheDocument()
    expect(within(infoCard).getByText('收货信息')).toBeInTheDocument()
    expect(within(infoCard).getByPlaceholderText('收货人姓名')).toHaveValue('张三')
    expect(within(infoCard).getByPlaceholderText('省市区 + 详细地址')).toHaveValue(
      '浙江省杭州市西湖区文三路1号1幢101室',
    )
  })

  it('收款偏好与付款身份合并为「付款偏好」一个模块', async () => {
    render(<CustomerDetailPage />)
    const card = await screen.findByTestId('customer-payment-card')
    expect(within(card).getByText('付款偏好')).toBeInTheDocument()
    expect(within(card).getByTestId('customer-payment-method')).toBeInTheDocument()
    expect(await within(card).findByText('付款身份')).toBeInTheDocument()
    expect(await within(card).findByText(/还没有付款身份/)).toBeInTheDocument()
    expect(screen.queryByText('收款偏好')).not.toBeInTheDocument()
  })

  it('订单历史不再用页签，始终直接展示', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('订单历史')).toBeInTheDocument()
      expect(screen.getByText('ORD20260415001')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /订单历史/ })).not.toBeInTheDocument()
    expect(screen.queryByText('会话历史')).not.toBeInTheDocument()
  })

  it('未完成/已移除页签不出入口：跟进记录、会话历史都取不到（负控：订单历史仍在）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('订单历史')).toBeInTheDocument()
    })
    expect(screen.queryByText('跟进记录')).not.toBeInTheDocument()
    expect(screen.queryByText(/功能开发中/)).not.toBeInTheDocument()
    expect(screen.queryByText('会话历史')).not.toBeInTheDocument()
  })

  it('displays remark textarea', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      const textarea = screen.getByPlaceholderText('添加客户备注...')
      expect(textarea).toBeInTheDocument()
    })
  })

  it('calls updateCustomer API with remark when saving remark', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('张三')).toBeInTheDocument()
    })
    const textarea = screen.getByPlaceholderText('添加客户备注...')
    fireEvent.change(textarea, { target: { value: '测试备注内容' } })
    fireEvent.click(screen.getByTestId('save-remark'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenCalledWith('cus-001', { remark: '测试备注内容' })
    })
  })

  // ===== 收货信息 + 常用物流档案（issue #4419）=====

  it('显示客户档案里的收货信息与常用物流（不是前端编造的默认值）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    expect(screen.getByPlaceholderText('收货人姓名')).toHaveValue('张三')
    expect(screen.getByPlaceholderText('收货人电话')).toHaveValue('13800138000')
    expect(screen.getByPlaceholderText('省市区 + 详细地址')).toHaveValue('浙江省杭州市西湖区文三路1号1幢101室')
    expect(screen.getByTestId('receiver-logistics')).toHaveValue('四季安物流')
  })

  it('保存收货信息时把默认收货地址与常用物流一并下发（缺一不可）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    fireEvent.change(screen.getByPlaceholderText('省市区 + 详细地址'), {
      target: { value: '江苏省苏州市吴中区越溪街道1号' },
    })
    fireEvent.change(screen.getByTestId('receiver-logistics'), {
      target: { value: '顺丰速运' },
    })
    fireEvent.click(screen.getByTestId('save-receiver'))

    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenCalledWith('cus-001', {
        defaultReceiverName: '张三',
        defaultReceiverPhone: '13800138000',
        defaultReceiverAddress: '江苏省苏州市吴中区越溪街道1号',
        defaultLogisticsType: 'express',
        defaultLogisticsCompany: '顺丰速运',
      })
    })
  })

  it('历史自定义承运商（词表外）仍回显为一项且可保存（#10825）', async () => {
    const base = await (customerApi.getCustomer as unknown as () => Promise<any>)()
    const detail = JSON.parse(JSON.stringify(base.data.data))
    detail.profile.defaultLogisticsType = 'logistics'
    detail.profile.defaultLogisticsCompany = '本地专线·老王'
    vi.mocked(customerApi.getCustomer).mockResolvedValueOnce({ data: { data: detail } } as any)
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    const select = screen.getByTestId('receiver-logistics') as HTMLSelectElement
    expect(select).toHaveValue('本地专线·老王')
    expect(Array.from(select.options).map((o) => o.value)).toContain('本地专线·老王')
  })

  it('常用物流/快递 = 单一承运商下拉：选项 = 未指定 + 词表 7 家；去掉「常用物流公司」输入框（#10825）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    const select = screen.getByTestId('receiver-logistics') as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.value)).toEqual([
      '',
      '德邦快递',
      '顺丰速运',
      '中通快递',
      '圆通速递',
      '韵达快递',
      '申通快递',
      '四季安物流',
    ])
    expect(screen.queryByPlaceholderText('选择或输入承运商')).toBeNull()
    expect(select.className).toContain('w-auto')
    fireEvent.change(select, { target: { value: '四季安物流' } })
    expect(select).toHaveValue('四季安物流')
  })

  // ── 清空语义的反馈口径（issue #4443）────────────────────────────────────

  it('唯一改动是清空时：不下发、不报「已保存」、明确告知不支持，且输入框恢复服务端真值', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    fireEvent.change(screen.getByPlaceholderText('省市区 + 详细地址'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('save-receiver'))

    await waitFor(() => {
      expect(toast.warning).toHaveBeenCalledWith('暂不支持清空：收货地址')
    })
    expect(customerApi.updateCustomer).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('省市区 + 详细地址')).toHaveValue(
      '浙江省杭州市西湖区文三路1号1幢101室',
    )
  })

  it('没有任何改动时保存：不调 API、不报「已保存」，只提示无改动', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('save-receiver'))

    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith('收货信息没有改动')
    })
    expect(customerApi.updateCustomer).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('清空与真实改动并存：空白键不下发、如实告知清空不支持、不报「已保存」', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    fireEvent.change(screen.getByPlaceholderText('省市区 + 详细地址'), {
      target: { value: '江苏省苏州市吴中区越溪街道1号' },
    })
    fireEvent.change(screen.getByTestId('receiver-logistics'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('save-receiver'))

    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenCalled()
    })
    const payload = vi.mocked(customerApi.updateCustomer).mock.calls[0][1] as Record<string, unknown>
    expect(payload.defaultReceiverAddress).toBe('江苏省苏州市吴中区越溪街道1号')
    expect('defaultLogisticsCompany' in payload).toBe(false)
    expect(payload.defaultReceiverName).toBe('张三')
    expect(toast.success).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('已保存其余改动；暂不支持清空：常用物流/快递')
    )
    await waitFor(() => expect(screen.getByTestId('receiver-logistics')).toHaveValue('四季安物流'))
  })

  it('有真实改动且无清空时仍报「已保存」（防误伤）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('receiver-card')).toBeInTheDocument()
    })
    fireEvent.change(screen.getByPlaceholderText('省市区 + 详细地址'), {
      target: { value: '江苏省苏州市吴中区越溪街道1号' },
    })
    fireEvent.click(screen.getByTestId('save-receiver'))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('收货信息已保存')
    })
    expect(toast.warning).not.toHaveBeenCalled()
  })

  // ── 失败 ≠ 空（issue #8057）──────
  const emptyDetail = {
    id: 'cus-001',
    profile: {
      wechatNickname: '空空',
      phone: '13800138000',
      sourceChannel: 'wechat_mini',
      vipLevel: 'normal',
      lastActiveAt: '2026-04-20T14:30:00',
      registeredAt: '2026-01-15T10:00:00',
    },
    tags: [],
    orders: [],
    sessions: [],
  }

  it('读失败：常驻失败锚 + 重试出口，且不印「客户不存在」/「暂无订单」（失败 ≠ 空）', async () => {
    vi.mocked(customerApi.getCustomer).mockRejectedValueOnce(new Error('boom'))
    render(<CustomerDetailPage />)

    const anchor = await screen.findByTestId('customer-detail-load-error')
    expect(anchor).toHaveTextContent('加载失败')
    expect(screen.queryByText('客户不存在')).toBeNull()
    expect(screen.queryByText('暂无订单记录')).toBeNull()

    fireEvent.click(screen.getByTestId('customer-detail-load-error-retry'))
    await waitFor(() => expect(customerApi.getCustomer).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('customer-detail-load-error')).toBeNull())
    await waitFor(() => expect(screen.getAllByText('张三').length).toBeGreaterThan(0))
  })

  it('订单空态说清「为什么空 / 去哪建」（不是裸「暂无X」）', async () => {
    vi.mocked(customerApi.getCustomer).mockResolvedValueOnce({ data: { data: emptyDetail } } as any)
    render(<CustomerDetailPage />)

    const ordersEmpty = await screen.findByTestId('customer-orders-empty')
    expect(ordersEmpty).toHaveTextContent(/还没有下过单/)
    expect(ordersEmpty).toHaveTextContent(/订单管理/)
    expect(screen.queryByText('暂无会话记录')).toBeNull()
  })

  it('#10465 显示并保存客户默认收款方式（空串可清空）', async () => {
    render(<CustomerDetailPage />)
    const method = (await screen.findByTestId('customer-payment-method')) as HTMLSelectElement
    const remark = screen.getByTestId('customer-payment-method-remark') as HTMLInputElement
    await waitFor(() => {
      expect(method.value).toBe('bank_transfer')
      expect(remark.value).toBe('郑州银行')
    })

    fireEvent.change(method, { target: { value: 'wechat' } })
    fireEvent.click(screen.getByTestId('save-payment'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenCalledWith('cus-001', {
        defaultPaymentMethod: 'wechat',
        defaultPaymentMethodRemark: '',
      })
    })

    fireEvent.change(method, { target: { value: '' } })
    fireEvent.click(screen.getByTestId('save-payment'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenLastCalledWith('cus-001', {
        defaultPaymentMethod: '',
        defaultPaymentMethodRemark: '',
      })
    })
  })

  it('#10797/#10801 显示并保存客户水洗唛抬头（空串可清空；空格 / 不可见字符不提交）', async () => {
    render(<CustomerDetailPage />)
    const input = (await screen.findByTestId('customer-wash-label-title')) as HTMLInputElement
    await waitFor(() => {
      expect(input.value).toBe('亿家专属布艺')
    })

    fireEvent.change(input, { target: { value: '客户专属布艺' } })
    fireEvent.click(screen.getByTestId('save-wash-label-title'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenCalledWith('cus-001', {
        washLabelTitle: '客户专属布艺',
      })
    })

    fireEvent.change(input, { target: { value: '客户 专属布艺' } })
    fireEvent.click(screen.getByTestId('save-wash-label-title'))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('水洗唛抬头不能包含空格或不可见字符，请去掉后再保存')
    })
    expect(customerApi.updateCustomer).toHaveBeenCalledTimes(1)

    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByTestId('save-wash-label-title'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenLastCalledWith('cus-001', {
        washLabelTitle: '',
      })
    })
  })
})
