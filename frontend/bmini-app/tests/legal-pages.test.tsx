// case_ids: BM-079
/**
 * 微信审核整改（issue #10097）：登录前可完整阅读《用户服务协议》《隐私政策》，
 * 且必须由用户主动勾选同意——不能再是空白 / 一句话描述或默认同意。
 *
 * 判据：
 * ① 两个独立页面都有完整可阅读的内容（运营主体、信息类型、使用目的/方式/范围、存储、共享、权利、联系方式）；
 * ② 隐私政策明确「在您主动勾选同意后才收集和使用」，并说明相机/相册/麦克风权限的单独授权；
 * ③ 两个路由登记在 app.config.ts，且页面文件真实存在；
 * ④ 登录页默认不勾选、未勾选拦截（见 login-page.test.tsx）与入口可达（page-entry-reachability）。
 */
import fs from 'fs'
import path from 'path'
import React from 'react'
import { render, screen } from '@testing-library/react'
import UserAgreementPage from '../src/pages/legal/user-agreement/index'
import PrivacyPolicyPage from '../src/pages/legal/privacy-policy/index'
import {
  LEGAL_OPERATOR,
  PRIVACY_POLICY,
  PRIVACY_POLICY_ROUTE,
  USER_AGREEMENT,
  USER_AGREEMENT_ROUTE,
} from '../src/utils/legal'
import { parseAppConfigPages } from './helpers/appConfigPages'
import { BMINI_ROOT } from './helpers/h5PlatformLists'

describe('《用户服务协议》完整页面（审核整改 issue #10097）', () => {
  it('渲染完整协议内容：运营主体、服务范围、账号、使用规范、个人信息保护、争议与联系方式', () => {
    render(<UserAgreementPage />)

    expect(screen.getAllByText('用户服务协议').length).toBeGreaterThan(0)
    expect(screen.getAllByText(new RegExp(LEGAL_OPERATOR)).length).toBeGreaterThan(0)
    for (const heading of [
      '协议的适用范围与接受',
      '账号与身份验证',
      '服务内容',
      '使用规范',
      '个人信息保护',
      '服务的变更、中断与终止',
      '法律适用与争议解决',
      '联系我们',
    ]) {
      expect(screen.getAllByText(new RegExp(heading)).length).toBeGreaterThan(0)
    }
    expect(
      screen.getByText(/我们会在取得您的授权同意后收集和使用您的个人信息/),
    ).toBeTruthy()
    expect(screen.getByText(/https:\/\/www\.migaozn\.com\/contact/)).toBeTruthy()
  })

  it('不再是只有一句话的占位内容（章节数与正文长度都有实质内容）', () => {
    expect(USER_AGREEMENT.sections.length).toBeGreaterThanOrEqual(10)
    const textLength = JSON.stringify(USER_AGREEMENT).length
    expect(textLength).toBeGreaterThan(1500)
  })
})

describe('《隐私政策》完整页面（审核整改 issue #10097）', () => {
  it('渲染收集目的、方式、范围与用户权利、存储、共享、联系方式', () => {
    render(<PrivacyPolicyPage />)

    expect(screen.getAllByText('隐私政策').length).toBeGreaterThan(0)
    expect(screen.getAllByText(new RegExp(LEGAL_OPERATOR)).length).toBeGreaterThan(0)
    for (const heading of [
      '我们收集的信息及用途',
      '我们如何使用您的信息',
      '您的授权与同意',
      '我们如何存储和保护您的信息',
      '我们如何共享、转让、公开披露您的信息',
      '您的权利',
      '未成年人保护',
      '联系我们',
    ]) {
      expect(screen.getAllByText(new RegExp(heading)).length).toBeGreaterThan(0)
    }
    // 收集目的/方式/范围的具体说明（审核点名要求）
    expect(screen.getByText(/账号与身份信息/)).toBeTruthy()
    expect(screen.getByText(/收集目的和用途：验证您的身份/)).toBeTruthy()
    expect(screen.getByText(/收集方式：/)).toBeTruthy()
    expect(screen.getByText(/照片、摄像头与麦克风信息/)).toBeTruthy()
    expect(screen.getByText(/我们仅在您主动勾选同意后，才收集和使用您的个人信息/)).toBeTruthy()
    expect(screen.getByText(/您可通过微信设置或小程序设置随时关闭相关权限/)).toBeTruthy()
  })

  it('不再是只有一句话的占位内容（章节数与正文长度都有实质内容）', () => {
    expect(PRIVACY_POLICY.sections.length).toBeGreaterThanOrEqual(8)
    const textLength = JSON.stringify(PRIVACY_POLICY).length
    expect(textLength).toBeGreaterThan(1500)
  })
})

describe('协议页路由登记与文件存在（可达性的静态基础）', () => {
  it('两个协议路由都在 app.config.ts 的 pages 清单中，且页面文件真实存在', () => {
    const appConfig = fs.readFileSync(
      path.join(BMINI_ROOT, 'src', 'app.config.ts'),
      'utf8',
    )
    const pages = parseAppConfigPages(appConfig)
    expect(pages).toContain(USER_AGREEMENT_ROUTE)
    expect(pages).toContain(PRIVACY_POLICY_ROUTE)
    for (const route of [USER_AGREEMENT_ROUTE, PRIVACY_POLICY_ROUTE]) {
      const pageFile = path.join(BMINI_ROOT, 'src', `${route.replace(/^\//, '')}.tsx`)
      expect(fs.existsSync(pageFile)).toBe(true)
    }
  })
})
