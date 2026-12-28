/**
 * 操作日志的业务化文案（issue #10561）。
 *
 * 背景：审计表的 `resourceType` / `action` 是机器枚举（`order` / `confirm_payment`），
 * `resourceName` 在切面写入时是 Controller 方法签名（`OrderController.confirmPayment(..)`）。
 * 这些内部标识直接上屏会让业务员工看不懂。本模块只做一件事：把一条审计记录翻译成
 * 「谁 对 哪个菜单 的 哪个功能模块 做了什么动作」的中文句子；**未知枚举绝不回显原始代码**。
 *
 * 判据 = `tests/unit/lib/audit-text.test.ts`。
 */
import type { AuditLogEntry } from '@/types'

export interface AuditModule {
  /** 一级菜单名（与侧边栏 `menu.ts` / 面包屑同字） */
  menu: string
  /** 二级菜单或功能模块名（业务员工能认出的叫法） */
  module: string
}

/** 资源类型 → 菜单 / 功能模块。未收录类型由 `auditModuleOf` 兜底为业务话术（不回显代码）。 */
export const AUDIT_MODULE_MAP: Record<string, AuditModule> = {
  order: { menu: '订单/商品', module: '订单管理' },
  product: { menu: '订单/商品', module: '商品管理' },
  pricing: { menu: '订单/商品', module: '价格本' },
  customer: { menu: '订单/商品', module: '客户列表' },
  production: { menu: '生产管理', module: '作业单' },
  piecework_settlement: { menu: '财务', module: '计件工资' },
  finance: { menu: '财务', module: '财务对账' },
  supplier_payment: { menu: '供应链', module: '供应商（付款登记）' },
  inbound_label: { menu: '仓储/物料', module: '入库单（标签打印）' },
  waybill: { menu: '仓储/物料', module: '发货单（物流）' },
  employee: { menu: '组织管理', module: '员工管理' },
  worker: { menu: '组织管理', module: '员工管理（工人档案）' },
  role: { menu: '组织管理', module: '岗位权限' },
  knowledge: { menu: '客户服务', module: '知识库' },
  playbook: { menu: '客户服务', module: '知识库（口径）' },
  agent_session: { menu: '客户服务', module: '在线接待' },
  settings: { menu: '企业基础设置', module: '系统设置' },
  briefing_config: { menu: '企业基础设置', module: '智能每日经营简报' },
  kf_channel: { menu: '企业基础设置', module: '微信客服接入' },
  print_fields: { menu: '企业基础设置', module: '打印单据字段' },
  doc_header: { menu: '企业基础设置', module: '单据抬头' },
  user_memory: { menu: '企业基础设置', module: 'AI 记忆' },
  file: { menu: '企业基础设置', module: '文件管理' },
  agent_tool: { menu: '生意管家', module: 'AI 助手' },
  auth: { menu: '登录', module: '账号登录' },
}

/** 动作动词 → 业务动作名。未收录动作由 `auditActionLabel` 兜底为「业务操作」（不回显代码）。 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  activate: '启用口径卡',
  add_payment_identity: '添加收款账号',
  add_remark: '添加备注',
  add_tag: '添加客户标签',
  allocate_receipt: '分配收款',
  archive: '归档',
  assign_owner: '分配负责人',
  authorize: '授权',
  auto_match_statement: '自动匹配对账明细',
  batch_confirm_payment: '批量确认收款',
  batch_create: '批量创建',
  batch_delete: '批量删除',
  batch_off_shelf: '批量下架',
  batch_on_shelf: '批量上架',
  bind: '绑定渠道',
  cancel: '取消',
  confirm_payment: '确认收款',
  create: '新建',
  create_special_option: '新增特殊选项',
  create_tag: '新建客户标签',
  delete: '删除',
  delete_account: '删除物流账号',
  delete_image: '删除图片',
  delete_payment_identity: '删除收款账号',
  delete_special_option: '删除特殊选项',
  delete_tag: '删除客户标签',
  export: '导出',
  finalize_statement: '完成对账',
  generate: '生成结算单',
  ignore_statement: '忽略对账明细',
  import: '导入',
  import_statement: '导入对账单',
  instantiate: '下发作业单',
  login: '登录',
  login_failed: '登录失败',
  logout: '退出登录',
  manual_match_statement: '手动匹配对账明细',
  price_server_override: '系统改价',
  print: '打印',
  publish: '发布',
  recognize_statement: '识别对账单',
  refund: '退款',
  regenerate_qr_token: '重新生成二维码',
  remove_tag: '移除客户标签',
  report: '报工',
  reprice: '重新定价',
  reset_password: '重置密码',
  reset_pin: '重置取件密码',
  retire: '停用口径卡',
  revoke_authorization: '撤销授权',
  revoke_qr_token: '撤销二维码',
  rollback_repricing: '回退改价',
  send_image: '发送图片',
  ship: '发货',
  stop_production: '停止生产',
  toggle_status: '启用或停用',
  unmatch_statement: '取消对账匹配',
  update: '修改',
  update_ai_ordering_enabled: '修改 AI 下单开关',
  update_carrier_config: '修改物流承运商配置',
  update_content: '修改订单内容',
  update_credit: '修改客户信用额度',
  update_follow_status: '修改跟进状态',
  update_logistics: '修改物流信息',
  update_name: '修改姓名',
  update_operation: '修改工序',
  update_ordering_gates: '修改下单门槛',
  update_pages: '修改可见页面',
  update_position: '修改岗位',
  update_recommend: '修改推荐状态',
  update_special_option: '修改特殊选项',
  update_status: '修改状态',
  update_tag: '修改客户标签',
  update_urgency: '修改加急标记',
  upload: '上传',
  upload_batch: '批量上传',
  upload_image: '上传图片',
  upload_images: '上传多张图片',
  upsert_account: '保存物流账号',
  upsert_protocol: '保存协议价',
  upsert_tier: '保存阶梯价',
  upsert_vip_level: '保存等级价',
  verify_account: '验证收货账号',
  void: '关闭',
}

/** 操作人显示名：服务端解析的员工姓名 → 姓名 → 账号 → 「未知操作人」。不显示内部 ID 样式以外的机器标识。 */
export function auditActorName(item: Pick<AuditLogEntry, 'actorName' | 'userName' | 'userId'>): string {
  const resolved = (item.actorName || '').trim()
  if (resolved) return resolved
  const name = (item.userName || '').trim()
  if (name) return name
  const id = (item.userId || '').trim()
  if (id) return id
  return '未知操作人'
}

/** 动作的业务名（未知动作一律「业务操作」，绝不回显枚举值）。 */
export function auditActionLabel(item: Pick<AuditLogEntry, 'action'>): string {
  return AUDIT_ACTION_LABELS[item.action || ''] || '业务操作'
}

/** 资源类型 → 菜单 / 功能模块（未知类型兜底为通用业务话术）。 */
export function auditModuleOf(resourceType?: string): AuditModule {
  return AUDIT_MODULE_MAP[resourceType || ''] || { menu: '业务模块', module: '业务操作' }
}

/**
 * 操作详情的完整业务句子：
 * - 认证类：谁登录 / 谁退出 / 谁尝试登录未成功；
 * - AI 工具类：谁通过「生意管家」AI 助手执行了业务操作；
 * - 其余：谁 对「一级菜单」菜单下的「功能模块」执行了「动作」。
 *
 * 说明：`resourceName` 在切面写入时是方法签名、在人工审计里可能是单号/长文本 ⇒ 不直接拼进
 * 句子，避免把内部方法名或冗余数据铺到业务列表里。
 */
export function auditDetailText(
  item: Pick<AuditLogEntry, 'action' | 'resourceType' | 'actorName' | 'userName' | 'userId'>,
): string {
  const actor = auditActorName(item)
  const action = item.action || ''
  if (item.resourceType === 'auth') {
    if (action === 'login') return `${actor} 登录了系统`
    if (action === 'login_failed') return `${actor} 尝试登录系统，未成功`
    if (action === 'logout') return `${actor} 退出了系统`
    return `${actor} 进行了一次账号登录相关操作`
  }
  if (item.resourceType === 'agent_tool') {
    return `${actor} 通过「生意管家」AI 助手执行了业务操作`
  }
  const { menu, module } = auditModuleOf(item.resourceType)
  return `${actor} 对「${menu}」菜单下的「${module}」执行了「${auditActionLabel(item)}」操作`
}

/** 筛选器用的「功能模块」选项（值仍是后端枚举，标签是业务叫法）。 */
export const AUDIT_RESOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '全部功能' },
  ...Object.entries(AUDIT_MODULE_MAP).map(([value, { menu, module }]) => ({
    value,
    label: menu === module ? module : `${menu} · ${module}`,
  })),
]
