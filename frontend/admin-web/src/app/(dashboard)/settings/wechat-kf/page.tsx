'use client'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import { WechatKfOnboarding } from '@/components/settings/WechatKfOnboarding'

/** 微信客服接入（issue #9230）：设置子页，无独立侧边栏节点。 */
export default function WechatKfSettingsPage() {
  // p-6（issue #9408）：布局外壳那层白卡**自身没有 padding**（padding 由各页面自己给，
  // 与 /settings 同款）—— 漏了它标题 / 按钮 / 卡片全部贴边，整页读起来是歪的。
  return (
    <div className="space-y-6 p-6">
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-700">
        <ArrowLeft className="h-4 w-4" />返回企业设置
      </Link>
      <PageHeader
        title="微信客服接入"
        subtitle="把企业微信的客服账号接到生意管家，顾客在微信里发消息即可由智能客服接待；接入后可在「在线接待」工作台查看会话。"
      />
      <WechatKfOnboarding />
    </div>
  )
}
