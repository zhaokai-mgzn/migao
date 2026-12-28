// case_ids: UI-151
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import TimeZoneProvider from '@/components/providers/TimeZoneProvider'
import { DEFAULT_BUSINESS_TIME_ZONE, getBusinessTimeZone, setBusinessTimeZone } from '@/lib/timezone'

describe('TimeZoneProvider — 运行时读取系统业务时区（issue #10777）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage.clear()
    delete window.__MIGAO_TIMEZONE__
    setBusinessTimeZone(DEFAULT_BUSINESS_TIME_ZONE)
  })

  it('读取 /api/version/timezone 后切换并持久化业务时区，同时渲染子树', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ timezone: 'America/New_York' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <TimeZoneProvider>
        <div>子内容</div>
      </TimeZoneProvider>,
    )

    expect(screen.getByText('子内容')).toBeInTheDocument()
    await waitFor(() => expect(getBusinessTimeZone()).toBe('America/New_York'))
    expect(window.localStorage.getItem('migao_business_timezone')).toBe('America/New_York')
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/version\/timezone$/),
      expect.objectContaining({ credentials: 'include' }),
    )
  })

  it('读取失败/返回非法时区时保持当前时区，不抛错', async () => {
    window.__MIGAO_TIMEZONE__ = 'Asia/Shanghai'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))

    render(
      <TimeZoneProvider>
        <div>仍可用</div>
      </TimeZoneProvider>,
    )

    await waitFor(() => expect(getBusinessTimeZone()).toBe('Asia/Shanghai'))
    expect(screen.getByText('仍可用')).toBeInTheDocument()
  })
})
