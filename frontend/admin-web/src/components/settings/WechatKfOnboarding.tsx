'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { CheckCircle2, Copy, ExternalLink, MessageSquare } from 'lucide-react'
import {
  kfApi,
  type KfAccountOption,
  type KfChannelView,
  type KfServicerCandidate,
  type KfSetupInfo,
} from '@/lib/kf-api'
import { displayEnum } from '@/lib/enum-display'
import { SELECT_CONTROL } from '@/components/ui/Select'

const STATUS_LABEL: Record<string, string | undefined> = {
  active: '已接通',
  unauthorized: '待自检',
  expired: '已过期',
  revoked: '已停用',
}

function errorMessage(error: unknown): string {
  const e = error as { response?: { data?: { error?: { message?: string } } }; message?: string }
  return e.response?.data?.error?.message || e.message || '请求失败，请稍后重试'
}

/** 接入时间的展示口径：本机约定时区 Asia/Shanghai；解析不了就显示「—」（不编时间）。 */
function formatTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
}

/**
 * 微信客服渠道自助接入（issue #9230）。
 *
 * 产品面只收商户自己的 corp_id / open_kfid / secret；secret 只提交一次，服务端加密落库，
 * 列表接口不回传。自检成功才置 active；失败保留渠道并给出可执行原因。
 */
export function WechatKfOnboarding({ backLink }: { backLink?: ReactNode }) {
  const [channels, setChannels] = useState<KfChannelView[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null)
  const [form, setForm] = useState({ corpId: '', openKfid: '', secret: '' })
  const [setup, setSetup] = useState<KfSetupInfo>({
    callbackUrl: '',
    callbackToken: null,
    encodingAesKey: null,
    trustedIps: [],
  })
  const [link, setLink] = useState<{ channelId: string; url: string } | null>(null)
  // 2026-11-30：改为「拉列表 → 勾选」。open_kfid 在企微后台根本不显示，手填必然失败。
  const [accounts, setAccounts] = useState<KfAccountOption[]>([])
  const [picked, setPicked] = useState<string[]>([])
  // 兜底接待人（issue #9555）：应用托管的账号只能在应用侧加人；0 人 ⇒ 企微池中会话无法救回
  const [candidates, setCandidates] = useState<Record<string, KfServicerCandidate[]>>({})
  const [servicerPick, setServicerPick] = useState<Record<string, string>>({})
  const [discovering, setDiscovering] = useState(false)

  useEffect(() => {
    // 回退值：老部署没有 setup-info 端点时，至少给出本页回调地址
    setSetup((prev) => ({ ...prev, callbackUrl: `${window.location.origin}/api/kf/callback` }))
    void (async () => {
      try {
        const res = await kfApi.getSetupInfo()
        const data = res.data.data
        if (data) setSetup(data)
      } catch {
        // 读不到就保留回退地址与「联系平台管理员」提示 —— 不谎报已配置
      }
    })()
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await kfApi.listChannels()
      setChannels(res.data.data || [])
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setLoading(false)
    }
  }, [])
  const loadServicers = useCallback(async (channelId: string) => {
    try {
      const res = await kfApi.servicerCandidates(channelId)
      const list = res.data.data ?? []
      setCandidates((prev) => ({ ...prev, [channelId]: list }))
      setServicerPick((prev) => {
        const current = prev[channelId]
        if (current) return prev
        return { ...prev, [channelId]: list[0]?.userid ?? '' }
      })
      if (list.length === 0) {
        setNotice({ kind: 'warn', text: '应用可见范围里没有可绑成员：请先在企微把成员加入该应用可见范围' })
      }
    } catch (e) {
      setNotice({ kind: 'error', text: errorMessage(e) })
    }
  }, [])

  const bindServicer = useCallback(
    async (channelId: string) => {
      const userid = servicerPick[channelId]
      if (!userid) {
        setNotice({ kind: 'warn', text: '请先选择一名成员' })
        return
      }
      setBusyId(channelId)
      try {
        await kfApi.bindServicer(channelId, userid)
        setNotice({ kind: 'ok', text: '已绑定接待人员：以后企业微信把会话转为「待接入」时，平台能主动结束本段并让 AI 继续接待' })
        setCandidates((prev) => ({ ...prev, [channelId]: [] }))
        await load()
      } catch (e) {
        setNotice({ kind: 'error', text: errorMessage(e) })
      } finally {
        setBusyId(null)
      }
    },
    [load, servicerPick],
  )


  useEffect(() => {
    void load()
  }, [load])

  const discover = async () => {
    if (!form.corpId.trim() || !form.secret.trim()) {
      setNotice({ kind: 'warn', text: '先填企业 ID 和 Secret，才能拉取客服账号' })
      return
    }
    setDiscovering(true)
    setNotice(null)
    try {
      const res = await kfApi.discoverAccounts({ corpId: form.corpId.trim(), secret: form.secret.trim() })
      const list: KfAccountOption[] = res.data.data || []
      setAccounts(list)
      setPicked(list.filter((a) => !a.alreadyBound).map((a) => a.openKfid))
      setNotice({ kind: 'ok', text: `已获取 ${list.length} 个客服账号，勾选后保存` })
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setDiscovering(false)
    }
  }

  const create = async () => {
    // 已经拉到列表 ⇒ 走批量接入（勾了几个建几条）
    if (accounts.length > 0) {
      if (picked.length === 0) {
        setNotice({ kind: 'warn', text: '至少勾选一个客服账号' })
        return
      }
      setSaving(true)
      setNotice(null)
      try {
        const res = await kfApi.createChannelsBatch({
          corpId: form.corpId.trim(), secret: form.secret.trim(), openKfids: picked,
        })
        const failed = res.data.data?.failed || []
        setForm({ corpId: '', openKfid: '', secret: '' })
        setAccounts([])
        setPicked([])
        setNotice(failed.length
          ? { kind: 'warn', text: `部分账号接入失败：${failed.join('；')}` }
          : { kind: 'ok', text: '接入成功：客服账号已在线，可以生成客服链接了' })
        await load()
      } catch (error) {
        setNotice({ kind: 'error', text: errorMessage(error) })
      } finally {
        setSaving(false)
      }
      return
    }
    if (!form.corpId.trim() || !form.openKfid.trim() || !form.secret.trim()) {
      setNotice({ kind: 'warn', text: '企业 ID、客服账号 ID、Secret 三项都要填写' })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const res = await kfApi.createChannel(form)
      const result = res.data.data
      if (!result) throw new Error('没有拿到接入结果，请重试')
      setForm({ corpId: '', openKfid: '', secret: '' })
      setNotice(result.verified
        ? { kind: 'ok', text: '接入成功：客服账号已在线，可以生成客服链接了' }
        : { kind: 'warn', text: result.message || '渠道已保存，但自检未通过，请按提示修正后重试' })
      await load()
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setSaving(false)
    }
  }

  const verify = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    try {
      await kfApi.verifyChannel(id)
      setNotice({ kind: 'ok', text: '自检通过：客服账号已在线' })
      await load()
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
      await load()
    } finally {
      setBusyId(null)
    }
  }

  const removeChannel = async (id: string) => {
    if (!window.confirm('删除后不可恢复（渠道从列表移除）。有历史会话的渠道不能删除，请改用「停用」。继续？')) return
    setBusyId(id)
    setNotice(null)
    try {
      await kfApi.deleteChannel(id)
      setNotice({ kind: 'ok', text: '渠道已删除' })
      if (link?.channelId === id) setLink(null)
      await load()
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setBusyId(null)
    }
  }

  const disable = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    try {
      await kfApi.disableChannel(id)
      setNotice({ kind: 'ok', text: '已停用：该渠道不再接收新会话' })
      if (link?.channelId === id) setLink(null)
      await load()
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setBusyId(null)
    }
  }

  const makeLink = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    try {
      const res = await kfApi.createLink(id)
      const url = res.data.data?.url
      if (!url) throw new Error('没有生成客服链接，请重试')
      setLink({ channelId: id, url })
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) })
    } finally {
      setBusyId(null)
    }
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ kind: 'ok', text: '已复制' })
    } catch {
      setNotice({ kind: 'warn', text: '复制失败，请手动选中复制' })
    }
  }

  return (
    <div className="space-y-6" data-testid="kf-onboarding">
      {/* ── 接入流程 ───────────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white" data-testid="kf-guide">
        <div className="flex items-start justify-between gap-4 border-b border-neutral-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-neutral-900">接入流程</h2>
            <p className="mt-1 text-sm text-neutral-500">
              前四步在企业微信后台完成，最后回到本页把三个值填上 —— 保存后自动自检，通过即接通。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {backLink}
            <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs text-neutral-600">约 10 分钟</span>
          </div>
        </div>

        <ol className="px-5 py-1">
          <Step n={1} title="准备企业微信">
            <p>
              打开
              <a className="mx-1 font-medium text-primary-700 hover:underline" href="https://work.weixin.qq.com" target="_blank" rel="noreferrer">
                企业微信管理后台
              </a>
              ，进入「应用管理 → 微信客服」并 <b>开通</b>（未认证企业也能开通，客户数上限 100）。
            </p>
            <p className="text-xs text-neutral-500">
              企业认证不是开通的前置，但「可信域名 / 可信 IP」这两步会要求域名与主体可对应 —— 认证过的企业顺畅得多，
              认证通常 1–3 个工作日，可以先把下面的技术步骤走完。
            </p>
          </Step>

          <Step n={2} title="创建一个自建应用（拿 Secret）">
            <p>
              应用管理 → 应用 → <b>自建</b> → 创建应用，名称建议「智能客服」。建好后进入应用详情，点 Secret 旁的「查看」→
              <b>发送</b>。
            </p>
            <p className="text-xs text-neutral-500">
              企微不会在网页上直接显示 Secret：它由「<b>企业微信团队</b>」发到你的企业微信里 ——
              在企微客户端的消息列表找到那个会话即可读取。企业 ID 在「我的企业 → 企业信息」，形如 <code className="font-mono">ww…</code>。
            </p>
          </Step>

          <Step n={3} title="授权应用、配可信域名与可信 IP">
            <p className="text-xs font-medium text-neutral-600">按企微的强制顺序做，顺序反了会被拦（「没有配置可信IP，不能设置」）：</p>
            <ol className="mt-1 space-y-1.5 text-xs text-neutral-600">
              <li>
                <b className="text-neutral-800">① 可信域名</b> → 应用详情「网页授权及JS-SDK」里填平台域名并完成归属校验
                （企微给一个 <code className="font-mono">WW_verify_*.txt</code>，放到域名根下即可；平台域名已就绪，校验不通过请联系平台）。
              </li>
              <li>
                <b className="text-neutral-800">② 企业可信 IP</b> → 应用详情同区块填平台出口 IP：
                <span className="ml-1"><CopyRow label="" value={setup.trustedIps.join(', ')} testId="kf-trusted-ips" onCopy={copy} inline /></span>
              </li>
              <li>
                <b className="text-neutral-800">③ 可调用接口的应用</b> → 微信客服 → 应用详情 →「可调用接口的应用 → 设置」，把刚建的自建应用加进去。
              </li>
              <li>
                <b className="text-neutral-800">④ 指定客服账号</b> → 同一处「配置指定的客服账号」，勾选要接管的客服账号（不勾，收发消息会报无权限）。
              </li>
            </ol>
            <details className="mt-2 rounded-lg bg-neutral-50 px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-neutral-700">可选：配「API 接收事件」让消息实时到达（不配也能用，延迟 ≤30 秒）</summary>
              <div className="mt-2 space-y-1.5">
                <CopyRow label="回调 URL" value={setup.callbackUrl} testId="kf-callback-url" onCopy={copy} />
                <CopyRow label="Token" value={setup.callbackToken ?? ''} testId="kf-callback-token" onCopy={copy} />
                <CopyRow label="EncodingAESKey" value={setup.encodingAesKey ?? ''} testId="kf-callback-aeskey" onCopy={copy} />
                <p className="pt-1 text-xs text-neutral-500">
                  平台默认每 30 秒轮询拉一次消息；配了回调就是秒级。三个值任一缺失不影响接入。
                </p>
              </div>
            </details>
            {!setup.callbackToken || !setup.encodingAesKey || setup.trustedIps.length === 0 ? (
              <p className="text-xs text-amber-700" data-testid="kf-setup-missing">
                回调 Token / EncodingAESKey / 可信 IP 还没下发，请联系平台管理员。
              </p>
            ) : null}
          </Step>

          <Step n={4} title="建客服账号 + 绑定 1 名接待人员" last>
            <p>
              微信客服 → 客服账号 → 添加客服账号；在账号详情复制 <b>客服账号 ID</b>（形如
              <code className="mx-1 font-mono">kfc…</code>，老账号是 <code className="font-mono">wk…</code>，以后台显示为准）。
            </p>
            <div
              className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-xs leading-relaxed text-primary-900"
              data-testid="kf-reception-required"
            >
              <b>保存渠道后，在本页给这个账号绑定 1 名接待人员。</b>
              顾客可能被企业微信转为「待接入」状态，那种状态下本平台发不出消息，只有
              <b>绑定过接待人员</b>才能主动结束本段、让顾客下一条消息回到智能客服（否则这段会话谁也救不回来）。
              绑定后 AI 仍按原规则接待，接待人员只在异常时接管。
            </div>
            <p className="text-xs text-neutral-500">
              应用托管的客服账号在企业微信后台<b>不能</b>编辑接待人员，只能由本页绑定。
              企业里至少有一名成员登录过企业微信 —— 这是企业微信对发消息的要求，与接待人员是两件事。
            </p>
          </Step>
        </ol>
      </section>

      {notice ? (
        <div
          data-testid="kf-notice"
          className={`rounded-xl border px-4 py-3 text-sm ${
            notice.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : notice.kind === 'warn'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* ── 填回三个值 ─────────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-900">最后一步：把三个值填回来</h2>
          <p className="mt-1 text-sm text-neutral-500">企业 ID、应用 Secret、客服账号 ID；保存后立即自检，通过即为「已接通」。</p>
        </div>
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block text-xs font-medium text-neutral-600">企业 ID</span>
            <input
              data-testid="kf-corp-id"
              className="h-10 w-full rounded-lg border border-neutral-300 px-3 font-mono text-sm outline-none transition-colors focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
              placeholder="ww5003586518efc2de"
              value={form.corpId}
              onChange={(e) => setForm({ ...form, corpId: e.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block text-xs font-medium text-neutral-600">客服账号 ID</span>
            <input
              data-testid="kf-open-kfid"
              className="h-10 w-full rounded-lg border border-neutral-300 px-3 font-mono text-sm outline-none transition-colors focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
              placeholder="kfc58342d11c668c74f"
              value={form.openKfid}
              onChange={(e) => setForm({ ...form, openKfid: e.target.value })}
            />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-neutral-600">应用 Secret</span>
            <input
              data-testid="kf-secret"
              type="password"
              autoComplete="new-password"
              className="h-10 w-full rounded-lg border border-neutral-300 px-3 font-mono text-sm outline-none transition-colors focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
              placeholder="企微团队发给你的那串字符（提交后不回显）"
              value={form.secret}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
            />
          </label>
        </div>
        <div className="border-t border-neutral-100 px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-testid="kf-discover"
              disabled={discovering}
              onClick={() => void discover()}
              className="rounded-lg border border-primary-200 px-3 py-1.5 text-xs font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:opacity-50"
            >
              {discovering ? '正在获取…' : '获取客服账号'}
            </button>
            <span className="text-xs text-neutral-500">
              填好企业 ID 与 Secret 后点这里，直接从企业微信拉账号列表勾选 —— 不用再手填账号 ID
            </span>
          </div>
          {accounts.length > 0 ? (
            <ul className="mt-3 space-y-1.5" data-testid="kf-account-options">
              {accounts.map((a) => (
                <li key={a.openKfid}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-neutral-50">
                    <input
                      type="checkbox"
                      data-testid={`kf-account-${a.openKfid}`}
                      checked={picked.includes(a.openKfid)}
                      disabled={a.alreadyBound}
                      onChange={(e) => setPicked((prev) =>
                        e.target.checked ? [...prev, a.openKfid] : prev.filter((k) => k !== a.openKfid))}
                      className="h-4 w-4 rounded border-neutral-300 text-primary-600"
                    />
                    <span className="text-sm text-neutral-800">{a.name}</span>
                    <span className="font-mono text-xs text-neutral-400">{a.openKfid}</span>
                    {a.alreadyBound ? <span className="text-xs text-neutral-400">（已接入）</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 bg-neutral-50/60 px-5 py-3">
          <p className="text-xs text-neutral-500">Secret 只提交一次，保存后不再显示，也不会被任何人读出。</p>
          <button
            type="button"
            data-testid="kf-create"
            disabled={saving}
            onClick={() => void create()}
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? '保存并自检中…' : '保存并自检'}
          </button>
        </div>
      </section>

      {/* ── 接通后怎么用 ───────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white" data-testid="kf-usage">
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-900">接通后怎么用</h2>
          <p className="mt-1 text-sm text-neutral-500">顾客在微信里发消息，接待都在本平台完成。</p>
        </div>
        <ul className="space-y-1.5 px-5 py-4 text-sm text-neutral-600">
          <li>顾客发消息后，智能客服先答；你在「在线接待」里能看到 AI 的答复，需要时一键接管。</li>
          <li>客户要人工、或智能客服答不了，就在本平台转人工 —— 对话和收发消息都不受影响。</li>
          <li>
            如果顾客被企业微信那边的人工接走（例如给客服账号绑了接待人员），本平台就发不出消息：
            工作台会在发送前提示，点「结束本段」，顾客下一条消息就回到智能客服。
          </li>
        </ul>
      </section>

      {/* ── 已接入渠道 ─────────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-900">已接入渠道</h2>
          <p className="mt-1 text-sm text-neutral-500">自检通过后生成客服链接/二维码；停用后不再接收新会话，历史会话保留。</p>
        </div>
        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-neutral-500">加载中…</div>
        ) : channels.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center" data-testid="kf-empty">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100">
              <MessageSquare className="h-5 w-5 text-neutral-400" />
            </span>
            <p className="text-sm text-neutral-600">还没有接入微信客服</p>
            <p className="max-w-md text-xs text-neutral-500">接入后，顾客在微信里发消息就会进入智能客服的接待队列，可在「在线接待」工作台查看。</p>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {channels.map((channel) => (
              <li key={channel.id} className="px-5 py-4" data-testid="kf-channel-row">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-sm font-medium text-neutral-900">{channel.openKfid}</span>
                      <span
                        data-testid={`kf-status-${channel.id}`}
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          channel.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : channel.status === 'unauthorized'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-neutral-100 text-neutral-600'
                        }`}
                      >
                        {displayEnum(STATUS_LABEL, channel.status)}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-xs text-neutral-500">企业 ID：{channel.corpId}</p>
                    {/* 接入留痕（issue #9577）：谁在何时把它接进来 —— 授权证据的唯一可核落点。
                        存量为 NULL 时如实显示「历史接入」，**不兜底成当前登录用户**。 */}
                    <p className="mt-1 text-xs text-neutral-500" data-testid={`kf-operator-${channel.id}`}>
                      接入人：
                      {channel.createdBy
                        ? <span className="text-neutral-700">{channel.createdByName || channel.createdBy}</span>
                        : <span className="text-neutral-400">—（历史接入）</span>}
                      <span className="mx-1 text-neutral-300">·</span>
                      接入时间：{formatTime(channel.createdAt)}
                    </p>
                    {typeof channel.servicerCount === 'number' && channel.servicerCount > 0 ? (
                      <p
                        className="mt-1 text-xs text-neutral-500"
                        data-testid={`kf-servicer-ok-${channel.id}`}
                      >
                        已绑定 {channel.servicerCount} 名接待人员（企业微信待接入的会话可由本平台主动结束）
                      </p>
                    ) : channel.status === 'active' ? (
                      <div
                        role="alert"
                        data-testid={`kf-servicer-missing-${channel.id}`}
                        className="mt-2 max-w-xl rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900"
                      >
                        <b>还没有接待人员。</b>
                        顾客一旦被企业微信转为「待接入」状态，本平台与坐席都发不出消息，这段会话<b>谁也结束不了</b>。
                        请绑定 1 名成员（应用托管的账号只能在这里绑）。
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {candidates[channel.id]?.length ? (
                            <select
                              data-testid={`kf-servicer-select-${channel.id}`}
                              value={servicerPick[channel.id] || ''}
                              onChange={(e) =>
                                setServicerPick((prev) => ({ ...prev, [channel.id]: e.target.value }))
                              }
                              className={`${SELECT_CONTROL} max-w-[12rem]`}
                            >
                              {candidates[channel.id].map((c) => (
                                <option key={c.userid} value={c.userid} title={c.userid}>
                                  {c.name || '未设置姓名的成员'}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <button
                              type="button"
                              data-testid={`kf-servicer-load-${channel.id}`}
                              disabled={busyId === channel.id}
                              onClick={() => void loadServicers(channel.id)}
                              className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-amber-900 disabled:opacity-50"
                            >
                              选择成员
                            </button>
                          )}
                          {candidates[channel.id]?.length ? (
                            <button
                              type="button"
                              data-testid={`kf-servicer-bind-${channel.id}`}
                              disabled={busyId === channel.id}
                              onClick={() => void bindServicer(channel.id)}
                              className="rounded-lg bg-amber-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-50"
                            >
                              确认绑定
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {channel.status !== 'active' ? (
                      <button
                        type="button"
                        data-testid={`kf-verify-${channel.id}`}
                        disabled={busyId === channel.id}
                        onClick={() => void verify(channel.id)}
                        className="rounded-lg border border-primary-200 px-3 py-1.5 text-xs font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:opacity-50"
                      >
                        重新自检
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid={`kf-link-${channel.id}`}
                        disabled={busyId === channel.id}
                        onClick={() => void makeLink(channel.id)}
                        className="rounded-lg border border-primary-200 px-3 py-1.5 text-xs font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:opacity-50"
                      >
                        生成客服链接
                      </button>
                    )}
                    {channel.status !== 'active' ? (
                      <button
                        type="button"
                        data-testid={`kf-delete-${channel.id}`}
                        disabled={busyId === channel.id}
                        onClick={() => void removeChannel(channel.id)}
                        className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs text-neutral-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      >
                        删除
                      </button>
                    ) : null}
                    {channel.status !== 'revoked' ? (
                      <button
                        type="button"
                        data-testid={`kf-disable-${channel.id}`}
                        disabled={busyId === channel.id}
                        onClick={() => void disable(channel.id)}
                        className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs text-neutral-600 transition-colors hover:bg-neutral-50 disabled:opacity-50"
                      >
                        停用
                      </button>
                    ) : null}
                  </div>
                </div>

                {link?.channelId === channel.id ? (
                  <div className="mt-4 flex flex-col gap-4 rounded-xl bg-neutral-50 p-4 sm:flex-row sm:items-center" data-testid="kf-link-panel">
                    <div className="self-start rounded-lg bg-white p-2 shadow-sm">
                      <QRCodeSVG value={link.url} size={128} title="微信客服链接" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-sm text-neutral-700">让顾客扫码或点链接，直接在微信里发起咨询。</p>
                      <p className="break-all rounded-lg bg-white px-2 py-1 font-mono text-xs text-neutral-500">{link.url}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs" onClick={() => void copy(link.url)}>
                          <Copy className="h-3 w-3" />复制链接
                        </button>
                        <a href={link.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs">
                          <ExternalLink className="h-3 w-3" />打开
                        </a>
                      </div>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex items-start gap-2 text-xs text-neutral-500">
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
        接入成功后，顾客消息会进入「在线接待」工作台；48 小时内最多回复 5 条，超出后请让顾客继续发消息或转人工。
      </div>
    </div>
  )
}

function Step({ n, title, children, last = false }: { n: number; title: string; children: ReactNode; last?: boolean }) {
  return (
    <li className="relative flex gap-4 py-4">
      {/* 步骤轨道：徽章 + 连接线（末步不画线） */}
      <span className="relative flex shrink-0 flex-col items-center">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-700 ring-1 ring-inset ring-primary-200">
          {n}
        </span>
        {last ? null : <span aria-hidden className="mt-1 w-px flex-1 bg-neutral-200" />}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5 pb-1 text-sm text-neutral-700">
        <h3 className="font-medium text-neutral-900">{title}</h3>
        {children}
      </div>
    </li>
  )
}

function CopyRow({
  label,
  value,
  testId,
  onCopy,
  inline = false,
}: {
  label: string
  value: string
  testId: string
  onCopy: (text: string) => void
  inline?: boolean
}) {
  if (inline) {
    return (
      <span className="inline-flex items-center gap-1.5 align-middle">
        <code data-testid={testId} className="rounded-md bg-neutral-100 px-1.5 py-0.5 font-mono text-xs text-neutral-700">
          {value || '平台未配置'}
        </code>
        {value ? (
          <button type="button" className="inline-flex items-center gap-0.5 text-primary-700 hover:underline" onClick={() => onCopy(value)}>
            <Copy className="h-3 w-3" />复制
          </button>
        ) : null}
      </span>
    )
  }
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-2">
      <span className="truncate text-xs text-neutral-500">{label}</span>
      <code
        data-testid={testId}
        className="min-w-0 break-all rounded-md bg-neutral-100 px-2 py-1 font-mono text-xs leading-relaxed text-neutral-700"
      >
        {value || '平台未配置'}
      </code>
      <button
        type="button"
        aria-label={`复制${label}`}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs text-primary-700 hover:bg-primary-50 disabled:text-neutral-400"
        disabled={!value}
        onClick={() => onCopy(value)}
      >
        <Copy className="h-3 w-3" />复制
      </button>
    </div>
  )
}
