/**
 * 工人端「字体大小」偏好（issue #10256）。
 *
 * 工人反馈报工页字号偏小 ⇒ 小程序工人端提供三档、本机记忆的显示设置：
 * - 标准（默认） / 大（×1.25） / 特大（×1.5）；
 * - 只作用于**工人端页面**（页面根挂 `fontScaleClass()` 产出的类，SCSS 走 `font-size-scaled()` 混入）；
 * - 设备级（Taro 本地存储），不随账号同步 —— 换人用同一台设备时字号仍按这台机器的记忆；
 * - **零后端改动**：这是纯显示偏好，不进任何接口。
 *
 * 读数兜底：存储缺失 / 被写成非法值时一律回落「标准」而不是抛错（不能因为一个显示偏好把页面打崩）。
 */
import Taro from '@tarojs/taro'
import { STORAGE_KEYS } from './constants'

export type FontScale = 'standard' | 'large' | 'xlarge'

export const DEFAULT_FONT_SCALE: FontScale = 'standard'

/** 三档选项（顺序即系统单选 / 操作表的展示顺序）。 */
export const FONT_SCALE_OPTIONS: ReadonlyArray<{ value: FontScale; label: string }> = [
  { value: 'standard', label: '标准' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' },
]

const FONT_SCALES: readonly FontScale[] = ['standard', 'large', 'xlarge']

function isFontScale(value: unknown): value is FontScale {
  return typeof value === 'string' && (FONT_SCALES as readonly string[]).includes(value)
}

/** 档位 → 工人可见文案（操作表项与入口按钮共用这一份）。 */
export function fontScaleLabel(scale: FontScale): string {
  return FONT_SCALE_OPTIONS.find((option) => option.value === scale)?.label ?? '标准'
}

/**
 * 档位 → 页面根 class。
 * 标准档**不挂类**（与既有页面 className 逐字一致，不改变默认渲染）；大 / 特大挂缩放类，
 * 由 `frontend/bmini-app/src/styles/variables.scss` 的 `font-size-scaled` 混入消费。
 */
export function fontScaleClass(scale: FontScale): string {
  return scale === 'standard' ? '' : `font-scale--${scale}`
}

/** 读当前档位（非法 / 读不到 ⇒ 标准）。 */
export function getFontScale(): FontScale {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.FONT_SCALE)
    return isFontScale(raw) ? raw : DEFAULT_FONT_SCALE
  } catch {
    return DEFAULT_FONT_SCALE
  }
}

const listeners = new Set<() => void>()

/** 订阅档位变化（供 `useFontScale` 在已挂载页面里即时重渲染）。 */
export function subscribeFontScale(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 写当前档位并通知已挂载页面；非法值直接忽略（不写脏数据）。 */
export function setFontScale(scale: FontScale): void {
  if (!isFontScale(scale)) return
  try {
    Taro.setStorageSync(STORAGE_KEYS.FONT_SCALE, scale)
  } catch {
    // 存储不可用（极端环境）仍通知当前页面刷新，只是下次进入不保留
  }
  listeners.forEach((listener) => listener())
}
