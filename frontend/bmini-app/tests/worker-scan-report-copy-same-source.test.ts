// case_ids: BM-006, PG-018
/**
 * 工人端「扫码报工」**H5 单面**文案判据（issue #6868 第一刀；2026-10-14 收缩）。
 *
 * ## 为什么从「跨面同源」收缩成「单面」
 *
 * 原判据是**过渡期守卫**：小程序工人工作台（`frontend/bmini-app/src/pages/worker/home/index.tsx`）
 * 与 H5 扫码页（`frontend/bmini-app/report-h5/src/render.mjs`）各写一份字面量、**没有任何 import 关系**
 * ⇒ 改一侧漏另一侧时没有任何东西会红，故当时**逐字钉住两面**。文件头原文已写明它的**寿命**：
 * 「下架该批页面时，同步移除或收缩本文件（那时两个面里只剩 H5 一个 ⇒ 本文件的跨面比较失去对象，
 * 应退化为 H5 单面的文案判据）」。
 *
 * 🔴 2026-10-14（issue #6868 实现包 D1）兑现了这条：用户逐字「**没有用处的页面就直接删了**」⇒
 * 小程序侧报工页（`frontend/bmini-app/src/pages/production/index/**`）整页删除、工人工作台的
 * 「扫码报工」主按钮一并删除（删页后它是死链）⇒ `frontend/bmini-app/report-h5` 是工人报工的**唯一实现**。
 * 本文件据此**收缩为 H5 单面**：删掉跨面比较（`SAME_SOURCE_STRINGS` / 小程序副标题锚 /「两面同源」
 * 那条判据）与「只改一侧 ⇒ 红」的注入红证；**保留** H5 的标题 / 副标题 / 回执逐字断言、旧口径
 * （`领活` / `领走`）代码面零命中、以及注入式红证（改回旧串 ⇒ 红）。
 *
 * ## 判据（每条都能红）
 *
 * | # | 判什么 | 怎么红 |
 * |---|---|---|
 * | ① | H5 的可见文案逐字等于**冻结串**（扫码页标题 / 副标题 / 登录页标题 / 报工回执四段（手动 + 自动两套，issue #7845）/ 机台页回执）；回执句尾冻结为**「报完了」**（2026-10-14 裁定②） | 任一处漂移 ⇒ 红并报出实际串 |
 * | ② | 旧口径 `领活` / `领走` / **`领完了` / `待领` / `已领`** 在 H5 两个文件的**代码面**零命中（剥注释，**无白名单**） | 回退一处 ⇒ 红 |
 * | ③ | 注入式红证：把标题 / 副标题 / 登录页标题 / **本刀新清的四个词**改回旧串 ⇒ 判红且报出差异 | 判据不是空断言 |
 * | ④ | 注释面**允许**保留历史沿革（`开工 / 领活` 的 #4967 裁定记录） | 守卫不逼人删掉留痕 |
 *
 * ## 边界（照实登记）
 *
 * - 射程 = `frontend/bmini-app/report-h5` 的两个工人可见文件（`render.mjs` / `machine.mjs`）；
 *   `docs/` / `.github/cases/` / `acceptance/` 是留痕，不在面内。
 * - 记账口径（issue #4967「扫码 = 开工/领活 ⇒ 记账时点 / `started_at` / `done_at` 语义」）
 *   与端点 / 字段名 / 内部标识 **一字未动** —— 本守卫只判**可见文案**。
 * - `开工`（报工**动作按钮**文案）**有意不改**：它是 #4967 裁定的语义名（「不是完工」），
 *   且被 `.github/cases/bmini.yml` 的 BM-006 逐字冻结；本守卫**不**对它设判据。
 * - **小程序侧那一页的删除另有判据**（不在本文件）：`frontend/bmini-app/tests/worker-home-page.test.tsx`
 *   （工人工作台不再渲染「扫码报工」主按钮）+ `frontend/bmini-app/tests/page-entry-reachability.test.ts`
 *   （入口台账里没有指向该页的登记，且该页已不在 `app.config.ts` 的 pages 里）。
 */
import { readFileSync } from 'fs'
import { join } from 'path'

const REPO_ROOT = join(__dirname, '..', '..', '..')

/** H5 扫码页（扫纸上的部位码后的落点） */
const WorkerH5Render = 'frontend/bmini-app/report-h5/src/render.mjs'
/** H5 机台页（一体机常驻扫码；同一句「本套工序都已报工」回执） */
const WorkerH5Machine = 'frontend/bmini-app/report-h5/src/machine.mjs'

function read(rel: string): string {
  return readFileSync(join(REPO_ROOT, rel), 'utf8')
}

/** 剥注释：`//` / `/* *\/` / JSDoc 续行 —— 只留代码面（字符串与模板串文本原样留下，行号不变） */
function stripComments(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return ''
      return line
    })
    .join('\n')
}

/** 剥注释后**仍在代码面**的行（带原行号）—— 判据 ② 的发现面 */
function nonCommentLines(source: string): { no: number; line: string }[] {
  return stripComments(source)
    .split('\n')
    .map((line, index) => ({ no: index + 1, line: line.trim() }))
    .filter(({ line }) => line.length > 0)
}

/** 空白折叠（模板串换行缩进 vs 一行）：只比文案本身，不比排版 */
function fold(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// ── 冻结的文案（改这里 = 改判据）─────────────────────────────────────────────

/** 扫码页标题（H5 `scanView` 的 `<h1>`，裸字面量） */
const TITLE = '扫码报工'

/**
 * 扫码指引（issue #10604 W9 / PR #10606：按环境出话，**不再**承诺「扫到就自动报工，不用再点按钮」）：
 * - 终端壳（本机桥在场，`terminalCapabilities(state).state !== CAP_STATE_ABSENT`）⇒ 扫码枪口径；
 * - 手机浏览器 ⇒ 微信扫一扫 / 手机相机口径；
 * - 共同尾句：通常自动报工，需要核对批次 / 选工序时仍要点【报工】。
 *
 * 本守卫只钉新 copy 的**结构 + 两套环境文案 + 共同尾句**；旧冻结副标题（`扫到就自动报工，不用再点按钮`）
 * 已随 PR #10606 退场（新 H5 只在历史注释里留痕）⇒ **不再作为判据锚**。
 */
const SCAN_GUIDE_PHONE = '用水洗唛上的二维码扫一次（微信扫一扫 / 手机相机）'
const SCAN_GUIDE_SHELL = '用水洗唛对着本机扫码枪扫一次'
const SCAN_GUIDE_SUFFIX = '—— 扫到通常会直接自动报工；需要核对批次或选工序时，再点屏上的【报工】确认。'
/** 旧承诺（W9 起不得再出现在**代码面**；注释留痕允许） */
const OLD_SCAN_OVERCLAIM = '扫到就自动报工，不用再点按钮'

/**
 * 扫码指引的判定（与 `copyViolations` 共用同一出口）：
 * - 新 H5（有 `scanGuideCopy`）⇒ 必须 `scanView` 用 `<p class="wh5-sub">${esc(scanGuideCopy(state))}</p>`，
 *   且函数按环境分两套文案（含 `terminalCapabilities(` + 手机/终端两套 + 共同尾句），
 *   旧承诺不得留在代码面；
 * - 旧 H5（PR #10606 尚未合并的过渡期）⇒ 只要求 `scanView` 的副标题锚点在且非空
 *   （**不再冻结旧副标题**，否则本守卫会在 PR #10606 合并后反而变红）。
 */
function scanGuideViolations(h5: string): string[] {
  const out: string[] = []
  const scanAt = h5.indexOf('function scanView(')
  const scan = scanAt < 0 ? '' : h5.slice(scanAt)
  if (h5.includes('function scanGuideCopy(')) {
    const fnStart = h5.indexOf('function scanGuideCopy(')
    // 取 scanGuideCopy 函数体（到下一个顶层 function 为止）
    const fn = h5.slice(fnStart).split('\nfunction ')[0]
    if (!scan.includes('<p class="wh5-sub">${esc(scanGuideCopy(state))}</p>')) {
      out.push(`${WorkerH5Render}：scanView 副标题没有使用 scanGuideCopy(state)（新 copy 未接线）`)
    }
    if (!fn.includes('terminalCapabilities(')) {
      out.push(`${WorkerH5Render}：scanGuideCopy 未按环境分流（缺 terminalCapabilities(）`)
    }
    if (!fn.includes(SCAN_GUIDE_PHONE)) {
      out.push(`${WorkerH5Render}：scanGuideCopy 缺手机浏览器文案「${SCAN_GUIDE_PHONE}」`)
    }
    if (!fn.includes(SCAN_GUIDE_SHELL)) {
      out.push(`${WorkerH5Render}：scanGuideCopy 缺终端壳文案「${SCAN_GUIDE_SHELL}」`)
    }
    if (!fn.includes(SCAN_GUIDE_SUFFIX)) {
      out.push(`${WorkerH5Render}：scanGuideCopy 缺共同尾句「${SCAN_GUIDE_SUFFIX}」`)
    }
    if (nonCommentLines(h5).some(({ line }) => line.includes(OLD_SCAN_OVERCLAIM))) {
      out.push(`${WorkerH5Render}：旧承诺「${OLD_SCAN_OVERCLAIM}」回到代码面（只能留注释）`)
    }
  } else {
    const sub = scan.match(/<p class="wh5-sub">([^<]*)<\/p>/)
    if (!sub) {
      out.push(`${WorkerH5Render}：scanView 副标题锚点消失（或函数改名）⇒ 判据面断了`)
    } else if (fold(sub[1]).length < 10) {
      out.push(`${WorkerH5Render}：scanView 副标题为空（过渡期至少要有非空指引）`)
    }
  }
  return out
}
/** 自动报工的回执（issue #7845：扫到码就记账 ⇒ 同一四段各有一个「已自动报工」变体，同样冻结） */
const AUTO_DONE_NOTICE = '已自动报工'
/** 登录页标题（issue #9948：与 `/w/` 同源的产品名「生意管家终端」，不是工序动作名） */
const LOGIN_TITLE = '生意管家终端'
/** 报工回执（H5 `doneNotice` 的四段） */
const DONE_NOTICE = '已报工'

/** 禁用的**旧措辞**（本刀口径：工人可见面一律用「报」）。
 *
 * 2026-10-14 第二刀（用户逐字裁定②「工人屏全部统一到『报』」）把口径推到**句尾与状态列**：
 * 原 `OUT_OF_SCOPE_STRINGS` 白名单（`领完了` × 2 / `待领工序` / `待领`）**整体收掉** ——
 * 那四项本刀已清干净，留着白名单等于给旧口径开后门；BANNED 相应扩到本刀实际清掉的词。
 */
const BANNED = ['领活', '领走', '领完了', '待领', '已领'] as const

// ── 判据 ①：H5 的可见文案逐字等于冻结串 ───────────────────────────────────────

/**
 * **判定的全部实现**（纯函数 ⇒ 判据可注入合成源自证）。
 *
 * 返回违规清单（空 = 达标）。输入的 `…Source` 是**文件全文**（不是剥离后的），
 * 剥离只发生在旧口径那一条上。
 *
 * @param h5      被测 H5 文本（判据 ③ 注入变体时传**变异后的**全文）
 * @param mutations 点名 `label → 旧串` 的注入清单（**只用于判据 ③**）：命中即报红，
 *   与判据 ② 的逐行扫描**同一条出口**（不许另开一条"注入专用"通道 —— 那会让红证与常驻判据脱钩）。
 */
function copyViolations(h5: string, machine: string, mutations: readonly [string, string][] = []): string[] {
  const out: string[] = []
  for (const [label, old] of mutations) {
    if (!h5.includes(old)) continue
    out.push(
      `注入：${label} 退回旧口径「${old}」——「${old}」自 2026-10-14 起不在工人可见面（` +
        `用户逐字裁定②「工人屏全部统一到『报』」）`,
    )
  }
  // 扫码指引：新 H5 校验环境分流 + 新文案（issue #10604 W9）；旧 H5 仅校验锚点存在（不再冻结旧副标题）
  out.push(...scanGuideViolations(h5))

  if (!h5.includes(`<h1 class="wh5-title">${TITLE}</h1>`)) {
    out.push(`${WorkerH5Render}：扫码页标题不是「${TITLE}」`)
  }
  if (!h5.includes(`<h1 class="wh5-title">${LOGIN_TITLE}</h1>`)) {
    out.push(`${WorkerH5Render}：登录页标题不是「${LOGIN_TITLE}」`)
  }
  for (const notice of [
    DONE_NOTICE,
    `${DONE_NOTICE} · 待报工序：`,
    `${DONE_NOTICE} · 请在屏上选接下来要报的工序`,
    `${DONE_NOTICE} · 本单工序都报完了`,
    `${DONE_NOTICE} · 本套工序都报完了`,
    // issue #7845：扫码即自动记账 ⇒ 同一四段的「已自动报工」变体也必须逐字在（自动/手动两条路都要给结论）
    AUTO_DONE_NOTICE,
    `${AUTO_DONE_NOTICE} · 待报工序：`,
    `${AUTO_DONE_NOTICE} · 请在屏上选接下来要报的工序`,
    `${AUTO_DONE_NOTICE} · 本单工序都报完了`,
    `${AUTO_DONE_NOTICE} · 本套工序都报完了`,
  ]) {
    if (!h5.includes(notice)) out.push(`${WorkerH5Render}：回执缺「${notice}」（旧口径回流？）`)
  }
  // 机台页同一句回执（工人可见面）：本套做满时说的是「本套工序都已报工」
  if (!machine.includes('本套工序都已报工')) {
    out.push(`${WorkerH5Machine}：本套做满的回执不是「本套工序都已报工」（旧口径回流？）`)
  }
  // 旧措辞零命中（**剥注释**：沿革留痕不算）。白名单已于 2026-10-14 第二刀**整体收掉**
  // ⇒ 全量代码面逐行扫：`领活` / `领走` / `领完了` / `待领` / `已领` 一个都不许留在可见文案里
  //（形态由「摘白名单再扫」升级为「直接扫」—— 判据强度只增不减）。
  for (const [rel, source] of [
    [WorkerH5Render, h5],
    [WorkerH5Machine, machine],
  ] as const) {
    for (const { no, line } of nonCommentLines(source)) {
      if (BANNED.some((term) => line.includes(term))) {
        out.push(`${rel}:${no} 可见文案仍是旧口径：${line}`)
      }
    }
  }
  return out
}

describe('工人端「扫码报工」文案（H5 单面，issue #6868；2026-10-14 由跨面守卫收缩）', () => {
  it('🔴 H5 的可见文案逐字达标（扫码页标题 / 副标题 / 登录页标题 / 报工回执 / 机台页回执）', () => {
    const violations = copyViolations(read(WorkerH5Render), read(WorkerH5Machine))
    // 复算：`cd frontend/bmini-app && npx jest tests/worker-scan-report-copy-same-source.test.ts`
    expect(violations).toEqual([])
  })

  // ── 判据 ③：注入式红证（判别力下界）─────────────────────────────────────

  it('③ 注入「H5 标题改回旧串」⇒ 必红（标题 + 旧口径两处同时报出）', () => {
    const h5 = read(WorkerH5Render)
    // ⚠️ 必须钉**标题那一处**：裸 `replace(TITLE, …)` 会先命中**注释**里的同名字样
    //（`render.mjs` 的 #4967 沿革逐字写着「先扫码报工后再真实进行生产」）⇒ 注入变成空跑（实测踩到）。
    const mutated = h5.replace(
      `<h1 class="wh5-title">${TITLE}</h1>`,
      '<h1 class="wh5-title">扫码领活</h1>',
    )
    expect(mutated).not.toBe(h5) // 注入真生效（内容级，不靠 mtime/size）
    const violations = copyViolations(mutated, read(WorkerH5Machine))
    // 把 H5 标题改回旧串却没被判红 ⇒ 判据是空断言
    expect(violations.length).toBeGreaterThanOrEqual(2)
    expect(violations.join('\n')).toContain('扫码报工') // 具名到期望串
    expect(violations.join('\n')).toContain('领活') // 具名到旧口径
  })

  it('③ 之二 扫码副标题回退 / 锚点丢失 ⇒ 判红（新 H5 走 scanGuideCopy 分流；旧 H5 过渡期走非空锚点）', () => {
    const h5 = read(WorkerH5Render)
    const machine = read(WorkerH5Machine)
    if (h5.includes('function scanGuideCopy(')) {
      // 新 copy（PR #10606）：把共同尾句换回旧承诺 ⇒ 既缺尾句、旧承诺又回到代码面
      const mutated = h5.split(SCAN_GUIDE_SUFFIX).join(`扫到就自动报工，不用再点按钮。`)
      expect(mutated).not.toBe(h5)
      const violations = copyViolations(mutated, machine)
      expect(violations.length).toBeGreaterThanOrEqual(1)
      expect(violations.join('\n')).toContain('缺共同尾句')
      expect(violations.join('\n')).toContain('旧承诺')
      // 去掉终端壳分支 ⇒ 环境分流缺失判红
      const noShell = h5.split(SCAN_GUIDE_SHELL).join('用水洗唛扫一次')
      expect(copyViolations(noShell, machine).join('\n')).toContain('终端壳文案')
      // 对照：真语料不报扫码指引问题
      expect(scanGuideViolations(h5)).toEqual([])
    } else {
      // ⚠️ 必须限定在 scanView 之后（loginView 里也有一个 wh5-sub，先匹配会打偏）
      const scanAt = h5.indexOf('function scanView(')
      const at = h5.indexOf('<p class="wh5-sub">', scanAt)
      const end = h5.indexOf('</p>', at)
      if (at < 0 || end < 0) throw new Error('scanView 副标题锚点不存在（本红证会空跑）')
      const mutated = h5.slice(0, at) + '<p class="wh5-sub"></p>' + h5.slice(end + '</p>'.length)
      expect(mutated).not.toBe(h5)
      const violations = copyViolations(mutated, machine)
      expect(violations.join('\n')).toContain('副标题为空')
      expect(scanGuideViolations(h5)).toEqual([])
    }
  })

  it('③ 之二·判别力自证（新 copy 分支）：手机 / 终端 / 尾句 / 旧承诺回代码面 ⇒ 各自判红', () => {
    const valid = [
      'function scanGuideCopy(state) {',
      '  const shell = terminalCapabilities(state).state !== CAP_STATE_ABSENT',
      `  const how = shell ? '${SCAN_GUIDE_SHELL}' : '${SCAN_GUIDE_PHONE}'`,
      `  return \`\${how} ${SCAN_GUIDE_SUFFIX}\``,
      '}',
      'function scanView(state) {',
      '  return `<p class="wh5-sub">${esc(scanGuideCopy(state))}</p>`',
      '}',
    ].join('\n')
    expect(scanGuideViolations(valid)).toEqual([])
    expect(scanGuideViolations(valid + "\nconst old = '" + OLD_SCAN_OVERCLAIM + "'").join('\n')).toContain('旧承诺')
    expect(scanGuideViolations(valid.split(SCAN_GUIDE_PHONE).join('扫码')).join('\n')).toContain('手机浏览器文案')
    expect(scanGuideViolations(valid.split(SCAN_GUIDE_SHELL).join('扫码').split('terminalCapabilities(').join('x(')).join('\n')).toContain('终端壳文案')
    expect(scanGuideViolations(valid.split('terminalCapabilities(').join('x(')).join('\n')).toContain('环境分流')
    // 注释里的旧承诺不算代码面（允许留痕）
    expect(scanGuideViolations(valid + '\n// ' + OLD_SCAN_OVERCLAIM)).toEqual([])
    // 旧 H5 分支：空副标题 / 锚点消失 ⇒ 判红
    const legacy = 'function scanView(state) {\n  return `<p class="wh5-sub">用水洗唛上的二维码扫一次</p>`\n}'
    expect(scanGuideViolations(legacy)).toEqual([])
    expect(scanGuideViolations(legacy.replace('用水洗唛上的二维码扫一次', '')).join('\n')).toContain('副标题为空')
    expect(scanGuideViolations('function scanView(state) {}').join('\n')).toContain('锚点消失')
  })

  it('③ 之三 改回登录页标题 `工人领活` ⇒ 判红', () => {
    const h5 = read(WorkerH5Render)
    const mutated = h5.replace(`>${LOGIN_TITLE}</h1>`, '>工人领活</h1>')
    expect(mutated).not.toBe(h5) // 注入真生效（内容级）
    expect(copyViolations(mutated, read(WorkerH5Machine)).join('\n')).toContain('登录页标题')
  })

  it('③ 之四 本刀新清的四个词（按钮 / 回执句尾 / 无工序说明 / 状态列）任一处改回 ⇒ 判红', () => {
    const h5 = read(WorkerH5Render)
    // 逐条**:与 render.mjs 里的可见字面量逐字对应**（改回旧词 ⇒ 红，且红在**这一条**上）
    const injections: readonly [string, string, string][] = [
      // [标签, 新词（应存在 —— 空跑自证）, 旧词（注入后必须被判红）]
      ['一屏大按钮', '>报 工</button>', '>开 工</button>'],
      ['回执句尾（本套）', '本套工序都报完了', '本套工序都领完了'],
      ['回执句尾（本单）', '本单工序都报完了', '本单工序都领完了'],
      ['无工序说明', '这道工序还没确定，先找车间主管确认由谁做（现在不会记账）', '本部位推断不出待领工序'],
      ['明细状态列', "'已报工' : '待报工'", "'已领' : '待领'"],
    ]
    for (const [label, now, old] of injections) {
      // 空跑自证：新词不在源里 ⇒ 本注入无判别力（必须先红），不许静默通过
      expect(h5).toContain(now)
      const mutated = h5.replace(now, old)
      expect(mutated).not.toBe(h5) // 注入真生效（内容级）
      const violations = copyViolations(mutated, read(WorkerH5Machine), [[label, old]])
      expect(violations.join('\n')).toContain(old) // 具名到旧口径
    }
  })

  // ── 判据 ④：注释面允许保留历史沿革（正面对照）────────────────────────────

  it('④ 注释面保留历史沿革（不逼人删留痕）', () => {
    const h5 = read(WorkerH5Render)
    // #4967 的语义裁定记录必须还在；沿革里的「领活」按仓库惯例保留
    expect(h5).toContain('issue #4967')
    expect(h5).toContain('领活')
    // 但代码面不得有旧口径
    expect(nonCommentLines(h5).some(({ line }) => line.includes('领活'))).toBe(false)
  })
})
