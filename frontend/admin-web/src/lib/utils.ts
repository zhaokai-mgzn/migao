import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { formatBusinessChatTime, formatBusinessFullDateTime } from '@/lib/timezone'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * 解析后端返回的图片 URL 为可访问的绝对地址。
 *
 * 历史上 OSS_URL_PREFIX 在不同环境使用了不同的域名（CDN / 旧 bucket），
 * 导致 DB 中存储的图片 URL 域名可能与当前实际 OSS 域名不一致。
 *
 * 处理规则（NEXT_PUBLIC_OSS_DOMAIN 为唯一基准域名）：
 * - 空值 / 非字符串：返回空字符串
 * - data: / blob: 协议：原样返回
 * - http(s) URL：域名不匹配 OSS 域名时，提取 path 用 OSS 域名重建
 * - 以 `/` 开头的绝对路径：拼接 API base URL
 * - 裸 object key（如 products/xxx.png）：拼接 OSS 域名
 */
export function resolveImageUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''

  const ossDomain = (process.env.NEXT_PUBLIC_OSS_DOMAIN || '').replace(/\/$/, '')

  // data: / blob: 协议原样返回
  if (/^(data:|blob:)/i.test(trimmed)) return trimmed

  // http(s) URL：规范化到当前 OSS 域名（处理历史遗留的各种域名）
  if (/^https?:/i.test(trimmed)) {
    if (ossDomain && !trimmed.startsWith(ossDomain + '/')) {
      try {
        const parsed = new URL(trimmed)
        const path = parsed.pathname.replace(/^\//, '')
        if (path) return `${ossDomain}/${path}${parsed.search}`
      } catch (e) { /* URL 解析失败则原样返回 */ }
    }
    return trimmed
  }

  // 协议相对 URL
  if (trimmed.startsWith('//')) return trimmed
  // 绝对路径（如 /api/files/static/xxx）拼接后端地址
  if (trimmed.startsWith('/')) {
    const base = (process.env.NEXT_PUBLIC_API_BASE_URL || '').replace(/\/$/, '')
    return base ? `${base}${trimmed}` : trimmed
  }
  // 裸 object key（如 products/xxx.png）拼接 OSS 域名
  if (ossDomain) {
    return `${ossDomain}/${trimmed}`
  }
  // 兜底：尝试用 API base URL 拼接
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || '').replace(/\/$/, '')
  return base ? `${base}/${trimmed}` : trimmed
}

/**
 * 智能时间格式化（用于会话列表等场景）—— 按系统配置业务时区计算，不随浏览器时区漂移。
 * - 今天：HH:mm
 * - 昨天：昨天 HH:mm
 * - 本周内（7天内）：周X HH:mm
 * - 今年内：M月D日 HH:mm
 * - 跨年：YYYY年M月D日 HH:mm
 */
export function formatChatTime(dateStr: string | undefined | null): string {
  if (!dateStr) return '暂无'
  return formatBusinessChatTime(dateStr)
}

/**
 * 完整日期时间格式化（用于详情面板）
 * 始终显示：YYYY年M月D日 HH:mm
 */
export function formatFullDateTime(dateStr: string | undefined | null): string {
  if (!dateStr) return '暂无'
  return formatBusinessFullDateTime(dateStr) || '暂无'
}
