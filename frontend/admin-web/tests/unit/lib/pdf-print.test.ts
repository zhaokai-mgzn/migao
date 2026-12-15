// case_ids: UI-027, UI-062
// @vitest-environment jsdom

import { describe, it, expect } from 'vitest'
import { buildSinglePageImagePdf, mmToPt } from '@/lib/pdf-print'
import { printPageBoxMm } from '@/lib/print-media'

/**
 * 销售单 PDF 通道（issue #9864）—— **字节拼装**判据（jsdom 无 canvas，所以纯字节部分在这里判；
 * PNG→JPEG / 真实浏览器打开 PDF 在 e2e / 手工验证里判）。
 *
 * 冻结口径：
 * ① 页数**恒为 1**（连续纸一联一页；复写三份由压感纸承担）；
 * ② `MediaBox` = 介质矩阵的 mm 换算 pt（241mm → 683.15pt、140mm → 396.85pt），**不是 A4**；
 * ③ 图片对象存在且 JPEG 字节**原样**嵌入（`/DCTDecode`，不能被当文本重编码）；
 * ④ xref 偏移 / `/Length` 自洽（PDF 解析器能读）。
 */

/** 取字节的 Latin-1 文本视图（PDF 的语法全是 ASCII；JPEG 字节只用于「原样嵌入」断言） */
function latin1(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i])
  return out
}

function findSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

// 假 JPEG 字节（含 0x00 / 0xFF 等二进制值 —— 只为验证「原样嵌入、不被文本重编码」）
const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x02, 0x03, 0xff, 0xd9])
const BOX = printPageBoxMm('continuous-241x140')

function build(overrides: Partial<Parameters<typeof buildSinglePageImagePdf>[0]> = {}): Uint8Array {
  return buildSinglePageImagePdf({
    jpeg: FAKE_JPEG,
    pixelWidth: 2733,
    pixelHeight: 1587,
    widthMm: BOX.widthMm,
    heightMm: BOX.heightMm,
    ...overrides,
  })
}

describe('销售单 PDF 字节拼装（issue #9864）', () => {
  it('① 纸型换算：241mm → 683.15pt、140mm → 396.85pt（72/25.4，不写死）', () => {
    expect(mmToPt(241)).toBeCloseTo(683.1496, 3)
    expect(mmToPt(140)).toBeCloseTo(396.8504, 3)
    expect(mmToPt(25.4)).toBe(72)
  })

  it('② MediaBox = 介质矩阵纸型换算 pt，页数恒为 1（不是 A4）', () => {
    const bytes = build()
    const text = latin1(bytes)
    // 241mm × 140mm（两等分）⇒ [0 0 683.15 396.85]
    expect(text).toContain('/MediaBox [0 0 683.15 396.85]')
    // 反向：A4 的 pt（210mm=595.28 / 297mm=841.89）绝不能被写回来
    expect(text).not.toContain('595.28')
    expect(text).not.toContain('841.89')
    // 页数 = 1：/Pages 的 /Count 1 + 文档里恰好一个 /Type /Page（/Pages 不算）
    expect(text).toMatch(/\/Type \/Pages \/Kids \[3 0 R\] \/Count 1\b/)
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1)
  })

  it('③ 图片对象存在、JPEG 原样嵌入（/DCTDecode + /Width /Height + /DeviceRGB）', () => {
    const bytes = build()
    const text = latin1(bytes)
    expect(text).toContain('/Type /XObject /Subtype /Image')
    expect(text).toContain('/Width 2733 /Height 1587')
    expect(text).toContain('/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode')
    // 字节级：JPEG 必须**原样**出现在 PDF 里（不是被解码成 UTF-8 文本）
    expect(findSubarray(bytes, FAKE_JPEG)).toBeGreaterThan(0)
    // 内容流把图片铺满整页：`q 683.15 0 0 396.85 0 0 cm /Im0 Do Q`
    expect(text).toContain('q 683.15 0 0 396.85 0 0 cm /Im0 Do Q')
  })

  it('④ 结构自洽：xref 偏移指向每个对象、/Length 与流字节数一致、startxref 指向 xref', () => {
    const bytes = build()
    const text = latin1(bytes)
    const startxref = /startxref\n(\d+)\n%%EOF/.exec(text)
    if (!startxref) throw new Error('PDF 里没有 startxref')
    const xrefOffset = Number(startxref[1])
    expect(text.slice(xrefOffset, xrefOffset + 5)).toBe('xref\n')

    const entries = text
      .slice(xrefOffset)
      .split('\n')
      .filter((line) => /^\d{10} \d{5} [nf] $/.test(line))
    // 0 号（free）+ 1~5 号（in use）= 6 条
    expect(entries).toHaveLength(6)
    expect(entries[0]).toBe('0000000000 65535 f ')
    for (let i = 1; i <= 5; i += 1) {
      const offset = Number(entries[i].slice(0, 10))
      expect(text.slice(offset).startsWith(`${i} 0 obj\n`)).toBe(true)
    }
    // 流长度：对象 5 的 /Length = JPEG 字节数（不含换行）
    const imageObj = text.slice(text.indexOf('5 0 obj\n'))
    const lengthMatch = /\/Length (\d+) >>\nstream\n/.exec(imageObj)
    if (!lengthMatch) throw new Error('图片对象里没有 /Length + stream')
    expect(Number(lengthMatch[1])).toBe(FAKE_JPEG.length)
    const streamStart = imageObj.indexOf('stream\n') + 'stream\n'.length
    const endStream = imageObj.indexOf('\nendstream')
    expect(endStream - streamStart).toBe(FAKE_JPEG.length)

    // trailer 根对象
    expect(text).toContain('trailer\n<< /Size 6 /Root 1 0 R >>')
    // 头部 + 二进制标记（%PDF-1.4 + >0x7F 四字节）
    expect(bytes[0]).toBe(0x25)
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
  })

  it('②b A4 介质 MediaBox = [0 0 595.28 841.89]（210mm × 297mm，由介质矩阵给；不是 241×140）', () => {
    const a4 = printPageBoxMm('a4')
    expect(a4).toEqual({ widthMm: 210, heightMm: 297 })
    const bytes = buildSinglePageImagePdf({
      jpeg: FAKE_JPEG,
      pixelWidth: 2480,
      pixelHeight: 3508,
      widthMm: a4.widthMm,
      heightMm: a4.heightMm,
    })
    const text = latin1(bytes)
    // 210mm → 595.28pt、297mm → 841.89pt（72/25.4）
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]')
    // 反向：连续纸的 pt 绝不能被写进 A4 的 MediaBox（纸型错了 = 打废纸）
    expect(text).not.toContain('683.15')
    expect(text).not.toContain('396.85')
    expect(text).toContain('/Count 1')
  })

  it('⑤ 参数守卫：纸张 / 像素 / 图片字节不合法时抛错（不产出一份坏 PDF）', () => {
    expect(() => build({ widthMm: 0 })).toThrow(/纸张尺寸/)
    expect(() => build({ heightMm: -1 })).toThrow(/纸张尺寸/)
    expect(() => build({ pixelWidth: 0 })).toThrow(/截图尺寸/)
    expect(() => build({ jpeg: new Uint8Array() })).toThrow(/JPEG 字节为空/)
  })
})
