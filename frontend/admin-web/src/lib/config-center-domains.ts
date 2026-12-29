/**
 * 「企业基础设置 = 配置目录」的**域目录单一真值模块**（issue #6580 → 2026-12-28 改版 issue #10749；
 * 设计真值源 = `docs/design/enterprise-settings-redesign.md`）。
 *
 * ## 它是什么
 *
 * `/settings` 首页的分组与域入口、每个域子页的标题/说明/关键词、职责与权限码，
 * **只在这里定义**（页面不写死任何域名字面量 —— 否则「少了一个域」「key 被改名」不会有东西变红）。
 *
 * ## 形态（issue #10749）
 *
 * - **必配**（`CONFIG_GROUPS`）：三个任务组（报价规则 / 生产规则 / 省料规则），
 *   顺序 = 一笔单「钱 → 活 → 料」的因果链，也是主线步骤的顺序（`MAINLINE_STEPS` 必须与之一致）；
 *   组内域按依赖顺序排列。
 * - **选配**（`group: null` 的域）：门店资料 / 收款与经营 / AI 客服 / 通知 —— 不计入配置完成度，
 *   首页各自一张卡片，标「选配」。
 * - 每个域必须有 `summary`（这是什么）、`impact`（改它会怎样）、`keywords`（搜索可命中）。
 * - 一个域 = 一个商家任务；「一个开关」不单独立域（例如系统通知开关仍随通知设置域保留，
 *   但收款码/批量派单/经营简报从「企业信息」拆出成「收款与经营」域）。
 *
 * ## 🔴 本模块不判任何口径（同 `config-readiness.ts` 的纪律）
 *
 * 这里只有「有哪些域、它们叫什么、归哪组、打开它要哪个码、搜什么能命中」。
 * **「还缺什么 / 下一步」的判据一律不在这里** —— 那是 `@/lib/config-readiness` 的 `judge*` 系列。
 */
export interface ConfigGroup {
  key: string
  /** 组名（人话） */
  label: string
  /** 这一组回答的问题（一句话） */
  question: string
}

/** 一个配置域（域子页的选取单位；`group === null` ⇒ 选配）。 */
export interface ConfigDomain {
  /** 稳定键（**逐字**用于 `?domain=` / `#domain-<key>` / `config-domain-panel-<key>`） */
  key: string
  /** 域的人话名 */
  label: string
  /** 所属必配组；`null` = 选配（不进入配置主线/完成度） */
  group: string | null
  /** 这个域管什么（一句话 —— 域页标题下的「这是什么」，首页卡片副标题） */
  summary: string
  /** 改它会怎样（域页页头的「改它会怎样」；必须具体到业务后果） */
  impact: string
  /** 搜索关键词（首页「想改什么？」用；覆盖商家会用的叫法） */
  keywords: readonly string[]
  /**
   * 打开本域所需的读码 —— 域级「看得见 ⇒ 打得开」。
   * 不持该码 ⇒ **不渲染、不进入首页、也不发它的请求**。
   */
  requiredCode: string
  /** 本域对应**配置主线**里的哪些步（空数组 = 主线今天没有覆盖本域，不编状态） */
  mainlineSteps: readonly string[]
}

/**
 * 必配三组（**顺序即首页顺序，也是 `MAINLINE_STEPS` 的顺序**）：
 * 先定这一单收多少钱（报价），再定车间怎么干活（生产），最后定裁下来的料怎么不浪费（余料）。
 */
export const CONFIG_GROUPS: readonly ConfigGroup[] = [
  { key: 'quote', label: '报价规则', question: '这一单收多少钱' },
  { key: 'production', label: '生产规则', question: '这一单在车间怎么走' },
  { key: 'material', label: '省料规则', question: '裁下来的料怎么不浪费' },
]

/** 物流取号设置域的**临时隐藏开关**（issue #9573；后端 `WAYBILL_FEATURE_ENABLED` 默认 false）。 */
export const WAYBILL_DOMAIN_ENABLED = false

export type ConfigDomainKey =
  | 'calc'
  | 'processing-items'
  | 'fee-combinations'
  | 'special-options'
  | 'operation-prices'
  | 'craft-route'
  | 'cutting-height'
  | 'remnant-sizes'
  | 'logistics'
  | 'enterprise'
  | 'business'
  | 'ai'
  | 'notifications'

/**
 * 十三个域（**顺序即首页组内顺序**）：必配在前（按组），选配在后。
 *
 * ⚠️ 2026-12-28（issue #10749）：原「企业信息」（`enterprise`）拆成两个域 ——
 * `enterprise`（企业资料：名称 / 编码 / Logo / 单据抬头）与新增 `business`（收款与经营：收款码 /
 * 批量派单 / 经营简报）。旧 `?domain=enterprise` 仍有效（落到企业资料，URL 契约不变）。
 */
export const CONFIG_DOMAINS: readonly ConfigDomain[] = [
  {
    key: 'calc',
    label: '算料口径',
    group: 'quote',
    summary: '每片帘子用多少布、留多少余地',
    impact: '每一项都直接改米数，也就是改报价',
    keywords: ['算料', '用布量', '米数', '公式', '余量', '褶倍', '档位', '拼色'],
    requiredCode: 'production:view',
    mainlineSteps: ['calc'],
  },
  {
    key: 'processing-items',
    label: '加工项与特殊选项',
    group: 'quote',
    summary: '下单可选的加工项 / 特殊选项及其算料、收费规则',
    impact: '顾客下单时能选到的加工项，就是这里启用的那些',
    keywords: ['加工项', '加工分类', '分类', '打孔', '花边', '拼接', '特殊选项', '自动规则'],
    requiredCode: 'production:view',
    mainlineSteps: ['processing-items'],
  },
  {
    key: 'fee-combinations',
    label: '加工费组合',
    group: 'quote',
    summary: '什么特征组合收什么价',
    impact: '组合命中不到，那一行就收不到价',
    keywords: ['加工费', '组合', '加工费组合', '单价', '定价', '未定价'],
    requiredCode: 'production:view',
    mainlineSteps: ['fee-combinations'],
  },
  {
    key: 'special-options',
    label: '特殊选项',
    group: 'quote',
    summary: '客户下单能加选的选项：对客价、是否可选、专属水洗唛',
    impact: '改对客价会直接改顾客看到的价格；停用后顾客不能再选',
    keywords: ['特殊选项', '对客价', '加选', '水洗唛', '自动加工费'],
    requiredCode: 'production:view',
    mainlineSteps: [],
  },
  {
    key: 'operation-prices',
    label: '工序单价',
    group: 'production',
    summary: '车间要做哪些活、每道活多少钱（给工人的计件单价）',
    impact: '缺工序或没定价，报工就算不出工资',
    keywords: ['工序', '工序库', '计件', '单价', '工价', '工资', '工人'],
    requiredCode: 'production:view',
    mainlineSteps: ['operations'],
  },
  {
    key: 'craft-route',
    label: '工艺路线',
    group: 'production',
    summary: '订单按哪条路线走；没匹配到的走默认路线',
    impact: '缺基础路线或默认路线，对应订单派不出去',
    keywords: ['工艺路线', '路线', '默认路线', '适用条件', '工序路线'],
    requiredCode: 'production:view',
    mainlineSteps: ['routings', 'default-route'],
  },
  {
    key: 'cutting-height',
    label: '裁高配置',
    group: 'production',
    summary: '裁剪高度怎么算：成品高加上命中的增量项（定型 / 打孔这类）',
    impact: '增量项或条件不对，裁出来的高度就会跟着错',
    keywords: ['裁高', '裁剪高度', '增高', '增量项', '定型', '打孔'],
    requiredCode: 'production:view',
    mainlineSteps: [],
  },
  {
    key: 'logistics',
    label: '物流取号',
    group: 'production',
    summary: '发货默认走哪家承运商；没配就一律手填单号（取号不等于发货）',
    impact: '改默认承运商会影响下一次取号用的账号与模板',
    keywords: ['物流', '取号', '承运商', '快递', '运单'],
    requiredCode: 'system:manage',
    mainlineSteps: [],
  },
  {
    key: 'remnant-sizes',
    label: '余料尺寸',
    group: 'material',
    summary: '做一个小件需要多大一块布',
    impact: '填了才启用该小件的余料匹配建议',
    keywords: ['余料', '小件', '尺寸', '省料', '抱枕', '搭巾'],
    requiredCode: 'processing:manage',
    mainlineSteps: ['remnant-sizes'],
  },
  {
    key: 'enterprise',
    label: '企业资料',
    group: null,
    summary: '企业名称、企业编码、Logo 与单据抬头',
    impact: '企业名称与 Logo 会展示在后台侧边栏与打印单据上；改企业编码会影响全员登录',
    keywords: ['企业名称', '公司名称', '企业编码', 'Logo', '单据抬头', '抬头', '企业信息'],
    requiredCode: 'system:manage',
    mainlineSteps: [],
  },
  {
    key: 'business',
    label: '收款与经营',
    group: null,
    summary: '收款码、批量派单与智能每日经营简报',
    impact: '收款码会印在报价单上；批量派单改变订单下发方式；简报开关决定每日经营结论是否生成',
    keywords: ['收款码', '微信收款', '支付宝', '批量派单', '派单', '经营简报', '简报'],
    requiredCode: 'system:manage',
    mainlineSteps: [],
  },
  {
    key: 'ai',
    label: 'AI 客服',
    group: null,
    summary: 'AI 客服名称、欢迎语与 C 端 AI 自动下单',
    impact: '欢迎语在顾客进入微信客服会话时自动发送；自动下单决定 AI 能否直接建单',
    keywords: ['AI 客服', '客服名称', '欢迎语', '自动下单', '智能客服'],
    requiredCode: 'system:manage',
    mainlineSteps: [],
  },
  {
    key: 'notifications',
    label: '通知设置',
    group: null,
    summary: '订单、客服等重要事件的站内通知总开关',
    impact: '关闭后不再产生新的站内通知（历史通知保留）',
    keywords: ['通知', '站内通知', '通知开关'],
    requiredCode: 'system:manage',
    mainlineSteps: [],
  },
]

/**
 * 旧域 key → 现域 key（**URL 契约的兼容层**）。
 * `?domain=` 是可分享 / 可收藏 / 可被通知与文档引用的地址 —— 旧链接**不许落到空白**。
 */
export const LEGACY_DOMAIN_ALIASES: Readonly<Record<string, string>> = {
  // v1 的「加工项与加工费」（一个域两件事）⇒ 落到「加工项与分类」（另一半在「加工费组合」域）
  'processing-fee': 'processing-items',
}

/** 把 URL 里的 `?domain=` 解析成**现役**域（先查现役 key，再查兼容别名）；找不到 ⇒ `undefined`。 */
export function resolveDomainKey(key: string | null | undefined): string | undefined {
  if (!key) return undefined
  if (CONFIG_DOMAINS.some((d) => d.key === key)) return key
  return LEGACY_DOMAIN_ALIASES[key]
}

/** 按 key 取域（找不到 ⇒ `undefined`；调用方负责兜底，**不在这里编一个默认域**）。 */
export function findDomain(key: string | null | undefined): ConfigDomain | undefined {
  return CONFIG_DOMAINS.find((d) => d.key === key)
}

/** 本域覆盖的主线步骤 key（空数组 = 主线没覆盖它 ⇒ 页面不显示三态）。 */
export function mainlineStepsOfDomain(domain: ConfigDomain): readonly string[] {
  return domain.mainlineSteps
}

/** 某必配组里的域（顺序即 {@link CONFIG_DOMAINS} 的顺序）。 */
export function domainsOfGroup(groupKey: string): ConfigDomain[] {
  return CONFIG_DOMAINS.filter((d) => d.group === groupKey)
}

/** 选配域（`group === null`；首页各自一张卡片，不计入配置完成度）。 */
export function optionalDomains(): ConfigDomain[] {
  return CONFIG_DOMAINS.filter((d) => d.group === null)
}

/** 按 key 取必配组（找不到 ⇒ `undefined`）。 */
export function findGroup(groupKey: string | null | undefined): ConfigGroup | undefined {
  return CONFIG_GROUPS.find((g) => g.key === groupKey)
}

/**
 * 主线步骤 key → **承载它的域**（{@link ConfigDomain.mainlineSteps} 的反查）。
 * 找不到 ⇒ `undefined`（调用方按「跨页链接」兜底，**不编一个域**）。
 */
export function domainOfMainlineStep(stepKey: string): ConfigDomain | undefined {
  return CONFIG_DOMAINS.find((d) => d.mainlineSteps.includes(stepKey))
}

/** 域的 **URL 深链**（`/settings?domain=<key>`）—— 跨页指路的**单一口径**。 */
export function domainHref(key: string): string {
  return `/settings?domain=${key}`
}

/**
 * 首页搜索：按「想改什么」匹配域。
 * 命中口径 = 查询串（去空白、小写）出现在 名称 / 说明 / key / 任一关键词 / 所属组名 里；
 * 空查询 ⇒ 返回全部（首页照常显示分组）。
 */
export function searchDomains(query: string): ConfigDomain[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...CONFIG_DOMAINS]
  return CONFIG_DOMAINS.filter((d) => {
    const groupLabel = findGroup(d.group)?.label ?? ''
    const haystack = [d.label, d.summary, d.key, groupLabel, ...d.keywords]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}
