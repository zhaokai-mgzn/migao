// case_ids: KF-030, KF-046, KF-064
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const getSetupInfo = vi.fn()
const listChannels = vi.fn()
const createChannel = vi.fn()
const verifyChannel = vi.fn()
const disableChannel = vi.fn()
const createLink = vi.fn()
const servicerCandidates = vi.fn()
const bindServicer = vi.fn()

vi.mock('@/lib/kf-api', () => ({
  kfApi: {
    getSetupInfo: (...args: unknown[]) => getSetupInfo(...args),
    listChannels: (...args: unknown[]) => listChannels(...args),
    createChannel: (...args: unknown[]) => createChannel(...args),
    verifyChannel: (...args: unknown[]) => verifyChannel(...args),
    disableChannel: (...args: unknown[]) => disableChannel(...args),
    createLink: (...args: unknown[]) => createLink(...args),
    servicerCandidates: (...args: unknown[]) => servicerCandidates(...args),
    bindServicer: (...args: unknown[]) => bindServicer(...args),
  },
}))

import { WechatKfOnboarding } from '@/components/settings/WechatKfOnboarding'

const active = {
  id: 'ch-1', corpId: 'ww-corp', openKfid: 'wk-1', authMode: 'self_built',
  status: 'active' as const, createdAt: '2026-11-26T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z',
}

describe('WechatKfOnboarding（微信客服自助接入）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSetupInfo.mockResolvedValue({
      data: {
        data: {
          callbackUrl: 'https://api.example/api/kf/callback',
          callbackToken: 'tok-123',
          encodingAesKey: 'aes-456',
          trustedIps: ['1.1.1.1', '2.2.2.2'],
        },
      },
    })
    listChannels.mockResolvedValue({ data: { data: [] } })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  it('空态 + 回调地址可见', async () => {
    render(<WechatKfOnboarding />)
    expect(await screen.findByTestId('kf-empty')).toBeInTheDocument()
    expect(screen.getByTestId('kf-callback-url')).toHaveTextContent('/api/kf/callback')
  })


  it('已绑兜底接待人 ⇒ 只显示人数，不再警告「会被接管」（口径已反转，issue #9559）', async () => {
    listChannels.mockResolvedValue({ data: { data: [{ ...active, servicerCount: 2 }] } })
    render(<WechatKfOnboarding />)

    const ok = await screen.findByTestId('kf-servicer-ok-ch-1')
    expect(ok).toHaveTextContent('已绑定 2 名接待人员')
    expect(screen.queryByTestId('kf-servicer-missing-ch-1')).toBeNull()
  })

  it('0 名 / 读不到（null）⇒ 明确提示「池中会话谁也结束不了」并给绑定入口', async () => {
    listChannels.mockResolvedValue({
      data: { data: [{ ...active, servicerCount: null }, { ...active, id: 'ch-2', servicerCount: 0 }] },
    })
    render(<WechatKfOnboarding />)

    await screen.findAllByTestId('kf-channel-row')
    expect(await screen.findByTestId('kf-servicer-missing-ch-1')).toHaveTextContent('谁也结束不了')
    expect(screen.getByTestId('kf-servicer-missing-ch-2')).toHaveTextContent('谁也结束不了')
    expect(screen.getByTestId('kf-servicer-load-ch-1')).toBeInTheDocument()
  })

  it('选人 → 确认绑定 ⇒ 调 bindServicer 并刷新列表（应用托管账号唯一加人入口）', async () => {
    listChannels.mockResolvedValue({ data: { data: [{ ...active, servicerCount: 0 }] } })
    servicerCandidates.mockResolvedValue({ data: { data: [{ userid: 'ZhaoXiaoPei', name: '赵小佩' }] } })
    bindServicer.mockResolvedValue({ data: { data: { bound: true, userid: 'ZhaoXiaoPei' } } })
    render(<WechatKfOnboarding />)

    fireEvent.click(await screen.findByTestId('kf-servicer-load-ch-1'))
    await waitFor(() => expect(servicerCandidates).toHaveBeenCalledWith('ch-1'))
    fireEvent.click(await screen.findByTestId('kf-servicer-bind-ch-1'))

    await waitFor(() => expect(bindServicer).toHaveBeenCalledWith('ch-1', 'ZhaoXiaoPei'))
    await waitFor(() => expect(listChannels).toHaveBeenCalledTimes(2))
  })

  it('接入流程四步 + 回调配置可复制', async () => {
    render(<WechatKfOnboarding />)
    await screen.findByTestId('kf-empty')

    const guide = screen.getByTestId('kf-guide')
    expect(guide).toHaveTextContent('准备企业微信')
    expect(guide).toHaveTextContent('创建一个自建应用（拿 Secret）')
    expect(guide).toHaveTextContent('授权应用、配可信域名与可信 IP')
    expect(guide).toHaveTextContent('建客服账号')
    expect(screen.getByTestId('kf-callback-url')).toHaveTextContent('https://api.example/api/kf/callback')
    expect(screen.getByTestId('kf-callback-token')).toHaveTextContent('tok-123')
    expect(screen.getByTestId('kf-callback-aeskey')).toHaveTextContent('aes-456')
    expect(screen.getByTestId('kf-trusted-ips')).toHaveTextContent('1.1.1.1, 2.2.2.2')

    // 按**具名**按钮点，别按「第几个『复制』」—— 步骤 3 里还有可信 IP 的可复制行（顺序会变）
    fireEvent.click(screen.getByLabelText('复制回调 URL'))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://api.example/api/kf/callback'))
  })

  it('接待设置与使用说明：绑 1 名兜底接待人、人工在本平台、被接走后结束本段（issue #9559 反转 #9507 口径）', async () => {
    render(<WechatKfOnboarding />)
    await screen.findByTestId('kf-empty')

    // 旧指令「给这个账号加接待人员…并确保至少一名接待人员登录过」正是「顾客被企微侧接管」的来源 ⇒ 必须消失
    // （断言取旧句独有的尾部，避免与新文案「不要给这个账号加」撞子串）
    expect(screen.getByTestId('kf-guide')).not.toHaveTextContent('并确保至少一名接待人员')

    // ① 口径反转：必须绑 1 名兜底接待人（0 人时企微池中会话谁也结束不了）
    expect(screen.getByTestId('kf-reception-required')).toHaveTextContent('绑定 1 名接待人员')
    expect(screen.getByTestId('kf-guide')).not.toHaveTextContent('不要给这个账号加接待人员')

    // ② 怎么用：AI 先答、人工只在本平台
    const usage = screen.getByTestId('kf-usage')
    expect(usage).toHaveTextContent('智能客服先答')
    expect(usage).toHaveTextContent('在线接待')

    // ③ 已经被接走后的恢复路径：按钮文案与工作台一致
    expect(usage).toHaveTextContent('结束本段')

    // 内部状态号不上消费面（migao-dev-flow §31 P3）
    expect(screen.getByTestId('kf-guide')).not.toHaveTextContent('state=')
  })

  it('平台配置读不到 ⇒ 回退本页回调地址并提示联系管理员', async () => {
    getSetupInfo.mockRejectedValue(new Error('404'))
    render(<WechatKfOnboarding />)

    expect(await screen.findByTestId('kf-callback-url')).toHaveTextContent('/api/kf/callback')
    expect(screen.getByTestId('kf-setup-missing')).toBeInTheDocument()
  })

  it('接入成功 ⇒ 清空表单并提示已接通', async () => {
    createChannel.mockResolvedValue({
      data: { data: { channel: active, verified: true, message: 'ok' } },
    })
    render(<WechatKfOnboarding />)
    await screen.findByTestId('kf-empty')

    fireEvent.change(screen.getByTestId('kf-corp-id'), { target: { value: 'ww-corp' } })
    fireEvent.change(screen.getByTestId('kf-open-kfid'), { target: { value: 'wk-1' } })
    fireEvent.change(screen.getByTestId('kf-secret'), { target: { value: 'sec' } })
    fireEvent.click(screen.getByTestId('kf-create'))

    await waitFor(() => expect(createChannel).toHaveBeenCalledWith({ corpId: 'ww-corp', openKfid: 'wk-1', secret: 'sec' }))
    expect(await screen.findByTestId('kf-notice')).toHaveTextContent('接入成功')
  })

  it('自检失败 ⇒ 展示服务端可执行原因，不谎报成功', async () => {
    createChannel.mockResolvedValue({
      data: { data: { channel: { ...active, status: 'unauthorized' }, verified: false, message: '自检失败：open_kfid 不在列表里' } },
    })
    render(<WechatKfOnboarding />)
    await screen.findByTestId('kf-empty')
    fireEvent.change(screen.getByTestId('kf-corp-id'), { target: { value: 'ww-corp' } })
    fireEvent.change(screen.getByTestId('kf-open-kfid'), { target: { value: 'wk-1' } })
    fireEvent.change(screen.getByTestId('kf-secret'), { target: { value: 'sec' } })
    fireEvent.click(screen.getByTestId('kf-create'))

    expect(await screen.findByTestId('kf-notice')).toHaveTextContent('自检失败：open_kfid 不在列表里')
  })

  it('已接通渠道 ⇒ 生成客服链接（二维码/URL）并可停用', async () => {
    listChannels.mockResolvedValue({ data: { data: [active] } })
    createLink.mockResolvedValue({ data: { data: { url: 'https://kf.example/q' } } })
    disableChannel.mockResolvedValue({ data: { data: { ...active, status: 'revoked' } } })

    render(<WechatKfOnboarding />)
    await screen.findByTestId('kf-channel-row')
    fireEvent.click(screen.getByTestId('kf-link-ch-1'))

    expect(await screen.findByTestId('kf-link-panel')).toHaveTextContent('https://kf.example/q')
    fireEvent.click(screen.getByTestId('kf-disable-ch-1'))
    await waitFor(() => expect(disableChannel).toHaveBeenCalledWith('ch-1'))
    expect(await screen.findByTestId('kf-notice')).toHaveTextContent('已停用')
  })

  // ── 接入留痕（issue #9577）：渠道行显示「接入人 · 接入时间」 ──────────────────
  it('渠道行显示「接入人 · 接入时间」（接入人是具体的人，不是「管理员」这种泛称）', async () => {
    listChannels.mockResolvedValue({
      data: { data: [{ ...active, createdBy: '42', createdByName: '王管理员' }] },
    })

    render(<WechatKfOnboarding />)

    const row = await screen.findByTestId('kf-channel-row')
    expect(row).toHaveTextContent('接入人：王管理员')
    expect(row).toHaveTextContent('接入时间：2026')
  })

  it('存量为 null ⇒ 显示「—（历史接入）」，不得兜底成当前用户', async () => {
    listChannels.mockResolvedValue({
      data: { data: [{ ...active, createdBy: null, createdByName: null }] },
    })

    render(<WechatKfOnboarding />)

    const row = await screen.findByTestId('kf-channel-row')
    expect(row).toHaveTextContent('接入人：—（历史接入）')
  })
})
