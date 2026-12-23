// case_ids: BM-065
/**
 * 工人端子页的「返回」入口（issue #8657）。
 *
 * 病：工人端页面在**手机浏览器 / 微信 / 手持标签机的全屏 WebView** 里没有系统返回键
 * （终端是 kiosk 全屏），工人做完一件事想回工作台只能靠手势或杀掉重进。
 *
 * 判据（每条都能单独变红）：
 * | # | 判据 | 红证 |
 * |---|---|---|
 * | ① | 有上一页 ⇒ `navigateBack({delta:1})`，**不** reLaunch | 改成无条件 reLaunch ⇒ 红 |
 * | ② | 🔴 没有历史（扫码短链 / 直接打开子页 / 终端冷启动）⇒ `reLaunch` 到工人工作台，**不静默失败** | 只调 navigateBack ⇒ 红 |
 * | ③ | 🔴 **类级**：`src/pages/worker/*` 的每个子页（除 home / login）都必须挂这个入口 | 新增一个子页不挂 ⇒ 红 |
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

const navigateBack = jest.fn()
const reLaunch = jest.fn()
let pageStack: any[] = []

jest.mock('@tarojs/taro', () => ({
  __esModule: true,
  default: {
    navigateBack: (...args: any[]) => navigateBack(...args),
    reLaunch: (...args: any[]) => reLaunch(...args),
    getCurrentPages: () => pageStack,
  },
}))

import { WorkerBackLink } from '../src/components/WorkerBackLink'

describe('工人子页返回入口（issue #8657）', () => {
  beforeEach(() => {
    navigateBack.mockClear()
    reLaunch.mockClear()
  })

  it('① 有上一页 ⇒ navigateBack(delta 1)，不 reLaunch', () => {
    pageStack = [{}, {}]
    render(<WorkerBackLink />)
    fireEvent.click(screen.getByTestId('worker-back'))
    expect(navigateBack).toHaveBeenCalledWith({ delta: 1 })
    expect(reLaunch).not.toHaveBeenCalled()
  })

  it('② 没有历史 ⇒ reLaunch 到工人工作台（不静默失败）', () => {
    pageStack = [{}]
    render(<WorkerBackLink />)
    fireEvent.click(screen.getByTestId('worker-back'))
    expect(reLaunch).toHaveBeenCalledWith({ url: '/pages/worker/home/index' })
    expect(navigateBack).not.toHaveBeenCalled()
  })

  it('③ 类级：每个工人子页都挂了返回入口', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs')
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path')
    const root = path.join(__dirname, '..', 'src', 'pages', 'worker')
    const pages = fs
      .readdirSync(root)
      .filter((dir: string) => dir !== 'home' && dir !== 'login')
      .filter((dir: string) => fs.existsSync(path.join(root, dir, 'index.tsx')))
    expect(pages.length).toBeGreaterThan(0)
    const missing = pages.filter(
      (dir: string) =>
        !fs.readFileSync(path.join(root, dir, 'index.tsx'), 'utf8').includes('<WorkerBackLink')
    )
    expect(missing).toEqual([])
  })

  it('④ issue #10089：WebView 83 无 flex gap ⇒ 返回按钮不得只靠 gap，chevron 用 margin-right 兜底', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs')
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path')
    const css = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'components', 'WorkerBackLink.scss'),
      'utf8'
    )
    const chevronBlock = css.match(/\.worker-back__chevron\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(chevronBlock).toMatch(/margin-right:\s*[1-9]\d*px/)
    expect(css).not.toMatch(/\.worker-back\s*\{[^}]*\bgap\s*:/)
  })

  it('⑥ issue #10115 类级：工人页头为 flex 列时不得把返回按钮拉成整行宽（align-items: flex-start）', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs')
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path')
    const root = path.join(__dirname, '..', 'src', 'pages', 'worker')
    const offenders: string[] = []
    for (const dir of fs.readdirSync(root)) {
      const scss = path.join(root, dir, 'index.scss')
      if (!fs.existsSync(scss)) continue
      const css = fs.readFileSync(scss, 'utf8')
      for (const m of css.matchAll(/&__header\s*\{([^}]*)\}/g)) {
        const block = m[1]
        if (/flex-direction:\s*column/.test(block) && !/align-items:\s*(flex-start|center|start)/.test(block)) {
          offenders.push(`${dir}/index.scss`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('⑤ issue #10115：返回按钮做得更明显、稍大（44 CSS px 可点面积 + 主色描边/白底高对比 + CSS 箭头）', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs')
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path')
    const css = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'components', 'WorkerBackLink.scss'),
      'utf8'
    )
    const backBlock = css.match(/\.worker-back\s*\{([^}]*)\}/)?.[1] ?? ''
    const chevronBlock = css.match(/\.worker-back__chevron\s*\{([^}]*)\}/)?.[1] ?? ''
    const textBlock = css.match(/\.worker-back__text\s*\{([^}]*)\}/)?.[1] ?? ''
    // 红证：改回 8px 上下 padding 的小胶囊 / 去掉描边 / 箭头退回字体字形 ⇒ 任一条红
    expect(backBlock).toMatch(/min-height:\s*88px/)
    expect(backBlock).toMatch(/border:\s*2px\s+solid\s+\$primary-color/)
    expect(backBlock).toMatch(/background:\s*\$bg-primary/)
    expect(chevronBlock).toMatch(/border-left:\s*4px\s+solid\s+\$primary-color/)
    expect(chevronBlock).toMatch(/border-bottom:\s*4px\s+solid\s+\$primary-color/)
    expect(chevronBlock).toMatch(/transform:\s*rotate\(45deg\)/)
    // issue #10256：字号走可缩放混入（标准档仍 = 30 设计 px；编译后的三档逐值见 worker-font-scale-guard）
    expect(textBlock).toMatch(/@include\s+font-size-scaled\(30\)/)
    expect(textBlock).toMatch(/font-weight:\s*700/)
  })
})
