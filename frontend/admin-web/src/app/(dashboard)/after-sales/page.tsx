'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus, Search, FileText, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { afterSalesApi, orderApi } from '@/lib/api'
import { Pagination, Modal, Button, Badge, StatusBadge, PageHeader, PageCard, SearchPanel, SELECT_CONTROL, RowActionLink, TableSkeleton } from '@/components/ui'
import type { SearchFieldSpec } from '@/components/ui'
import type {
  AfterSalesTicket,
  AfterSalesStatus,
  AfterSalesType,
  AfterSalesFormData,
  AfterSalesPriority,
  Order,
  OrderBrief,
} from '@/types'
import {
  AfterSalesTypeLabels,
  AfterSalesPriorityLabels,
} from '@/types'
import { cn } from '@/lib/utils'
import DateTimeCell from '@/components/common/DateTimeCell'
import ListLoadError from '@/components/common/ListLoadError'
import { afterSalesStatusChipFor, chipToneClasses } from '@/lib/status-chip'

// 状态 Tab 配置
const statusTabs: { key: AfterSalesStatus | ''; label: string }[] = [
  { key: '', label: '全部' },
  { key: 'pending', label: '待处理' },
  { key: 'processing', label: '处理中' },
  { key: 'resolved', label: '已完成' },
  { key: 'rejected', label: '已拒绝' },
  { key: 'closed', label: '已关闭' },
]

// 售后类型选项
const ticketTypeOptions: { value: AfterSalesType; label: string }[] = [
  { value: 'return', label: '退货' },
  { value: 'exchange', label: '换货' },
  { value: 'repair', label: '维修' },
  { value: 'refund', label: '退款' },
  { value: 'complaint', label: '投诉' },
  { value: 'other', label: '其他' },
]

/** 筛选控件统一形态：与 `SearchPanel` 的 `CONTROL_CLASS` 同口径（h-9 / 暖色描边 / 聚焦环） */
const SEARCH_CONTROL =
  'w-full h-9 px-3 rounded border border-neutral-300 bg-white text-sm text-neutral-900 ' +
  'focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 ' +
  'placeholder:text-neutral-400'

/**
 * 筛选区收起时的一行摘要（issue #10218）：只读**已提交**的搜索条件，不读输入草稿
 * （还没点「查询」的草稿写进摘要会骗人，与订单页 `summarizeSearch` 同口径）。
 */
function summarizeSearch(search: { keyword: string; status: AfterSalesStatus | '' }): string {
  const parts: string[] = []
  if (search.keyword) parts.push(`关键词：${search.keyword}`)
  if (search.status) {
    const label = statusTabs.find((tab) => tab.key === search.status)?.label
    parts.push(`状态：${label || search.status}`)
  }
  return parts.join(' · ')
}

export default function AfterSalesPage() {
  const router = useRouter()
  const [tickets, setTickets] = useState<AfterSalesTicket[]>([])
  const [loading, setLoading] = useState(false)
  const [total, setTotal] = useState(0)
  /** 读面失败标记（issue #6703）：读失败时计数行不得照旧印 0（会被读成「没有工单」） */
  const [loadError, setLoadError] = useState(false)
  const [current, setCurrent] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // 筛选
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<AfterSalesStatus | ''>('')
  // 🔴 issue #5792：看板「超时工单」卡跳 `?overdue=1` ⇒ 这里必须**真的筛**，
  // 否则会出现「卡片说 3 条、点进去一屏工单」= 计数与下钻不一致（本单在治的那类缺陷）。
  // 口径与服务端同源（`AfterSalesTicketMapper.applyOverdue`）：pending/processing 且 deadline 已过。
  const urlParams = useSearchParams()
  const [overdueOnly, setOverdueOnly] = useState(urlParams.get('overdue') === '1' || urlParams.get('overdue') === 'true')

  // 实际搜索参数
  const [searchParams, setSearchParams] = useState<{
    keyword: string
    status: AfterSalesStatus | ''
  }>({ keyword: '', status: '' })

  // 新建工单弹窗
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [orderSearchKeyword, setOrderSearchKeyword] = useState('')
  // 🔴 issue #6882：`orderApi.getOrders` 回的是**列表形态**（brief），不是详情形态 `Order`
  const [orderSearchResults, setOrderSearchResults] = useState<OrderBrief[]>([])
  const [orderSearching, setOrderSearching] = useState(false)
  /** 已经搜过一次（issue #6664 第 9 条）：空态只在「搜过且没结果」时出现，不是一开弹窗就说没有 */
  const [orderSearched, setOrderSearched] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<OrderBrief | null>(null)
  const [newTicketType, setNewTicketType] = useState<AfterSalesType>('return')
  const [newDescription, setNewDescription] = useState('')
  const [newPriority, setNewPriority] = useState<AfterSalesPriority>('normal')

  // 加载工单列表
  const loadTickets = useCallback(async () => {
    setLoading(true)
    try {
      const params: Record<string, unknown> = {
        page: current,
        size: pageSize,
      }
      if (searchParams.keyword) params.keyword = searchParams.keyword
      if (searchParams.status) params.status = searchParams.status
      if (overdueOnly) params.overdue = true

      const res = await afterSalesApi.getTickets(params as any)
      const pageData = res.data?.data
      setTickets(pageData?.items || [])
      setTotal(pageData?.total || 0)
      setLoadError(false)
    } catch (error) {
      setLoadError(true)
      console.error('加载售后工单失败:', error)
      toast.error('加载售后工单失败')
    } finally {
      setLoading(false)
    }
  }, [current, pageSize, searchParams, overdueOnly])

  useEffect(() => {
    loadTickets()
  }, [loadTickets])

  // 搜索
  const handleSearch = () => {
    setCurrent(1)
    setSearchParams({ keyword, status: statusFilter })
  }

  // 重置
  const handleReset = () => {
    setKeyword('')
    setStatusFilter('')
    setOverdueOnly(false)
    setCurrent(1)
    setSearchParams({ keyword: '', status: '' })
  }

  // Tab 切换
  const handleTabChange = (status: AfterSalesStatus | '') => {
    setStatusFilter(status)
    setCurrent(1)
    setSearchParams((prev) => ({ ...prev, status }))
  }

  // 搜索订单
  const handleOrderSearch = async () => {
    if (!orderSearchKeyword.trim()) return
    setOrderSearching(true)
    setOrderSearched(true)
    try {
      const res = await orderApi.getOrders({ keyword: orderSearchKeyword, page: 1, size: 10 })
      setOrderSearchResults(res.data?.data?.items || [])
    } catch (e) {
      // 失败不当成「没有匹配订单」（那是把故障画成业务事实）—— 结果清空但空态交给下面的
      // `orderSearched` 分支会误报「没有找到」⇒ 失败时把标记撤回，只留拦截器 toast
      setOrderSearched(false)
      setOrderSearchResults([])
      toast.error('搜索订单失败')
    } finally {
      setOrderSearching(false)
    }
  }

  // 创建工单
  const handleCreateTicket = async () => {
    if (!selectedOrder) {
      toast.error('请选择关联订单')
      return
    }
    if (!newDescription.trim()) {
      toast.error('请输入售后原因描述')
      return
    }
    setCreating(true)
    try {
      const data: AfterSalesFormData = {
        orderId: selectedOrder.id,
        ticketType: newTicketType,
        description: newDescription,
        priority: newPriority,
      }
      const res = await afterSalesApi.createTicket(data)
      toast.success('工单创建成功')
      setCreateModalOpen(false)
      resetCreateForm()
      // 跳转到工单详情
      const ticketId = res.data?.data?.id
      if (ticketId) {
        router.push(`/after-sales/${ticketId}`)
      } else {
        loadTickets()
      }
    } catch (e) {
      toast.error('创建工单失败')
    } finally {
      setCreating(false)
    }
  }

  const resetCreateForm = () => {
    setOrderSearchKeyword('')
    setOrderSearchResults([])
    setSelectedOrder(null)
    setNewTicketType('return')
    setNewDescription('')
    setNewPriority('normal')
  }

  // 售后类型 Badge
  const getTypeVariant = (type: AfterSalesType) => {
    const map: Record<string, 'success' | 'warning' | 'error' | 'default' | 'info'> = {
      return: 'warning',
      exchange: 'info',
      repair: 'default',
      refund: 'error',
      complaint: 'error',
      other: 'default',
    }
    return map[type] || 'default'
  }

  const searchPanelFields: SearchFieldSpec[] = [
    {
      key: 'keyword',
      label: '关键词搜索',
      control: (
        <input
          type="text"
          placeholder="工单号、订单号、客户名"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          className={SEARCH_CONTROL}
        />
      ),
    },
    {
      key: 'status',
      label: '状态筛选',
      control: (
        <div className="min-w-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as AfterSalesStatus | '')}
            className={cn(SELECT_CONTROL, 'w-full')}
          >
            <option value="">全部状态</option>
            <option value="pending">待处理</option>
            <option value="processing">处理中</option>
            <option value="resolved">已完成</option>
            <option value="rejected">已拒绝</option>
            <option value="closed">已关闭</option>
          </select>
          {/* 🔴 issue #5792：「只看超时」的**可见指示 + 一键清除** ——
              没有它用户会以为「工单怎么变少了」（看板卡跳进来的筛选必须可解释、可撤销）。 */}
          {overdueOnly && (
            <div className="mt-1.5">
              <button
                type="button"
                data-testid="after-sales-overdue-chip"
                onClick={() => setOverdueOnly(false)}
                title="点击清除筛选（口径 = 待处理/处理中且已过截止时间）"
                className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
              >
                只看超时工单
                <span aria-hidden className="text-amber-600">×</span>
              </button>
            </div>
          )}
        </div>
      ),
    },
  ]


  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-6 py-4">
      {/* 页面标题 */}
      <PageHeader
        title="售后管理"
        subtitle="管理客户售后工单：退货、换货、维修等"
        className="shrink-0"
        actions={
          <Button onClick={() => setCreateModalOpen(true)}>
            <Plus className="w-4 h-4 mr-1.5" />
            新建工单
          </Button>
        }
      />

      {/* 工单列表：Tab 栏 / 筛选栏 / 表格 / 分页脚原为**连成一体的整宽卡片**（Tab 圆上角、
          表格圆下角）⇒ 用 `padded={false}` 保持内部版式与边到边结构不变（issue #7007）。 */}
      <PageCard padded={false} className="flex min-h-0 flex-1 flex-col">
      {/* 状态 Tab 栏 */}
      <div className="flex shrink-0 items-center gap-0 overflow-x-auto rounded-t-lg border border-neutral-200 bg-white">
        {statusTabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => handleTabChange(tab.key as AfterSalesStatus | '')}
            className={cn(
              'relative px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors border-b-2',
              searchParams.status === tab.key
                ? 'text-primary-600 border-primary-600 bg-primary-50/50'
                : 'text-neutral-500 border-transparent hover:text-neutral-700 hover:bg-neutral-50'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 搜索筛选栏（issue #10218）：默认收起，把 1440×700 首屏的高度留给数据区；
          收起态只读已提交筛选。`?overdue=1` 下钻时保持常开，保住 #5792 的「可见指示 + 一键清除」。 */}
      <SearchPanel
        fields={searchPanelFields}
        onSearch={handleSearch}
        onReset={handleReset}
        loading={loading}
        collapsible={!overdueOnly}
        summary={summarizeSearch(searchParams)}
        className="shrink-0"
      />
      {/* 数据表格 */}
      <div className="flex min-h-0 flex-1 flex-col rounded-b-lg border border-t-0 border-neutral-200 bg-white">
        {/* 失败态 ≠ 空态（issue #6703）：说清「不是没有工单，是没读到」+ 真重发出口 */}
        {loadError && (
          <div className="p-4 pb-0">
            <ListLoadError
              testId="after-sales-load-error"
              message="售后工单加载失败 —— 没读到数据，下面的条数不可信。请检查网络后重试。"
              onRetry={() => void loadTickets()}
              retrying={loading}
            />
          </div>
        )}
        {/* issue #8048：加载态 = 通用表格骨架（#8036 口径：页面级三元），与 9 列对齐；
            不再在 tbody 里印裸「加载中…」+ 空白表体。
            🔴 只在**首次加载**（列表为空）出骨架：建单 / 查询会触发刷新，刷新时已有读数 ⇒
            表格照旧在场（同 `quality-inspections` 的 `recordsLoading && pagedRecords.length === 0` 口径）。 */}
        {loading && tickets.length === 0 ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <TableSkeleton rows={pageSize} columns={9} />
          </div>
        ) : (
        <div
          data-testid="after-sales-table-scroll"
          className="min-h-0 flex-1 overflow-auto"
        >
          <table className="w-full">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50/50">
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">工单号</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">关联订单</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">客户</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">售后类型</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">状态</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">优先级</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">创建时间</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">更新时间</th>
                <th className="sticky top-0 z-10 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {tickets.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-neutral-400">
                    {loadError ? (
                      // 失败态**不冒充**空态（issue #6703）：读不到时不说「没有工单」
                      <span className="text-neutral-500">工单没读到 —— 见上方失败提示</span>
                    ) : (
                      <>
                        <FileText className="w-8 h-8 mx-auto mb-2 text-neutral-300" />
                        {/* issue #8040：筛选下为空 / 真还没有工单，两句话分开说；后者说清去哪建 */}
                        {searchParams.keyword || searchParams.status
                          ? '没有符合筛选条件的工单 —— 换个关键词或状态再查一次'
                          : '还没有售后工单 —— 点右上角「新建工单」登记退货、换货或维修'}
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                tickets.map((ticket) => (
                  <tr
                    key={ticket.id}
                    className="hover:bg-neutral-50/50 cursor-pointer transition-colors"
                    onClick={() => router.push(`/after-sales/${ticket.id}`)}
                  >
                    <td className="px-3 py-2">
                      <span className="whitespace-nowrap font-mono text-sm text-neutral-900">{ticket.ticketNo}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="whitespace-nowrap font-mono text-sm text-neutral-600">{ticket.orderNo || '-'}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="text-sm text-neutral-900">{ticket.customerName || '-'}</span>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={getTypeVariant(ticket.ticketType)}>
                        {AfterSalesTypeLabels[ticket.ticketType] || ticket.ticketType}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">
                      {(() => {
                        const chip = afterSalesStatusChipFor(ticket.status)
                        return <StatusBadge label={chip.label} color={chipToneClasses[chip.tone]} />
                      })()}
                    </td>
                    <td className="px-3 py-2">
                      {ticket.priority ? (
                        <Badge variant={ticket.priority === 'critical' ? 'error' : ticket.priority === 'urgent' ? 'warning' : 'default'}>
                          {AfterSalesPriorityLabels[ticket.priority]}
                        </Badge>
                      ) : (
                        <span className="text-sm text-neutral-400">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-neutral-500">
                      <DateTimeCell value={ticket.createdAt} />
                    </td>
                    <td className="px-3 py-2 text-sm text-neutral-500">
                      <DateTimeCell value={ticket.updatedAt} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-left">
                      {/* 行内动作 = 共享原语（issue #7082）：本处改前是**手抄的一份 class 串**
                          （`text-primary-600 … transition-colors text-sm`）⇒ 第二份会漂的口径。
                          外观逐字不变：原语的 token 串 + `size="sm"`（= 原 `text-sm`）；
                          `stopPropagation` 也由原语负责（行点击不误触）。 */}
                      <RowActionLink
                        size="sm"
                        onClick={() => router.push(`/after-sales/${ticket.id}`)}
                      >
                        查看
                      </RowActionLink>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* 分页 */}
        <Pagination
          current={current}
          pageSize={pageSize}
          total={total}
          totalReliable={!loadError}
          onChange={setCurrent}
          onPageSizeChange={(size) => { setPageSize(size); setCurrent(1) }}
        />
      </div>
      </PageCard>

      {/* 新建工单弹窗 */}
      <Modal
        open={createModalOpen}
        onClose={() => { setCreateModalOpen(false); resetCreateForm() }}
        title="新建售后工单"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setCreateModalOpen(false); resetCreateForm() }}>
              取消
            </Button>
            <Button onClick={handleCreateTicket} loading={creating}>
              提交工单
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {/* 关联订单搜索 */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">关联订单 *</label>
            {selectedOrder ? (
              <div className="flex items-center justify-between p-3 bg-primary-50 border border-primary-200 rounded-lg">
                <div>
                  <p className="text-sm font-medium text-neutral-900">订单号: {selectedOrder.orderNo}</p>
                  <p className="text-xs text-neutral-500">客户: {selectedOrder.customerName} | 金额: ¥{selectedOrder.totalAmount?.toLocaleString()}</p>
                </div>
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="text-xs text-neutral-500 hover:text-neutral-700"
                >
                  更换
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="请输入订单号/客户姓名/手机号"
                    value={orderSearchKeyword}
                    onChange={(e) => setOrderSearchKeyword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleOrderSearch()}
                    className="flex-1 h-9 px-3 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15"
                  />
                  <Button onClick={handleOrderSearch} loading={orderSearching} className="h-9">
                    <Search className="w-4 h-4" />
                  </Button>
                </div>
                {orderSearchResults.length > 0 && (
                  <div className="border border-neutral-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-neutral-100">
                    {orderSearchResults.map((order) => (
                      <button
                        key={order.id}
                        onClick={() => {
                          setSelectedOrder(order)
                          setOrderSearchResults([])
                          setOrderSearched(false)
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-neutral-50 transition-colors"
                      >
                        <p className="text-sm font-mono text-neutral-900">{order.orderNo}</p>
                        <p className="text-xs text-neutral-500">{order.customerName} | ¥{order.totalAmount?.toLocaleString()}</p>
                      </button>
                    ))}
                  </div>
                )}
                {/* 搜过且没结果 ⇒ 说清「没有找到匹配订单」（issue #6664 第 9 条）；
                    改前这里什么都不显示，用户分不清「没搜」和「没这条单」 */}
                {orderSearched && !orderSearching && orderSearchResults.length === 0 && (
                  <p role="status" className="px-3 py-2 text-xs text-neutral-500">
                    没有找到匹配订单，请确认订单号 / 客户姓名 / 手机号
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 售后类型 */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">售后类型 *</label>
            <div className="flex flex-wrap gap-2">
              {ticketTypeOptions.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setNewTicketType(opt.value)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg border text-sm font-medium transition-all',
                    newTicketType === opt.value
                      ? 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-neutral-200 hover:border-neutral-300 text-neutral-700'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 优先级 */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">优先级</label>
            <div className="flex gap-2">
              {(['normal', 'urgent', 'critical'] as AfterSalesPriority[]).map((p) => (
                <button
                  key={p}
                  onClick={() => setNewPriority(p)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg border text-sm font-medium transition-all',
                    newPriority === p
                      ? p === 'critical' ? 'border-red-500 bg-red-50 text-red-700'
                        : p === 'urgent' ? 'border-amber-500 bg-amber-50 text-amber-700'
                        : 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-neutral-200 hover:border-neutral-300 text-neutral-700'
                  )}
                >
                  {AfterSalesPriorityLabels[p]}
                </button>
              ))}
            </div>
          </div>

          {/* 售后原因描述 */}
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5">售后原因描述 *</label>
            <textarea
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="请详细描述售后原因..."
              rows={4}
              className="w-full px-3 py-2 rounded border border-neutral-300 bg-white text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 resize-none"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
