/**
 * 常量配置
 */

// API 基础地址（管理后台 API / Java 服务）
export const API_BASE_URL = process.env.TARO_APP_API_URL || 'http://localhost:8080'

// AI Agent 服务地址（Python 服务）
export const AI_API_BASE_URL = process.env.TARO_APP_AI_API_URL || 'http://localhost:8001'

/**
 * 应用版本（issue #10605 M21）：唯一源 = `frontend/bmini-app/package.json` 的 version，
 * 构建期由 `config/index.ts` 的 defineConstants 注入 `process.env.TARO_APP_VERSION`。
 * 拿不到（测试环境 / 未注入）⇒ 空串，入口只显示产品名、不编一个版本号。
 */
export function appVersion(): string {
  return process.env.TARO_APP_VERSION || ''
}

// 本地存储键名
export const STORAGE_KEYS = {
  TOKEN: 'auth_token',
  USER: 'auth_user',
  TENANT_ID: 'tenant_id',
  // 工人登录态（issue #4733）：与商家账号**彻底分离**的两个键 —— 工人 session id 是不可猜的
  // 服务端会话标识（不是 JWT），WORKER 是「当前工人」的展示缓存（真值仍在服务端）。
  WORKER_SESSION: 'worker_session_id',
  WORKER: 'worker_current',
  // 「记住上次成功登录的账号名」（issue #6478）：**只记账号名**，按登录面分开存、进登录页预填。
  // 🔴 绝不记 PIN / 密码 / 验证码 —— 落盘的键只有这三个账号名键 + 下面两个企业编码键 + 上面的登录态键，
  // 凭据一个都不进来。
  LOGIN_ACCOUNT_EMPLOYEE: 'login_account_employee',
  LOGIN_ACCOUNT_ADMIN: 'login_account_admin',
  LOGIN_ACCOUNT_WORKER: 'login_account_worker',
  // 「记住上次成功登录的**企业编码**」（issue #7944）：员工面 / 工人面各记各的。
  // 企业编码**不是凭据**（没有用户名 + 密码 / 工号 + PIN 就登不进去），记它只为「不必重输」。
  LOGIN_TENANT_EMPLOYEE: 'login_tenant_employee',
  LOGIN_TENANT_WORKER: 'login_tenant_worker',
  // 记住密码（issue #10785）：员工密码 / 工人 PIN —— 仅在「记住密码」勾选且登录成功后写入
  LOGIN_PASSWORD_EMPLOYEE: 'login_password_employee',
  LOGIN_PIN_WORKER: 'login_pin_worker',
  // 工人端页面字体大小（issue #10256）：standard / large / xlarge，设备级显示偏好。
  // 不是凭据、不参与任何请求；值非法时由 utils/fontScale.ts 回落 standard。
  FONT_SCALE: 'ui_font_scale',
  // 系统业务时区缓存（部署级配置；启动先读缓存再向服务端刷新）
  TIMEZONE: 'system_timezone',
} as const

// 默认租户 ID（开发用）
export const DEFAULT_TENANT_ID = 1

// 请求重试配置
export const REQUEST_CONFIG = {
  MAX_RETRIES: 3,
  RETRY_DELAY: 1000, // ms，指数退避基准
  TIMEOUT: 30000,    // 30s
} as const
