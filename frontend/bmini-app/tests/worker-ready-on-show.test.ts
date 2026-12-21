// case_ids: BM-045, BM-006
import { renderHook, act } from '@testing-library/react'
import { useDidShow } from '@tarojs/taro'

const store: Record<string, any> = {}
jest.mock('@tarojs/taro', () => ({
  __esModule: true,
  default: {
    getStorageSync: jest.fn((key: string) => (key in store ? store[key] : '')),
    setStorageSync: jest.fn((key: string, value: any) => { store[key] = value }),
    removeStorageSync: jest.fn((key: string) => { delete store[key] }),
  },
  useDidShow: jest.fn(),
}))

import { useWorkerReadyOnShow } from '../src/utils/useWorkerReadyOnShow'
import { setWorkerSessionId } from '../src/utils/workerSession'

describe('useWorkerReadyOnShow（issue #10317）', () => {
  it('登录后从登录页返回原页 ⇒ useDidShow 触发重算，workerReady 由 false 变 true', () => {
    let onShow: (() => void) | null = null
    ;(useDidShow as jest.Mock).mockImplementation((cb: () => void) => { onShow = cb })
    Object.keys(store).forEach((key) => delete store[key])

    const { result } = renderHook(() => useWorkerReadyOnShow())
    expect(result.current).toBe(false)

    act(() => { setWorkerSessionId('sess-worker-1') })
    act(() => { onShow?.() })
    expect(result.current).toBe(true)
    expect(typeof onShow).toBe('function')
  })
})
