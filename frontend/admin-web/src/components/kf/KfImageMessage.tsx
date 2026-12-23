'use client'

import { useEffect, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { kfMediaApi } from '@/lib/kf-media-api'

/**
 * 会话里的一张图片（issue #9628）。
 *
 * <p>媒体接口要鉴权（JWT 在 header，`<img src>` 带不上）⇒ 取 blob 再转 object URL。
 * 三种终态都画出来，不画空白：加载中 / 图已过期或归档未落盘（微信 media_id 3 天有效）/ 正常。</p>
 */
export default function KfImageMessage({ mediaKey, className }: { mediaKey: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    let objectUrl: string | null = null
    setFailed(false)
    setSrc(null)
    kfMediaApi
      .fetchImage(mediaKey)
      .then((res) => {
        if (!alive) return
        objectUrl = URL.createObjectURL(res.data)
        setSrc(objectUrl)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [mediaKey])

  if (failed) {
    return (
      <span
        data-testid="kf-image-message"
        className="inline-flex items-center gap-1 text-[11px] text-neutral-400"
      >
        <ImageOff className="h-3.5 w-3.5" aria-hidden />
        图片已过期或不可用
      </span>
    )
  }
  if (!src) {
    return (
      <span data-testid="kf-image-message" className="text-[11px] text-neutral-400">
        图片加载中…
      </span>
    )
  }
  return (
    <img
      data-testid="kf-image-message"
      src={src}
      alt="会话图片"
      className={cn('max-h-60 max-w-full rounded-md object-contain', className)}
    />
  )
}
