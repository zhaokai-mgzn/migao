// case_ids: CU-002, CU-009, CU-010, CU-013, CU-014, UI-214
// 追加（issue #6669 第 1 条）：客户详情「未完成页签不出入口」。
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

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
    // issue #7007：**先摊开真原语，再覆盖**（`...actual` 在前 ⇒ 显式 mock 仍然赢）。
    // 此前这里是**整模块** mock 且不合并真值，只列被替身的几个原语 ⇒ 页面一旦用上
    // **当时不存在的原语**（本轮加了 PageHeader / PageCard / SearchPanel）就报
    // `No "PageHeader" export is defined on the "@/components/ui" mock` ——
    // 报错离病灶很远（本轮 144 条红的根因，与页面改动对错无关）。
    // 摊开真值后，新增原语不必再逐个补 mock。口径与同目录
    // `production-remnants-paging.test.tsx` 既有写法同源。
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

// Mock lucide-react — icons used by CustomerDetail
vi.mock('lucide-react', async (importOriginal) => {
  // ⚠️ 必须 spread `...actual`：本 mock 是**闭合集合**（只列页面直接用到的那几个图标），
  // 而模块一旦经 `@/components/ui` 桶加载真 `EmptyState`（它自己 import `Package`），
  // 闭集就漏了它 ⇒ 报 `No "Package" export is defined on the "lucide-react" mock`
  // （与「整模块 mock `@/components/ui`」同一种病，见 issue #7007）。
  // `...actual` 在前 ⇒ 显式桩的 testid 仍然赢。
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
      // 默认收货信息与常用物流（issue #4419，V70/V47 列）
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
  const mockAllTags = [
    { id: 't1', name: 'VIP客户', color: '#EF4444' },
    { id: 't2', name: '窗帘定制', color: '#48618f' },
    { id: 't3', name: '需要跟进', color: '#F59E0B' },
  ]
  return {
    // #10465：客户详情「收款偏好」复用历史收款方式候选（hook 读 orderApi）
    orderApi: {
      getPaymentMethodOptions: vi.fn().mockResolvedValue({ data: { data: [] } }),
    },
    customerApi: {
      getCustomer: vi.fn().mockResolvedValue({ data: { data: mockDetail } }),
      getCustomerTags: vi.fn().mockResolvedValue({ data: { data: mockAllTags } }),
      // 授信（issue #7370）：未启用与零额度是两件事，这里给「已启用」形态
      getCredit: vi.fn().mockResolvedValue({
        data: { data: { customerId: 'cus-001', creditLimit: 10000, paymentTermsDays: 30, outstanding: 6000, available: 4000 } },
      }),
      updateCredit: vi.fn().mockResolvedValue({
        data: { data: { customerId: 'cus-001', creditLimit: 20000, paymentTermsDays: 45, outstanding: 6000, available: 14000 } },
      }),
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
    // 硬编码的 mock 客户不应出现
    expect(screen.queryByText('张美丽')).not.toBeInTheDocument()
  })

  it('displays customer phone from API', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('13800138000')).toBeInTheDocument()
    })
  })

  it('displays linked tags from API', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('VIP客户')).toBeInTheDocument()
      expect(screen.getByText('窗帘定制')).toBeInTheDocument()
    })
  })

  it('displays tab bar with Orders and Sessions', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('订单历史')).toBeInTheDocument()
      expect(screen.getByText('会话历史')).toBeInTheDocument()
    })
  })

  /**
   * 🔴 issue #6669 第 1 条（类级固化在 `tests/unit/lib/incomplete-feature-copy-guard.test.ts`）。
   *
   * 修前形态：第三个页签正文逐字「暂无跟进记录，功能开发中...」—— 商家点一次就看到「没做完」。
   * 修后：该页签**不出入口**（功能本期不做 ⇒ 收起，不是把文案改软）。
   *
   * 判别力：把 `{{ key: 'notes', label: '跟进记录' }}` 那一行加回 CustomerDetail.tsx 的 TABS ⇒
   * 本条当场红（`getByText('跟进记录')` 又能取到）。**负控**：另两个真页签必须仍在（防「整块 tab 栏被删」也判绿）。
   */
  it('未完成页签不出入口：「跟进记录」取不到，且它不是被整块 tab 栏带走（负控）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /订单历史/ })).toBeInTheDocument()
    })
    expect(screen.queryByText('跟进记录')).not.toBeInTheDocument()
    expect(screen.queryByText(/功能开发中/)).not.toBeInTheDocument()
    // 负控：真页签仍在 ⇒ 「tab 栏整体消失」这种坏形态不会让本条假绿
    expect(screen.getByRole('button', { name: /会话历史/ })).toBeInTheDocument()
  })

  it('displays order list by default', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('ORD20260415001')).toBeInTheDocument()
    })
  })

  it('displays remark textarea', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      const textarea = screen.getByPlaceholderText('添加客户备注...')
      expect(textarea).toBeInTheDocument()
    })
  })

  it('calls addTagToCustomer API and renders newly added tag', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('张三')).toBeInTheDocument()
    })
    // 打开标签选择器（已关联 t1/t2，availableTags 中只剩 t3「需要跟进」）
    fireEvent.click(screen.getByTestId('icon-plus'))
    await waitFor(() => {
      expect(screen.getByText('需要跟进')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByText('需要跟进'))
    await waitFor(() => {
      expect(customerApi.addTagToCustomer).toHaveBeenCalledWith('cus-001', 't3')
    })
    // 打标成功后新标签出现在已选标签区（picker 已关闭，仅剩一处文本）
    await waitFor(() => {
      expect(screen.getAllByText('需要跟进')).toHaveLength(1)
    })
  })

  it('calls removeTagFromCustomer API and removes tag from display', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByText('VIP客户')).toBeInTheDocument()
    })
    // 第一个已选标签「VIP客户」(t1) 的移除按钮（X 图标）
    const removeButtons = screen.getAllByTestId('icon-x')
    fireEvent.click(removeButtons[0])
    await waitFor(() => {
      expect(customerApi.removeTagFromCustomer).toHaveBeenCalledWith('cus-001', 't1')
    })
    await waitFor(() => {
      expect(screen.queryByText('VIP客户')).not.toBeInTheDocument()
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
    // 宽度按最长选项自适应（不再是 w-full）
    expect(select.className).toContain('w-auto')
    // 选承运商 ⇒ 类型按归属带出（四季安物流 = logistics）
    fireEvent.change(select, { target: { value: '四季安物流' } })
    expect(select).toHaveValue('四季安物流')
  })

  // ── 清空语义的反馈口径（issue #4443）────────────────────────────────────
  // 后端 updateCustomer 是「非空拷贝」：空白一律不覆盖（#4419 有意为之，由
  // CustomerReceiverAddressPersistTest.updateCustomer_BlankReceiverFieldsDoNotWipeExisting 钉住）。
  // 故前端**不得**把「清空」报成成功 —— 下面四条钉住「UI 反馈 == 实际效果」。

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
    // 没有可落库的改动 ⇒ 不得发请求，更不得报成功
    expect(customerApi.updateCustomer).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    // 界面必须回到服务端真值，否则「显示空白」是第二次谎报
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
    // 空白键不下发：下发也无效，只会让人以为已清空
    expect('defaultLogisticsCompany' in payload).toBe(false)
    // 非空未改动字段照旧下发（保住既有「缺一不可」语义）
    expect(payload.defaultReceiverName).toBe('张三')
    expect(toast.success).not.toHaveBeenCalled()
    // ⚠️ 这一条同样是「等 A 断言 B」的 B 侧（同一处竞态在注入延迟下的**确定性**红点：
    // `toast.warning` 也在 `await updateCustomer` 之后才被调用）⇒ 同样等它成立。
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('已保存其余改动；暂不支持清空：常用物流/快递')
    )
    // ⚠️ 回填发生在 `updateCustomer` **兑现之后**（`await` 之后才 commitReceiverState ⇒ setReceiver）：
    // 上面那条 waitFor 只等到「接口**被调用**」，此刻清空后的空串还在 ⇒ 同步断言就是竞态
    // （issue #5300 实测红：`expect(element).toHaveValue(四季安物流)` 收到空串）。
    // 让**被断言的这件事本身**可重试 —— 断言语义一字未改，只是等到它成立。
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

  // ── 授信与往来（issue #7370，P0-2 段 1）─────────────────────────────────────
  // 判据口径：页面必须**如实显示服务端读数**（额度/已欠/可用），保存时把「留空」翻成 null
  // （= 显式停用授信），而不是 0 —— 0 是「启用但零额度」，两者业务语义不同。

  it('显示服务端授信读数：额度 / 账期 / 已欠 / 可用', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('credit-limit')).toHaveValue('10000') // 涉钱面是 text 形态 ⇒ DOM 值是字符串（issue #8004）
    })
    expect(screen.getByTestId('credit-terms')).toHaveValue(30)
    expect(screen.getByTestId('credit-available')).toHaveTextContent('可用 ¥4,000.00')
    expect(screen.getByText('已欠 ¥6,000.00')).toBeInTheDocument()
  })

  it('保存授信：把输入数字发给服务端（不是字符串）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('credit-limit')).toHaveValue('10000') // 涉钱面是 text 形态 ⇒ DOM 值是字符串（issue #8004）
    })
    fireEvent.change(screen.getByTestId('credit-limit'), { target: { value: '20000' } })
    fireEvent.change(screen.getByTestId('credit-terms'), { target: { value: '45' } })
    fireEvent.click(screen.getByText('保存授信'))

    await waitFor(() => {
      expect(customerApi.updateCredit).toHaveBeenCalledWith('cus-001', {
        creditLimit: 20000,
        paymentTermsDays: 45,
      })
    })
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('授信设置已保存')
    })
  })

  it('清空额度 = 停用授信：发 null 而不是 0（0 是「零额度」）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('credit-limit')).toHaveValue('10000') // 涉钱面是 text 形态 ⇒ DOM 值是字符串（issue #8004）
    })
    fireEvent.change(screen.getByTestId('credit-limit'), { target: { value: '' } })
    fireEvent.change(screen.getByTestId('credit-terms'), { target: { value: '' } })
    fireEvent.click(screen.getByText('保存授信'))

    await waitFor(() => {
      expect(customerApi.updateCredit).toHaveBeenCalledWith('cus-001', {
        creditLimit: null,
        paymentTermsDays: null,
      })
    })
  })

  it('负额度在前端就被拦（不发请求、给可行动提示）', async () => {
    render(<CustomerDetailPage />)
    await waitFor(() => {
      expect(screen.getByTestId('credit-limit')).toHaveValue('10000') // 涉钱面是 text 形态 ⇒ DOM 值是字符串（issue #8004）
    })
    fireEvent.change(screen.getByTestId('credit-limit'), { target: { value: '-1' } })

    // issue #8004 起这条缺陷**提前一层**被拦住：涉钱格非法 ⇒ 框下当场出具名话术 + 「保存授信」禁用，
    // 不再等到点下按钮才 toast（旧的 toast 分支仍在 `handleSaveCredit` 里作为第二道闸）。
    expect(screen.getByTestId('credit-limit-error')).toHaveTextContent('授信额度不能小于 0')
    expect(screen.getByText('保存授信')).toBeDisabled()
    fireEvent.click(screen.getByText('保存授信'))
    expect(customerApi.updateCredit).not.toHaveBeenCalled()
  })

  // ── 失败 ≠ 空（issue #8057；`page-state-contract-ledger.json` 最后一条在册缺口）──────
  // 修前形态：读失败只 `toast.error('加载客户信息失败')`（拦截器 toast ≈4s 后消失），而
  // `customer` 留在 null ⇒ 页面印**事实性断言**「客户不存在」；若把三块空态也放出来，
  // 「这个客户没有订单」与「订单没读到」就长得一模一样（`docs/design/design-baseline.md` §5 ③）。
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

  it('读失败：常驻失败锚 + 重试出口，且不印「客户不存在」/「暂无X」（失败 ≠ 空）', async () => {
    vi.mocked(customerApi.getCustomer).mockRejectedValueOnce(new Error('boom'))
    render(<CustomerDetailPage />)

    const anchor = await screen.findByTestId('customer-detail-load-error')
    expect(anchor).toHaveTextContent('加载失败')
    // 失败 ≠ 不存在：这句事实性断言在**没读到**时不得上屏
    expect(screen.queryByText('客户不存在')).toBeNull()
    // 失败 ≠ 空：三处空态一条都不许印
    expect(screen.queryByText('暂无标签')).toBeNull()
    expect(screen.queryByText('暂无订单记录')).toBeNull()
    expect(screen.queryByText('暂无会话记录')).toBeNull()

    // 重试是真出口（不是装饰）：重发读接口 ⇒ 成功后失败面退场、真数据上屏
    fireEvent.click(screen.getByTestId('customer-detail-load-error-retry'))
    await waitFor(() => expect(customerApi.getCustomer).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('customer-detail-load-error')).toBeNull())
    await waitFor(() => expect(screen.getAllByText('张三').length).toBeGreaterThan(0))
  })

  it('空态说清「为什么空 / 去哪建」：订单 / 会话 / 标签三处各自给原因（不是裸「暂无X」）', async () => {
    vi.mocked(customerApi.getCustomer).mockResolvedValueOnce({ data: { data: emptyDetail } } as any)
    render(<CustomerDetailPage />)

    const ordersEmpty = await screen.findByTestId('customer-orders-empty')
    expect(ordersEmpty).toHaveTextContent(/还没有下过单/) // 为什么空
    expect(ordersEmpty).toHaveTextContent(/订单管理/) // 去哪建
    // 标签：为空时说清该做什么（系统无标签 vs 这个客户还没打标）
    expect(screen.getByTestId('customer-tags-empty')).toHaveTextContent(/「\+」|标签管理/)

    fireEvent.click(screen.getByRole('button', { name: /会话历史/ }))
    const sessionsEmpty = await screen.findByTestId('customer-sessions-empty')
    expect(sessionsEmpty).toHaveTextContent(/还没有发起过咨询/) // 为什么空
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

    // 置空 = 清空（显式发空串，后端按空串清空；不是「未传不改」）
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

    // #10801：含空格 / 换行 / 零宽字符 ⇒ 提示错误、不调保存接口（不做静默 trim）
    fireEvent.change(input, { target: { value: '客户 专属布艺' } })
    fireEvent.click(screen.getByTestId('save-wash-label-title'))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('水洗唛抬头不能包含空格或不可见字符，请去掉后再保存')
    })
    expect(customerApi.updateCustomer).toHaveBeenCalledTimes(1)

    // 置空 = 清空（显式发空串，后端按空串清空；不是「未传不改」）
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByTestId('save-wash-label-title'))
    await waitFor(() => {
      expect(customerApi.updateCustomer).toHaveBeenLastCalledWith('cus-001', {
        washLabelTitle: '',
      })
    })
  })
})
