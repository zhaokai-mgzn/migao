import {
  BarChart3,
  Banknote,
  Bell,
  BookOpen,
  ClipboardCheck,
  Wrench,
  ClipboardList,
  Coins,
  Factory,
  Handshake,
  ShoppingBag,
  Headphones,
  History,
  Layers,
  LifeBuoy,
  Package,
  PackageMinus,
  PackageOpen,
  Recycle,
  ScanLine,
  Ruler,
  ScrollText,
  Settings,
  ShieldCheck,
  Tags,
  TrendingDown,
  Truck,
  UserCircle,
  Users,
  FileText,
  type LucideIcon,
} from 'lucide-react'

/**
 * 官网「能力地图」单一源（issue #6291）。
 *
 * 为什么单独成模块：首页与「产品与服务」页都要展示这套能力域，
 * 两处各写一份必然漂移（官网文案与现实脱节的病根）。
 *
 * 真值源 = `frontend/admin-web/src/config/menu.ts`（侧边栏单一源：**8 组 24 项 + 4 个一级独立项**）
 * ⇒ **本文件只做「分组展示」的排版，不新增、不改写任何菜单名**。
 * 改菜单请改 `config/menu.ts`，再回来同步这里的分组顺序。
 *
 * 菜单 IA 重排（用户裁定）：旧「交易管理」+「基础资料」合并为「订单/商品」、新增「财务」、
 * 「质量」正名「质量管理」、「仓储与物料」正名「仓储/物料」、入库单由供应链移入仓储/物料、
 * 供应商移入供应链。组名 / 组顺序 / 成员逐字跟菜单走。
 */

export interface CapabilityItem {
  /** 与 `config/menu.ts` 逐字一致的菜单名 */
  name: string
  /** 一句话说清它解决什么 —— 只写代码里能看到的形态，不写能力之外的承诺 */
  detail: string
  icon: LucideIcon
}

export interface CapabilityDomain {
  key: string
  /** 分组名，与 `config/menu.ts` 的 `menuGroups[].name` 逐字一致 */
  name: string
  summary: string
  items: CapabilityItem[]
}

export const capabilityDomains: CapabilityDomain[] = [
  {
    key: 'customer-service',
    name: '客户服务',
    summary: '顾客从咨询到售后的全流程管理。',
    items: [
      {
        name: '在线接待',
        detail: '人工坐席工作台：会话列表（待接待 / 接待中 / 已结束 / 已转接）+ 对话区 + 回复。',
        icon: Headphones,
      },
      {
        name: '售后工单',
        detail: '退货 / 换货 / 维修 / 退款 / 投诉 / 其他六类，含优先级与超时工单下钻。',
        icon: LifeBuoy,
      },
      {
        name: '知识库',
        detail: '知识卡片有草稿 / 待审核 / 已发布 / 已归档四态，只有已发布的卡片会被 AI 检索到。商家对 AI 的纠正会被记为候选口径，需审核通过后才生效；AI 不会自行改价格、权限或业务口径。',
        icon: BookOpen,
      },
    ],
  },
  {
    key: 'orders-products',
    name: '订单/商品',
    summary: '从商品与价格配置到订单成交的开单链路。',
    items: [
      {
        name: '订单管理',
        detail: '按订单号 / 收货人 / 下单时间 / 商品编码 / 是否含加工多维检索，支持备注、关闭与发货；新建订单可拍照识别手写单 / 聊天截图并预填客户与尺寸（只预填，提交前可核对）。微信客服里的 AI 可以代顾客建单，但需企业先开闸（默认关闭，可在生产设置开启）；未开闸一律转人工，不建单（开闸后不设金额上限）。',
        icon: ClipboardList,
      },
      {
        name: '商品管理',
        detail:
          '状态四态（出售中 / 已下架 / 审核中 / 草稿）、多规格 SKU、Excel 批量导入导出与商品分类树；新建商品可拍照识别色卡 / 布料信息并预填（只预填，提交前可核对）。',
        icon: Package,
      },
      {
        // issue #7375：价格本更靠前 —— 它是「开单前先定价」的前置配置，不是售后动作。
        name: '价格本',
        detail:
          '商品对客户、等级、数量各自可以有价：协议价优先于等级价，等级价优先于阶梯价；价格必须大于 0，低于成本的改价要先走审批。',
        icon: Tags,
      },
      {
        name: '客户列表',
        detail: '客户档案、来源渠道、VIP 等级与标签；手机号默认脱敏展示。',
        icon: UserCircle,
      },
    ],
  },
  {
    key: 'production-center',
    name: '生产管理',
    summary: '布艺行业纵深环节：作业单与工序派工。',
    items: [
      {
        name: '作业单',
        detail: '作业单列表 + 每单工序进度 + 计件合计；作业单的唯一入口（加工单 / 出库作业单两型）。',
        icon: ClipboardCheck,
      },
      {
        name: '批量派单',
        detail: '加急插队区 + 按物料分组成批派单（勾选 → 预览 → 一键派），超时未派告警。',
        icon: Factory,
      },
    ],
  },
  {
    key: 'quality',
    name: '质量管理',
    summary: '成品检验、返工与报废的判定与记录。',
    items: [
      {
        name: '质检记录',
        detail:
          '待检成品帘清单（未检 / 合格 / 返工 / 报废）+ 三态判定录入与质检流水；作业单明细内也能直接判定，不合格必须写原因。',
        icon: ClipboardCheck,
      },
      {
        name: '返工单',
        detail:
          '售后判定要返工的活在这里开返工单并跟到完工；完工后售后状态才跟着推进，同一售后单同时只能有未完结返工单。',
        icon: Wrench,
      },
    ],
  },
  {
    key: 'inventory-center',
    name: '仓储/物料',
    summary: '按布料的真实形态记账：单据、批次、缸号与余料。',
    items: [
      {
        name: '入库单',
        detail:
          '草稿不动库存；过账自动生成批次号、增加库存并按移动加权平均记成本；期初建账支持 Excel 批量导入并逐行给出校验报告。',
        icon: PackageOpen,
      },
      {
        name: '盘点单',
        detail:
          '按仓出盘点任务，逐批次录实盘并自动算差异；有差异要先走「盘点差异」审批，完成时按差异调批次数量（不动成本）。',
        icon: ScanLine,
      },
      {
        name: '出库单',
        detail:
          '与入库单对称的出口单据：布料出库建单即扣库存并落台账，成品随发货自动出库；单据里带成品仓仓位号，货在哪一位一眼可查。',
        icon: PackageMinus,
      },
      {
        name: '发货单',
        detail: '全量发货单（单号 / 订单 / 客户 / 来源 / 发货人 / 实发），支持按真实尺寸 A4 补打。',
        icon: Truck,
      },
      {
        name: '库存明细',
        detail:
          '逐笔列出 SKU 级库存变更（变动前 → 变动后），按时间 / 货号 / 原因 / 单据号 / 操作人成行，想查库存为什么变，顺着它往下看。',
        icon: ScrollText,
      },
      {
        name: '余料台账',
        detail:
          '余料尺寸 / 面积 / 来源订单 / 批次 / 缸号 / 状态，含回收记账、报废留痕与小件优先匹配。',
        icon: Recycle,
      },
      {
        name: '省料分析',
        detail: '逐单比对公式米数与排料米数、按批次看余量分档、按单位产出看面料消耗。',
        icon: TrendingDown,
      },
    ],
  },
  {
    key: 'finance-center',
    name: '财务',
    summary: '对客户收款与对工人计件的财务核算。',
    items: [
      {
        name: '财务对账',
        detail: '资金流水、收支汇总、应收对账三张账；默认本期为自然月。',
        icon: Banknote,
      },
      {
        name: '计件工资',
        detail: '按人 / 工序 / 部位 / 套四档下钻；返工与报废不计件，系统会自动排除。',
        icon: Coins,
      },
    ],
  },
  {
    key: 'supply-chain',
    name: '供应链',
    summary: '采购、到货与供应商账期的统一管理。',
    items: [
      {
        name: '采购单',
        detail:
          '采购登记、分次到货、关闭都在同一处：采购单下可分几次收货，已收和未收按收货记录实时算；到不齐或断货就关闭并写原因，单据不删除、原因留着备查。',
        icon: ShoppingBag,
      },
      {
        name: '供应商',
        detail:
          '谁在供货、账期几天、停没停：名称 / 联系人 / 电话 / 账期（未设置、现结、N 天）/ 在用或停用，一处维护。',
        icon: Handshake,
      },
    ],
  },
  {
    key: 'org-center',
    name: '组织管理',
    summary: '菜单权限与岗位配置。',
    items: [
      {
        name: '员工管理',
        detail: '岗位分配、菜单权限逐人勾选、员工登录账号与初始密码、工人档案。',
        icon: Users,
      },
      {
        name: '岗位权限',
        detail: '岗位（角色）与权限树维护；权限分组的树就是侧边栏菜单本身，两处不会漂移。',
        icon: ShieldCheck,
      },
      {
        name: '操作日志',
        detail: '查谁在何时对哪个菜单的哪个功能做了什么操作（时间 / 操作人 / 动作 / 结果 / 操作详情 / IP），只展示业务看得懂的记录。',
        icon: History,
      },
      {
        name: '企业资料',
        detail: '企业名称、企业编码、Logo、单据抬头与收款码：一处维护，后台与打印单据同源。',
        icon: FileText,
      },
    ],
  },
]

/** 不在 8 组内的独立入口（`config/menu.ts` 的最前席位 / 尾席位 / 尾部项） */
export const standaloneEntries: CapabilityItem[] = [
  {
    // issue #8852：原「经营概览」+「报表中心」合并为一页「经营报表」（查看 → 分析 → 管理）。
    // 口径必须与后台一致：「没有数据」显示留空/「—」，不写成 0。
    name: '经营报表',
    detail:
      '订单量、销售额、环比与待处理事项一屏可见；下方按趋势、利润、库存、业绩、质量成本、账龄展开分析，再落到订单明细；合计与明细可复算，没有数据时留空而不显示 0，算不出的成本明确标「未知」。',
    icon: BarChart3,
  },
  {
    // 🔴 issue #6580：本席位原为「参数总览」—— 该一级项已撤掉（内容回到 `/settings`
    // 页内的配置域），改由**由组织管理组升为一级项**的「生产设置」占位（原名「企业基础信息」）。
    // ⚠️ 本文件属「官网源码」⇒ 不得写无出处的年份/时间陈述（`corporate-home.test.tsx` 会判红），
    // 故此处只引 issue 号、不写日期。
    // 官网必须与后台菜单同源：名称、数量、归属三处都随 `config/menu.ts` 走（漏讲/多讲 ⇒ 判据红）。
    name: '生产设置',
    detail:
      '把商家可配的生产项集中到一处：AI 客服名称与欢迎语、通知设置，以及生产配置（加工项与分类、加工费组合定价、工序库与工艺路线）与算料口径；顶部按依赖顺序排出配置主线，直接说清还缺哪项、该去哪页配。管理员可在「组织管理」下的「企业资料」维护企业信息与收款码、在「操作日志」查谁在何时改了什么，并在「AI 记忆」里按顾客查看/删除 AI 记住的偏好（默认开启，可整体关闭；删除同样留痕，记忆只在本企业内使用、不跨租户）。',
    icon: Settings,
  },
  {
    name: '通知中心',
    detail: '站内信 / 短信 / 微信 / 邮件四渠道标签，未读已读与详情代办。',
    icon: Bell,
  },
]

/** 行业纵深：通用客服做不了、而布艺生意天天要面对的四件事（首页与产品页共用） */
export const industryDepth = [
  {
    icon: Ruler,
    title: '算料与报价',
    description:
      '按尺寸与工艺计算用料并给出估算价；成交单价严格取商品库权威价，不采用模型输出的价格。',
  },
  {
    icon: Layers,
    title: '多规格 SKU',
    description: '颜色 × 售卖方式 × 门幅的 SKU 矩阵，配加工项与加工费组合，规格复杂度由系统承载，无需客服记忆。',
  },
  {
    icon: Coins,
    title: '工序与计件',
    description:
      '裁床 / 车位 / 后整的工序库与工艺路线；报工记录合格、返工、报废，计件工资按人 / 工序 / 部位 / 套四档下钻。',
  },
  {
    icon: Recycle,
    title: '批次与余料',
    description:
      '入库按批次与缸号记账，余料台账记尺寸、来源订单与状态；省料分析比对公式米数与排料米数。',
  },
]

/** 菜单项总数（8 组 + 4 个独立入口），由上面的数据算出来，不写死 */
export const menuItemCount =
  capabilityDomains.reduce((sum, d) => sum + d.items.length, 0) + standaloneEntries.length
