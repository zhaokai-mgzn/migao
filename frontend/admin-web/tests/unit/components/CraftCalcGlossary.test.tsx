// case_ids: OR-040, OR-041, PR-105
/**
 * 「算料口径与术语说明」区块（issue #4975）—— 渲染面。
 *
 * 分工：**跨源守卫**在 `tests/unit/lib/craft-calc-glossary.test.ts`（读 Python/TS 源比对），
 * 本文件只判**渲染**：折叠区块在、每个参数锚点真的存在（页面「说明」链接不指空）、
 * 参数值取自配置对象（而不是写死的数）、算例文案带真实数字。
 *
 * 复用既有用例（同 `OperationsProvenance.test.tsx` 先例，不新增用例 ID）：
 * OR-040（自动识别与余量语义）/ OR-041（算料公式与配置口径）。
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CraftCalcGlossary } from '@/components/production/CraftCalcGlossary'

/**
 * **服务端替身**（issue #5036 包 2a）：算例的判定依据由 `POST /api/admin/orders/auto-features` 给
 * ⇒ 本组件不再本地判，测试必须替身服务端（否则会打真实网络）。
 *
 * 🔴 **issue #5130 改判**：替身按**新**判据（净窗宽 / 净窗高 与**企业阈值**比；`倒幅` 只看加工类型）
 * 产出 —— 旧替身的「与门幅比 / 含褶倍 / 含左右余量」口径已随裁定退役。
 */
vi.mock('@/lib/api', () => ({
  autoFeaturesApi: {
    preview: (p: {
      width: number
      height: number
      cutting_mode?: string
      config?: { oversize_width_threshold?: number; oversize_height_threshold?: number }
    }) => {
      const wide = p.config?.oversize_width_threshold ?? 6
      const high = p.config?.oversize_height_threshold ?? 4
      const features: Array<{ name: string; source: string; reason: string }> = []
      if (p.width > wide) {
        features.push({
          name: '超宽',
          source: '推算',
          reason: `净窗宽 ${p.width} 米 > 超宽阈值 ${wide} 米`,
        })
      }
      if (p.height > high) {
        features.push({
          name: '超高',
          source: '推算',
          reason: `净窗高 ${p.height} 米 > 超高阈值 ${high} 米`,
        })
      }
      if (p.cutting_mode === '定宽买高') {
        features.push({ name: '倒幅', source: '推算', reason: '加工类型 = 定宽买高' })
      }
      return Promise.resolve({
        data: { data: { auto_features: features, notices: [], door_width: null } },
      })
    },
  },
}))
import { CALC_SCALAR_KEYS, SPECIAL_OPTION_TERMS, glossaryAnchorOf } from '@/lib/craft-calc-glossary'
import type { CraftCalcConfig } from '@/types'

/** 引擎默认配置（测试替身；逐值写死 = 「后端会回什么」）—— 含 issue #5130 的两个企业阈值 */
const CONFIG: CraftCalcConfig = {
  per_fold_single: 0.25,
  per_fold_mixed_times: { '1': 0.65, '2': 1.2 },
  margin_single: 0.2,
  margin_multi: 0.3,
  margin_mixed_single: 0.15,
  margin_mixed_multi: 0.2,
  min_fullness: 1.5,
  tiers: { standard: { fullness: 2.0, label: '标准工艺' }, economy: { fullness: 1.8, label: '经济工艺' } },
  default_formula: 'pleat',
  hem_margin: 0.3,
  join_band_max_gap: 0.06,
  meters_rounding_step: 0.1,
  oversize_width_threshold: 6,
  oversize_height_threshold: 4,
}

describe('算料口径与术语说明区块（issue #4975）', () => {
  it('两组说明都在：A 用料公式 / B 术语判定规则', () => {
    render(<CraftCalcGlossary config={CONFIG} />)
    // 注入：删掉任一 <details> ⇒ 对应断言红
    expect(screen.getByTestId('glossary-formula')).toHaveTextContent('用料公式')
    expect(screen.getByTestId('glossary-terms')).toHaveTextContent('术语判定规则')
  })

  it('每个参数锚点都渲染出来（页面「说明」链接不会指空）', () => {
    render(<CraftCalcGlossary config={CONFIG} />)
    for (const key of CALC_SCALAR_KEYS) {
      // 注入：把某个参数的条目漏渲染 ⇒ getElementById 返回 null ⇒ 红
      expect(document.getElementById(glossaryAnchorOf(key))).not.toBeNull()
    }
  })

  it('参数值取自配置对象（不是写死的数）；`side_margin` 已随 #5030 退场', () => {
    const changed: CraftCalcConfig = { ...CONFIG, per_fold_single: 0.31, hem_margin: 0.42 }
    render(<CraftCalcGlossary config={changed} />)
    // 注入：把渲染值写死成默认值 ⇒ 两条都红
    expect(screen.getByTestId('glossary-value-per_fold_single')).toHaveTextContent('0.31')
    expect(screen.getByTestId('glossary-value-hem_margin')).toHaveTextContent('0.42')
    // 🔴 #5030 改判：原判据钉 `glossary-value-side_margin` = 0.42 —— 该键已整体退场
    // ⇒ 改成**同强度的反向守卫**：值行与说明条目都不得再渲染出来（加回该键 ⇒ 红）
    expect(screen.queryByTestId('glossary-value-side_margin')).toBeNull()
    expect(document.getElementById('glossary-param-side_margin')).toBeNull()
    // 反向自证：同一张表**仍在场**的高方向值行必须能被看见（否则上面两条是空断言）
    expect(document.getElementById('glossary-param-hem_margin')).not.toBeNull()
  })

  it('三个自动推算特征各有一条**带真实数字**的算例（依据来自服务端 —— #5036 包 2a）', async () => {
    render(<CraftCalcGlossary config={CONFIG} />)
    // `超高` / `超宽` 的算例：依据文案 = 与**企业阈值**比
    // 🔴 issue #5130 改判：由「> 门幅 … 米」改为「> 超宽/超高阈值 … 米」（旧式「门幅」依据复活 ⇒ 红）
    for (const name of ['超高', '超宽']) {
      // 算例是**异步**取的（服务端判定）⇒ 必须 await；注入：算例行改成只写定义、不带依据 ⇒ 红
      const row = await screen.findByTestId(`glossary-example-${name}`)
      expect(row).toHaveTextContent('阈值')
      expect(row).not.toHaveTextContent('门幅')
    }
    // `倒幅` 的算例依据 = 加工类型（它本来就与阈值 / 门幅无关）
    expect(await screen.findByTestId('glossary-example-倒幅')).toHaveTextContent('定宽买高')
  })

  it('手选两项写明「系统不推算」+ 拼接的「不多排工序」承诺可见（死亡条件绑 #4569）', () => {
    render(<CraftCalcGlossary config={CONFIG} />)
    // 2026-10-17（#7147）：措辞由研发腔「不触发工序」改为文案规范 P4 的「不会多排一道工序」，
    // 承诺不变（勾了只影响加工费）。注入：删掉该承诺 ⇒ 红。
    expect(screen.getByTestId('glossary-term-拼接')).toHaveTextContent('不会多排一道工序')
    expect(screen.getByTestId('glossary-term-接高')).toHaveTextContent('系统不推算')
  })

  it('术语判定规则**不再有红色「边界」行**（2026-10-17 用户裁定：研发过程产物不上屏）', () => {
    const { container } = render(<CraftCalcGlossary config={CONFIG} />)
    const text = container.textContent ?? ''
    // 自证非空：空区块上的 `not.toContain` 恒真
    expect(text).toContain('术语判定规则')
    expect(text.length).toBeGreaterThan(200)
    // 注入：把 `boundary` 渲染加回（或把某条 boundary 数据加回）⇒ 两条都红
    expect(container.querySelectorAll('.text-amber-700')).toHaveLength(0)
    expect(text).not.toContain('选项名必须两边一致')
    // 反向自证（撤的是红字行，不是整块说明）：同一区块里的「影响」行仍在
    expect(text).toContain('影响：')
  })

  it('特殊选项组：六个勾选项各一条（工序来自真值源；一分为二 无工序）', () => {
    render(<CraftCalcGlossary config={CONFIG} />)
    for (const name of ['拼1次', '拼2次', '拼3次', '接高', '双眼皮接高', '一分为二']) {
      // 注入：漏渲染任一项 ⇒ 红
      expect(screen.getByTestId(`glossary-option-${name}`)).toBeInTheDocument()
    }
    // 注入：给「一分为二」编一道工序 ⇒ 第一条红；把研发待办「还没确认」加回 ⇒ 第二条红
    expect(screen.getByTestId('glossary-option-一分为二')).toHaveTextContent('不加工序')
    const 双眼皮 = screen.getByTestId('glossary-option-双眼皮接高')
    expect(双眼皮).toHaveTextContent('相同的工序与计价口径')
    expect(双眼皮).not.toHaveTextContent('还没确认')
    // 「接高」两组都有 ⇒ 锚点必须分开（否则跳错条目）
    expect(screen.getByTestId('glossary-term-接高')).toBeInTheDocument()
    expect(screen.getByTestId('glossary-option-接高')).toBeInTheDocument()
  })

  it('特殊选项：每项工序信息只出现一次（「工序：加「X」」；无锚点 / 无「之后」措辞）', () => {
    const { container } = render(<CraftCalcGlossary config={CONFIG} />)
    // 病灶（2026-10-17 #7147 真机截图实证）：拼1次/接高 等条目里 impact 已经写了工序信息，
    // 组件又补一行 ⇒ 同屏念两遍。issue #9851 起锚点退场，工序行固定为 `工序：加「X」`。
    for (const t of SPECIAL_OPTION_TERMS.filter((x) => x.operation !== null)) {
      const row = container.querySelector(`[data-testid="glossary-option-${t.name}"]`)
      const rowText = row?.textContent ?? ''
      // 自证非空：取不到行时下面两条都会红（`rowText` 为空 ⇒ 长度断言红；`hits` 为 0 ⇒ 计数断言红）
      expect(rowText.length, `取不到 ${t.name} 的条目`).toBeGreaterThan(10)
      const hits = rowText.split(`工序：加「${t.operation}」`).length - 1
      expect(hits, `${t.name} 的工序信息出现 ${hits} 次（应恰好 1 次）`).toBe(1)
      // 顺序 / 锚点措辞整体退场（红证：把 `在「X」之后` / `插一道` 写回 ⇒ 下面断言红）
      expect(rowText).not.toContain('之后')
      expect(rowText).not.toContain('插')
      expect(rowText).not.toContain('追加到末尾')
      // 前端真值源不再携带 `after` 字段（类型层已删；对象再带回来 ⇒ 红）
      expect(Object.prototype.hasOwnProperty.call(t, 'after')).toBe(false)
    }
    // 「不加工序」的选项不得再补一行工序信息（说明里已经承载）
    const noOp = container.querySelector('[data-testid="glossary-option-一分为二"]')
    const noOpText = noOp?.textContent ?? ''
    expect(noOpText.split('不加工序').length - 1).toBe(1)
    expect(noOpText).not.toContain('之后')
  })

  it('分组标题用商家话：易混术语有正式标题；口语标题不得回潮（#7147）', () => {
    const { container } = render(<CraftCalcGlossary config={CONFIG} />)
    const text = container.textContent ?? ''
    expect(text).toContain('容易混淆的术语（名称相近、影响不同）')
    // 旧标题逐字留档 —— 注入：改回「最容易混的几个词（看着像一回事…）」⇒ 红
    expect(text).not.toContain('看着像一回事')
    expect(text).not.toContain('术语怎么判')
    // 渲染面全量口语扫描（与 `tests/unit/lib/craft-calc-glossary.test.ts` 的 marker 表同族）
    for (const marker of ['口语', '说不准', '还没确认', '替你猜', '收不到这笔钱', '真值']) {
      expect(text, `渲染面上出现了口语 / 研发腔：${marker}`).not.toContain(marker)
    }
  })

  it('说明区块可键盘展开（原生 details，无自定义开关）', () => {
    const { container } = render(<CraftCalcGlossary config={CONFIG} />)
    const details = container.querySelectorAll('details')
    // 注入：改成受控 div + 自绘开关 ⇒ 红（键盘可达性随之丢失）
    expect(details.length).toBeGreaterThan(1)
    expect(container.querySelectorAll('summary').length).toBe(details.length)
  })

  it('文案里的 markdown 强调**渲染成元素**（加粗 / 等宽），裸标记不上屏（issue #5194 改判）', () => {
    const { container } = render(<CraftCalcGlossary config={CONFIG} />)
    const text = container.textContent ?? ''
    // 自证非空：空 DOM 上的「不含 **」是恒真断言（什么也没测）
    expect(text).toContain('术语判定规则')
    expect(text.length).toBeGreaterThan(200)
    // 红证（改前实测 = 本条判红）：渲染层是纯文本插值 ⇒ `**净窗高**` 与 `` `超高阈值` ``
    // 原样上屏成字面星号 / 反引号，商家看到的是噪声而不是加粗。
    expect(text).not.toContain('**')
    expect(text).not.toContain('`')
    // 🔴 **正控（必须与上一条同时成立）**：删掉文案里的标记同样能让「不含 **」变绿 ——
    // 那是**丢掉强调**（#5206 的做法），不是本判据要的形态 ⇒ 必须另判「强调真的以元素呈现」。
    const strong = Array.from(container.querySelectorAll('strong')).map((el) => el.textContent)
    expect(strong).toContain('净窗高') // AUTO_FEATURE_TERMS.超高.definition
    expect(strong).toContain('不改用料米数、也不改加工类型') // 同条 impact
    const code = Array.from(container.querySelectorAll('code')).map((el) => el.textContent)
    // 🔴 issue #6488：代码片里只放**商家看得懂的名字**（旧文是 `oversize_height_threshold` /
    //    `HEM_MARGIN` 这类键名 ⇒ 已整段去掉）—— 正控仍要求代码片真的以元素呈现（不是把标记删掉）。
    expect(code).toContain('超高阈值') // 超高 criterion
    expect(code).toContain('超宽阈值') // 超宽 criterion
  })
})
