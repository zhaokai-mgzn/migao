// case_ids: OR-001, CH-001, UI-013, UI-017, CH-032
/**
 * 消息气泡组件测试
 *
 * 覆盖: 用户/AI消息渲染、流式光标、时间戳、卡片、工具调用指示器
 */
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import MessageBubble from '../src/components/chat/MessageBubble'
import type { Message } from '../src/types'

// Mock 子组件
jest.mock('../src/components/cards/ProductCard', () => {
  return function MockProductCard({ data }: any) {
    return <div data-testid="product-card">{data?.name || 'product'}</div>
  }
})
jest.mock('../src/components/cards/ProductionProgressCard', () => {
  return function MockProductionProgressCard() {
    return <div data-testid="production-progress-card">progress</div>
  }
})
jest.mock('../src/components/cards/OrderCard', () => {
  return function MockOrderCard() {
    return <div data-testid="order-card">order</div>
  }
})

describe('MessageBubble', () => {
  // 冻结时钟：夹具 created_at 与断言都取自同一固定时刻，与真实时钟完全解耦（#4713）。
  // 否则「模块加载时建夹具 + 若干秒后断言」会随机跨分钟边界 ⇒ 该用例约 10~15% 随机红。
  const FROZEN_NOW = new Date('2026-09-20T10:00:00')

  const baseMsg: Message = {
    id: 'm1',
    role: 'user',
    content: '你好',
    created_at: FROZEN_NOW.toISOString(),
  }

  it('应渲染用户消息内容', () => {
    render(<MessageBubble message={baseMsg} />)
    expect(screen.getByText('你好')).toBeTruthy()
  })

  it('应渲染 AI 消息内容', () => {
    const aiMsg: Message = { ...baseMsg, id: 'm2', role: 'assistant', content: '你好！有什么可以帮助您？' }
    render(<MessageBubble message={aiMsg} />)
    expect(screen.getByText('你好！有什么可以帮助您？')).toBeTruthy()
  })

  it('流式消息应显示光标', () => {
    const streamingMsg: Message = {
      ...baseMsg,
      id: 'm3',
      role: 'assistant',
      content: '正在回复',
      isStreaming: true,
    }
    render(<MessageBubble message={streamingMsg} />)
    expect(screen.getByText('|')).toBeTruthy()
  })

  it('非流式消息不显示光标', () => {
    render(<MessageBubble message={baseMsg} />)
    expect(screen.queryByText('|')).toBeNull()
  })

  // UI-013 / CH-032: 渲染的是**消息自己的时间戳**（不是"现在"）—— 期望值从 created_at 派生
  it('应渲染时间戳（渲染的是消息自己的 created_at，不是当前时间）', () => {
    jest.useFakeTimers()
    jest.setSystemTime(FROZEN_NOW)
    try {
      const created = new Date(baseMsg.created_at)
      const expectedTime =
        `${String(created.getHours()).padStart(2, '0')}:` +
        `${String(created.getMinutes()).padStart(2, '0')}`

      render(<MessageBubble message={baseMsg} />)
      expect(screen.getByText(expectedTime)).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  // 反恒真护栏：断言锚在「消息时间戳」上时，消息时间戳本身若被换成别的时刻，渲染必须跟着变。
  // 没有这条，「从 created_at 派生」的期望值会与渲染同源 ⇒ 判据可能退化成恒真（#4713）。
  it('时间戳取自消息而非当前时间（消息时刻 ≠ 冻结的"现在"）', () => {
    jest.useFakeTimers()
    jest.setSystemTime(FROZEN_NOW)
    try {
      const msg: Message = { ...baseMsg, id: 'm-ts', created_at: '2026-09-20T08:07:00' }
      render(<MessageBubble message={msg} />)

      expect(screen.getByText('08:07')).toBeTruthy()
      expect(screen.queryByText('10:00')).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  // UI-017: 工具执行过程对客户隐藏（不渲染 tool_calls 指示器）
  it('不渲染工具执行指示器（工具调用过程对客户隐藏）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      tool_calls: [
        { tool: 'search_product', status: 'running' },
        { tool: 'get_order', status: 'completed' },
      ],
    }
    render(<MessageBubble message={msg} />)

    const indicators = screen.queryAllByTestId('tool-indicator')
    expect(indicators).toHaveLength(0)
  })

  it('应渲染商品卡片', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '为您找到以下商品：',
      cards: [
        { type: 'product_list', data: { products: [{ name: '窗帘A' }] } },
      ],
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByTestId('product-card')).toBeTruthy()
  })

  it('后端永不产出的卡型落可理解占位（#4016 P14 裁掉 knowledge 死分支）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '参考资料：',
      cards: [
        { type: 'knowledge', data: [{ title: '安装指南' }] },
      ],
    }
    render(<MessageBubble message={msg} />)

    // 裁剪前这里断言 knowledge-card 渲染成功 —— 但后端 `_detect_card_type`
    // **从不**下发 knowledge/knowledge_result 卡型 ⇒ 那是「代码里有能力、路径不存在」
    // 的死 UI（#4016 反向契约实测）。现锁新真值：未知卡型走可理解占位，不再声称有知识卡。
    expect(screen.queryByTestId('knowledge-card')).toBeNull()
    expect(screen.getByText('📎 消息内容暂不支持预览')).toBeTruthy()
  })

  it('应渲染生产进度卡（#4016 P14「补发射点」：后端已补 production_progress 映射）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '生产进度：',
      cards: [
        { type: 'production_progress', data: { progress_percent: 40, current_operation: '韩褶' } },
      ],
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByTestId('production-progress-card')).toBeTruthy()
    expect(screen.queryByText('📎 消息内容暂不支持预览')).toBeNull()
  })

  it('应渲染订单卡片（不再落入 📎 order 占位符）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '为您查询到以下订单：',
      cards: [
        { type: 'order', data: { orders: [{ order_no: 'ORD-1001', status: 'shipped', status_text: '已发货' }] } },
      ],
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByTestId('order-card')).toBeTruthy()
    // 占位符不应出现：order 卡片类型必须有专门渲染分支
    expect(screen.queryByText(/📎 order/)).toBeNull()
  })

  it('应渲染单订单 cardData（{"order": ...} 兼容模式）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '您的订单：',
      cardData: { type: 'order', data: { order: { order_no: 'ORD-2002', status: 'completed' } } },
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByTestId('order-card')).toBeTruthy()
    expect(screen.queryByText(/📎 order/)).toBeNull()
  })

  // UI-017: 未知卡片类型不暴露内部 type（显示通用占位「消息内容暂不支持预览」）
  it('未知卡片类型显示通用占位（不暴露内部 type）', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      cards: [{ type: 'unknown_type', data: {} }],
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByText(/消息内容暂不支持预览/)).toBeTruthy()
    expect(screen.queryByText(/unknown_type/)).toBeNull()
  })

  it('应处理单个 cardData (兼容模式)', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '详情',
      cardData: { type: 'product_detail', data: { product: { name: '窗帘B' } } },
    }
    render(<MessageBubble message={msg} />)

    expect(screen.getByTestId('product-card')).toBeTruthy()
  })

  it('tool_call 类型无 content 时不渲染文本', () => {
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '',
      type: 'tool_call',
      toolCall: { tool: 'test_tool', status: 'running' },
    }
    render(<MessageBubble message={msg} />)

    expect(screen.queryByTestId('tool-indicator')).toBeNull()
  })

  // UI-013: 纯图消息（content 空 + images 有）不渲染空文本区，仅渲染图片
  it('纯图消息（无文本）渲染图片缩略图且不渲染空文本区', () => {
    const imgMsg: Message = {
      ...baseMsg,
      id: 'm-img',
      content: '',
      images: ['https://img.example.com/curtain.jpg'],
    }
    const { container } = render(<MessageBubble message={imgMsg} />)

    // 图片渲染（Taro Image mock 为 <img>）
    const img = container.querySelector('img')
    expect(img).toBeTruthy()
    expect(img?.getAttribute('src')).toBe('https://img.example.com/curtain.jpg')
    // 无空文本区（.message-bubble__content 不应存在）
    expect(container.querySelector('.message-bubble__content')).toBeNull()
  })

  // GB-02（GB/T 47746-2026, issue #2780）：AI 助手 / 人工客服来源标识
  it('assistant 文本消息应显示「AI 助手」来源标识', () => {
    const aiMsg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '这是 AI 回复',
    }
    render(<MessageBubble message={aiMsg} />)
    expect(screen.getByText(/AI 助手/)).toBeTruthy()
  })

  it('assistant 无文本（纯工具/卡片消息）不显示来源标识（不影响卡片语义与截图基线）', () => {
    const toolMsg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '',
      type: 'tool_call',
      toolCall: { tool: 'curtain_calc', status: 'completed' },
    }
    render(<MessageBubble message={toolMsg} />)
    expect(screen.queryByText(/AI 助手/)).toBeNull()
  })

  it('source=human 的消息显示「人工客服」标识且不显示「AI 助手」（转人工后人机可区分）', () => {
    const humanMsg: Message = {
      ...baseMsg,
      role: 'assistant',
      source: 'human',
      content: '您好，我是人工客服',
    }
    render(<MessageBubble message={humanMsg} />)
    // 标签（锚定首尾，避免与正文「我是人工客服」误匹配）
    expect(screen.getByText(/^👩‍💼 人工客服$/)).toBeTruthy()
    expect(screen.queryByText(/^🤖 AI 助手$/)).toBeNull()
  })

  it('user 消息不显示来源标识', () => {
    render(<MessageBubble message={baseMsg} />)
    expect(screen.queryByText(/AI 助手/)).toBeNull()
    expect(screen.queryByText(/人工客服/)).toBeNull()
  })

  it('issue #10605 M27：报价卡点击「整理报价」⇒ 回传商家视角的一句话（不是「我要下单」）', () => {
    const onInteract = jest.fn()
    const msg: Message = {
      ...baseMsg,
      role: 'assistant',
      content: '报价单',
      cardData: {
        type: 'quotation',
        data: {
          fullness: 2,
          fabric_meters: 6.5,
          fabric_cost: 780,
          processing_cost: 193.6,
          accessory_cost: 0,
          install_cost: 0,
          total: 973.6,
          breakdown: [{ name: '主帘面料', detail: '雪尼尔', cost: 780 }],
        },
      },
    }
    render(<MessageBubble message={msg} onInteract={onInteract} />)
    fireEvent.click(screen.getByText('整理报价'))
    expect(onInteract).toHaveBeenCalledTimes(1)
    expect(onInteract.mock.calls[0][0]).toBe('整理这份报价')
    expect(onInteract.mock.calls[0][0]).not.toContain('下单')
  })
})
