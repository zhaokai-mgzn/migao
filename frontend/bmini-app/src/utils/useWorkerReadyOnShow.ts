import { useCallback, useState } from 'react'
import { useDidShow } from '@tarojs/taro'

// 测试替身 / 非小程序环境可能不带 useDidShow；缺了就当普通组件（不改变钩子调用次序）。
const useDidShowSafe = typeof useDidShow === 'function' ? useDidShow : (_cb: () => void) => {}
import { hasWorkerSession } from './workerSession'

/**
 * 页面重新显示时重算「工人是否已登录」（issue #10317）。
 *
 * 独立工人登录页登录后用 `navigateBack` 回原页，weapp 页面栈不重挂页；原页若只在挂载时读
 * `hasWorkerSession()`，会一直停在「请先登录」引导。此 hook 每次 `useDidShow` 触发一次轻量重渲染，
 * 让页面自己的 `workerReady` 分支重新求值（登录后立即进入正常页面）。
 */
export function useWorkerReadyOnShow(): boolean {
  const [, setTick] = useState(0)
  const refresh = useCallback(() => setTick((tick) => tick + 1), [])
  useDidShowSafe(refresh)
  return hasWorkerSession()
}
