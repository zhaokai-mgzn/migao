'use client'

import { printPageBoxMm, type PrintMediaId } from './print-media'

/**
 * 销售单 **PDF 通道**（issue #9864）—— 把预览纸框的截图装进**单页 PDF**，让用户在新标签页
 * 用 Chrome 自带的 PDF 预览打印。
 *
 * ## 为什么改走 PDF（用户 2026-12-15 10:53 +08 裁定「选选择B」）
 *
 * 1. **Chrome 158 起 `@page { margin: 0 }` 压不住页眉页脚**：本机实测 `Page.printToPDF`
 *    （`displayHeaderFooter: true` + `preferCSSPageSize: true`）下，`@page { size: 241mm 140mm;
 *    margin: 0 }` 仍把版式日期 / 文档标题 / 页面 URL / 页码画在**内容上层**（CSS margin-box
 *    与白色遮罩都盖不住）。
 * 2. **打印 PDF 时 Chrome 的打印预览 `headerFooter` 默认是 `false`**（打印网页时是 `true`），
 *    且 PDF 自带纸张尺寸（241×140mm）⇒ 不会再按 A4 排版。
 *
 * ## 不新增 npm 依赖（最少代码阶梯：原生特性优先）
 *
 * 手写极简 PDF：Catalog / Pages / Page / XObject 图片 / 内容流（图片铺满整页）/ xref。
 * 截图 PNG 用 canvas 转成 JPEG 走 `/DCTDecode`（PDF 原生支持的图片编码，不再自己实现
 * FlateDecode 或 PNG 解复用）。PDF 是**字节流**：文本拼接用 Latin-1 字节、图片字节原样嵌入，
 * xref 偏移按实际字节数算 —— `Blob([...])` 拼二进制时必须保持字节不被重编码。
 *
 * ## 纸张尺寸只从介质矩阵取
 *
 * `buildPdfFromPngBlob(png, media)` 内部调 `printPageBoxMm(media)`（真值 =
 * `lib/print-media.json`）⇒ MediaBox 与预览纸框 / `@page` 是同一个数，本文件**不写**
 * `241` / `140` 之类的纸型字面量。
 */

export interface PdfImageInput {
  /** JPEG 字节（走 `/DCTDecode`，PDF 里原样嵌入、不重编码） */
  jpeg: Uint8Array
  /** 图片像素宽（= canvas.width） */
  pixelWidth: number
  /** 图片像素高（= canvas.height） */
  pixelHeight: number
  /** 纸宽（mm，来自介质矩阵） */
  widthMm: number
  /** 纸高（mm，来自介质矩阵） */
  heightMm: number
}

/** mm → PDF 点（PDF 1pt = 1/72in；1in = 25.4mm） */
export function mmToPt(mm: number): number {
  return (mm * 72) / 25.4
}

/** 数字写成 PDF 实数（保留 2 位足够：241mm → 683.15pt，误差 < 0.01mm） */
function formatPt(mm: number): string {
  return String(Number(mmToPt(mm).toFixed(2)))
}

/** 按字节追加（PDF 文本是 ASCII；JPEG 是任意二进制，原样保留） */
class ByteWriter {
  private chunks: Uint8Array[] = []
  private total = 0

  get length(): number {
    return this.total
  }

  push(data: string | Uint8Array): void {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    this.chunks.push(bytes)
    this.total += bytes.length
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.total)
    let offset = 0
    for (const chunk of this.chunks) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    return out
  }
}

/**
 * 纯字节拼装：一张 JPEG 铺满一页 → 一份单页 PDF 字节（**无 DOM / canvas 依赖**，jsdom 可测）。
 *
 * 结构（对象号固定）：1 Catalog / 2 Pages / 3 Page / 4 内容流 / 5 图片 XObject。
 * `MediaBox` = `[0 0 width height]`（pt，由 `widthMm` / `heightMm` 按 72/25.4 换算）。
 */
export function buildSinglePageImagePdf(input: PdfImageInput): Uint8Array {
  const { jpeg, pixelWidth, pixelHeight, widthMm, heightMm } = input
  if (!(widthMm > 0) || !(heightMm > 0)) {
    throw new Error(`纸张尺寸不合法：${widthMm}mm × ${heightMm}mm`)
  }
  if (!(pixelWidth > 0) || !(pixelHeight > 0)) {
    throw new Error(`截图尺寸不合法：${pixelWidth}×${pixelHeight}`)
  }
  if (jpeg.length === 0) throw new Error('JPEG 字节为空，无法生成 PDF')

  const width = formatPt(widthMm)
  const height = formatPt(heightMm)
  // 图片铺满整页：把图像单位正方形映射到整张纸（0,0 → width,height）
  const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q\n`
  const contentBytes = new TextEncoder().encode(content)

  const writer = new ByteWriter()
  // 头部 + 二进制标记（告诉工具这是二进制 PDF；4 个 >0x7F 字节用原始字节写）
  writer.push(
    new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
  )

  const offsets: number[] = []
  const begin = (n: number) => {
    offsets[n] = writer.length
    writer.push(`${n} 0 obj\n`)
  }
  const end = () => writer.push('endobj\n')

  begin(1)
  writer.push('<< /Type /Catalog /Pages 2 0 R >>\n')
  end()

  begin(2)
  writer.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n')
  end()

  begin(3)
  writer.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\n`
  )
  end()

  begin(4)
  writer.push(`<< /Length ${contentBytes.length} >>\nstream\n`)
  writer.push(contentBytes)
  // 内容流末尾已有换行 ⇒ 这里直接写 endstream（`/Length` 不含该换行）
  writer.push('endstream\n')
  end()

  begin(5)
  writer.push(
    `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
  )
  writer.push(jpeg)
  writer.push('\nendstream\n')
  end()

  const xrefOffset = writer.length
  writer.push(`xref\n0 6\n0000000000 65535 f \n`)
  for (let i = 1; i <= 5; i += 1) {
    writer.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  }
  writer.push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)
  return writer.bytes()
}

async function pngBlobToJpeg(png: Blob): Promise<{ jpeg: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(png)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器不支持 canvas（无法生成销售单 PDF）')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.95)
    )
    if (!blob) throw new Error('导出 JPEG 失败（无法生成销售单 PDF）')
    return {
      jpeg: new Uint8Array(await blob.arrayBuffer()),
      width: canvas.width,
      height: canvas.height,
    }
  } finally {
    bitmap.close()
  }
}

/**
 * 把预览纸框的 PNG 截图变成**单页 PDF Blob**；纸型尺寸从介质矩阵取（`printPageBoxMm`）。
 * 图片铺满整页，页数恒为 1（连续纸的一联 = 一页；复写三份由压感纸承担）。
 */
export async function buildPdfFromPngBlob(png: Blob, media: PrintMediaId): Promise<Blob> {
  const box = printPageBoxMm(media)
  const { jpeg, width, height } = await pngBlobToJpeg(png)
  const bytes = buildSinglePageImagePdf({
    jpeg,
    pixelWidth: width,
    pixelHeight: height,
    widthMm: box.widthMm,
    heightMm: box.heightMm,
  })
  return new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })
}
