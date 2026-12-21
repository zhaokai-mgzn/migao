/**
 * 收款码图片的**裁到二维码本体**（issue #7536 裁白边；issue #10169 裁到二维码本体）—— 在**上传时**裁。
 *
 * 用户 2026-10-23 逐字：「我上传的二维码周围有白色区域，在报价单上不要展示白色区域，
 * 只把二维码展示上去」；同日追加裁定：「直接改成上传时裁」。
 * 2026-12-19 用户报障（设置页截图）：微信 / 支付宝的整张收款海报（顶部银行 logo / 商户名、
 * 中间二维码、底部「欢迎使用扫码支付」+ 支付图标）上传后，白边裁完还是整张海报 ⇒ 二维码
 * 在纸面上只剩中间一小块。现在先识别二维码本体（jsQR 解码拿定位角），只裁二维码 + 适量
 * 白色静区；识别不到二维码时才退回原来的「裁白边」口径。
 *
 * 纸面把整图塞进 22mm 见方的框 ⇒ 图里的白边 / 海报文字被一起印上，二维码只剩中间一小块。
 *
 * ## 为什么在上传时裁（而不是每次渲染时裁）
 *
 * 渲染时裁要先把 OSS 上的图读进 canvas —— **跨域**（未开 CORS）会让画布被污染、读不到像素，
 * 那种情况下只能退回原图 ⇒ 同一张图在别人机器上有没有白边**不可预期**。
 * 上传时裁的输入是**用户本地文件**（`File`），没有跨域问题，裁一次、此后所有纸面都干净，
 * 也不再让每次打印都做一遍像素扫描。
 *
 * ## 口径（四条）
 *
 * 1. **识别到二维码 ⇒ 只留二维码本体**（`qrCodeBoxRgba` 用 jsQR 真解码拿定位角）+ 四周合成
 *    10% 白色静区（不从原图扩框，避免把紧贴二维码的海报文字带进来）；
 * 2. **识别不到二维码 ⇒ 退回裁白边**：亮度 ≥ 245 且不透明的像素视为背景，取其余像素的包围盒
 *    （与 issue #7536 的原口径一致）；
 * 3. **拿不到像素就退回原文件**：无 canvas（jsdom / 老浏览器）/ 解码失败 / 编码失败 ⇒
 *    返回**原始 `File`**（照旧能上传成功，纸面与修前一致）；上传**不因裁边失败而失败**；
 * 4. **没有二维码且没有白边 ⇒ 原样返回原文件**（外接框 = 整帧时不重编码，不白掉一次质量损失）。
 *
 * ⚠️ **存量图不会自动变干净**：本口径只作用于**新上传**的图；已经上传的带白边图需要
 * 在「企业基础设置 → 收款码」**重新上传一次**（界面文案已提示，见 `settings/page.tsx`）。
 *
 * 纯函数 `contentBoxRgba` 单独导出：判断「裁得对不对」不需要真起 canvas
 * （判据 = `frontend/admin-web/tests/unit/lib/qr-image.test.ts`）。
 */

import jsQR from 'jsqr'

/** 亮度阈值：≥ 该值视为白底（0~255；二维码模块是深色，抗锯齿边 ≤ 240） */
export const QR_CONTENT_LUMINANCE = 245

/** 裁到二维码本体时，四周补的白色静区 = 二维码边长的 10%（纸面 object-contain 之外再留一点扫码头） */
export const QR_QUIET_ZONE_RATIO = 0.1

/** 二维码识别的最长边：大图先缩到这个尺寸再解码（jsQR 对 12MP 原图扫描太慢，识别率不靠原图分辨率） */
const QR_DETECT_MAX_SIDE = 1280

/** 内容外接框（像素坐标，左上原点） */
export interface QrPixelBox {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 从 RGBA 像素里取「非白内容」的外接框。
 *
 * @param data `ImageData.data`（RGBA，长度 = width × height × 4）
 * @returns 外接框；全白 / 全透明 / 尺寸非法 ⇒ `null`（调用方据此保留原图）
 */
export function contentBoxRgba(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number,
  threshold: number = QR_CONTENT_LUMINANCE
): QrPixelBox | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  if (data.length < width * height * 4) return null

  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const alpha = data[i + 3]
      if (alpha === 0) continue // 透明像素不是内容
      // 亮度用感知公式（与眼睛的权重一致）：白底上任何一种深色模块都能被认出来
      const luminance = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      if (luminance >= threshold) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }

  if (maxX < 0 || maxY < 0) return null
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/**
 * 二维码本体的外接框（jsQR 真解码，拿 `location` 的四个角）。
 *
 * 为什么用解码而不是「找深色块」：收款海报的上方 / 下方有银行 logo、商户名、支付图标，
 * 它们在像素上同样是深色块 —— 按「非白内容外接框」裁只能裁出整张海报（issue #10169）。
 * jsQR 解出内容才给定位角，才知道哪一块才是二维码本体；解不出来（模糊 / 残缺 / 不是码）
 * ⇒ `null`，由调用方退回 {@link contentBoxRgba} 的旧口径。
 *
 * @returns 二维码本体的像素外接框（不含静区）；识别不到 / 尺寸非法 ⇒ `null`
 */
export function qrCodeBoxRgba(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number
): QrPixelBox | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  if (data.length < width * height * 4) return null
  const pixels = data instanceof Uint8ClampedArray ? data : Uint8ClampedArray.from(data)
  try {
    // attemptBoth：深底白码 / 浅底深码都能解（收款码海报大多是浅底深码，但不赌）
    const result = jsQR(pixels, width, height, { inversionAttempts: 'attemptBoth' })
    if (!result) return null
    const corners = [
      result.location.topLeftCorner,
      result.location.topRightCorner,
      result.location.bottomLeftCorner,
      result.location.bottomRightCorner,
    ]
    const xs = corners.map((point) => point.x)
    const ys = corners.map((point) => point.y)
    const x = Math.max(0, Math.floor(Math.min(...xs)))
    const y = Math.max(0, Math.floor(Math.min(...ys)))
    const right = Math.min(width, Math.ceil(Math.max(...xs)))
    const bottom = Math.min(height, Math.ceil(Math.max(...ys)))
    if (right <= x || bottom <= y) return null
    return { x, y, width: right - x, height: bottom - y }
  } catch {
    // 解码库抛错 = 这张图识别不出来（不是上传故障）⇒ 退回裁白边
    return null
  }
}

/** 二维码外接框四周的白色静区（像素；四舍五入到整像素） */
export function qrQuietZonePadding(box: QrPixelBox): number {
  return Math.round(Math.max(box.width, box.height) * QR_QUIET_ZONE_RATIO)
}

/** 大图先缩到识别上限再解码；返回的框会换算回原图像素坐标 */
function detectQrBox(
  source: HTMLCanvasElement,
  width: number,
  height: number,
  fullData: Uint8ClampedArray
): QrPixelBox | null {
  if (Math.max(width, height) <= QR_DETECT_MAX_SIDE) return qrCodeBoxRgba(fullData, width, height)
  try {
    const scale = QR_DETECT_MAX_SIDE / Math.max(width, height)
    const small = document.createElement('canvas')
    small.width = Math.max(1, Math.round(width * scale))
    small.height = Math.max(1, Math.round(height * scale))
    const ctx = small.getContext('2d')
    if (!ctx) return qrCodeBoxRgba(fullData, width, height)
    ctx.drawImage(source, 0, 0, small.width, small.height)
    const { data } = ctx.getImageData(0, 0, small.width, small.height)
    const box = qrCodeBoxRgba(data, small.width, small.height)
    if (!box) return null
    const sx = width / small.width
    const sy = height / small.height
    return {
      x: Math.max(0, Math.floor(box.x * sx)),
      y: Math.max(0, Math.floor(box.y * sy)),
      width: Math.min(width, Math.ceil(box.width * sx)),
      height: Math.min(height, Math.ceil(box.height * sy)),
    }
  } catch {
    return null
  }
}

/** 从本地文件载入图片（上传前裁边：本地文件没有跨域问题） */
function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    const cleanup = () => URL.revokeObjectURL(url)
    // 上限 3s：超大图解码卡住时**不许**把上传流程挂死（超时 ⇒ 原文件照传）
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('qr image decode timeout'))
    }, 3000)
    img.onload = () => {
      clearTimeout(timer)
      cleanup()
      resolve(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      cleanup()
      reject(new Error('qr image decode failed'))
    }
    img.src = url
  })
}

/** canvas → PNG Blob（浏览器 API；jsdom / 老浏览器没有 toBlob ⇒ 抛，由外层退回原文件） */
function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== 'function') {
      reject(new Error('canvas.toBlob unavailable'))
      return
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('canvas.toBlob returned null'))
    }, 'image/png')
  })
}

/**
 * **上传前**把收款码图裁到二维码本体：`File` ⇒ 裁好的 `File`（PNG）。
 *
 * 🔴 **任何失败都返回原文件**（读不到像素 / 无 canvas / 解码或编码失败 / 全白 / 无白边）——
 * 上传流程「宁可有白边，也不许传不上去」。
 */
export async function trimWhiteMarginFile(file: File): Promise<File> {
  if (!file || typeof document === 'undefined') return file
  try {
    const img = await loadImageFromFile(file)
    const width = img.naturalWidth
    const height = img.naturalHeight
    if (width <= 0 || height <= 0) return file

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(img, 0, 0)

    const { data } = ctx.getImageData(0, 0, width, height)
    // ① 先找二维码本体（issue #10169）：整张收款海报里只有二维码该留
    const qrBox = detectQrBox(canvas, width, height, data)
    // ② 识别不到二维码 ⇒ 退回原来的「裁白边」口径（白底码 / 非码图都不至于上传失败）
    const contentBox = qrBox ? null : contentBoxRgba(data, width, height)
    if (!qrBox && !contentBox) return file
    // 无二维码且无白边：整帧即内容，不重编码（省一次质量损失）
    if (!qrBox && contentBox && contentBox.width >= width && contentBox.height >= height) return file

    // 二维码本体 + 合成白色静区（不从原图扩框：海报上的文字可能紧贴二维码，扩框会把无关文字带进来）
    const quietZone = qrBox ? qrQuietZonePadding(qrBox) : 0
    const box = qrBox ?? contentBox
    if (!box) return file
    const out = document.createElement('canvas')
    out.width = box.width + quietZone * 2
    out.height = box.height + quietZone * 2
    const outCtx = out.getContext('2d')
    if (!outCtx) return file
    if (qrBox) {
      outCtx.fillStyle = '#ffffff'
      outCtx.fillRect(0, 0, out.width, out.height)
    }
    outCtx.drawImage(
      canvas,
      box.x,
      box.y,
      box.width,
      box.height,
      qrBox ? quietZone : 0,
      qrBox ? quietZone : 0,
      box.width,
      box.height
    )

    const blob = await canvasToBlob(out)
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'payment-qrcode'
    return new File([blob], `${baseName}.png`, { type: 'image/png' })
  } catch {
    return file
  }
}
