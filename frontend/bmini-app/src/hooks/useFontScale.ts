/**
 * 工人端字体大小偏好 hook（issue #10256）。
 *
 * `useSyncExternalStore` 让**已挂载页面**在档位变化时即时重渲染（同一个页面里点选完立刻变大；
 * 页面栈里留在后面的页面也会跟着更新），不必等下次进入。读仍是同步 Taro storage（见 utils/fontScale.ts）。
 */
import { useSyncExternalStore } from 'react'
import { getFontScale, subscribeFontScale, type FontScale } from '../utils/fontScale'

/** 当前字体档位（默认标准）。 */
export function useFontScale(): FontScale {
  return useSyncExternalStore(subscribeFontScale, getFontScale, getFontScale)
}
