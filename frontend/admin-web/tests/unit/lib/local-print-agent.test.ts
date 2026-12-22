// case_ids: ST-025
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLocalPrinters, sendLocalPrint } from '@/lib/local-print-agent'

describe('本机打印服务客户端（issue #10157）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('探测本机打印机：过滤空名；不可用 / 超时 ⇒ 空数组不抛', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        printers: [{ name: 'TSC TTP-244 Pro', isDefault: true }, { name: '' }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchLocalPrinters()).toEqual([{ name: 'TSC TTP-244 Pro', isDefault: true }])
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:17890/printers',
      expect.objectContaining({ method: 'GET' }),
    )

    fetchMock.mockRejectedValueOnce(new Error('connection refused'))
    expect(await fetchLocalPrinters()).toEqual([])
  })

  it('发送打印：POST url + printerName；服务返回失败 ⇒ 带原因', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    expect(await sendLocalPrint('https://merchant.migaozn.com/print/tok', 'TSC TTP-244 Pro')).toEqual({
      ok: true,
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:17890/print',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          url: 'https://merchant.migaozn.com/print/tok',
          printerName: 'TSC TTP-244 Pro',
        }),
      }),
    )

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: false, error: '打印机不在' }) })
    expect(await sendLocalPrint('u', 'p')).toEqual({ ok: false, error: '打印机不在' })

    // issue #10419：终端正忙（409）⇒ 明确标记 busy（调用方只提示稍候，不回退系统打印）
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ ok: false, error: '正在打印，请稍候' }),
    })
    expect(await sendLocalPrint('u', 'p')).toEqual({
      ok: false,
      error: '正在打印，请稍候',
      busy: true,
    })

    fetchMock.mockRejectedValueOnce(new Error('connection refused'))
    expect(await sendLocalPrint('u', 'p')).toMatchObject({ ok: false })
  })
})
