import React from 'react';

interface MibaoLogoProps {
  size?: number;
  className?: string;
}

/**
 * 生意管家 AI 助手 Logo — 圆形品牌底 + 机器人头像（天线 / 耳罩 / 面罩 / 双眼 / 微笑）。
 * 自带渐变与底色、不依赖外部资源；纯装饰图标（aria-hidden），20~64px 小尺寸均可读。
 */
export function MibaoLogo({ size = 32, className }: MibaoLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      data-testid="mibao-logo"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="mb-bg" x1="10" y1="6" x2="70" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6a84ac" />
          <stop offset="0.55" stopColor="#48618f" />
          <stop offset="1" stopColor="#2e3d5c" />
        </linearGradient>
        <linearGradient id="mb-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e6edf7" />
        </linearGradient>
        <linearGradient id="mb-visor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#232e46" />
          <stop offset="1" stopColor="#191f31" />
        </linearGradient>
        <clipPath id="mb-clip">
          <circle cx="40" cy="40" r="40" />
        </clipPath>
      </defs>

      {/* 圆形品牌底 + 顶部柔光（裁在圆内）+ 细环 */}
      <g clipPath="url(#mb-clip)">
        <circle cx="40" cy="40" r="40" fill="url(#mb-bg)" />
        <ellipse cx="26" cy="12" rx="22" ry="9" fill="#ffffff" opacity="0.12" transform="rotate(-18 26 12)" />
      </g>
      <circle cx="40" cy="40" r="38" fill="none" stroke="#ffffff" strokeOpacity="0.32" strokeWidth="2" />

      {/* 天线（金色圆点） */}
      <path data-part="antenna" d="M40 28V18" stroke="#dbe4f2" strokeWidth="4" strokeLinecap="round" />
      <circle cx="40" cy="13" r="5" fill="#f6d27a" />
      <circle cx="38.5" cy="11.5" r="1.6" fill="#ffffff" opacity="0.9" />

      {/* 耳罩 */}
      <rect x="9" y="36" width="9" height="18" rx="4.5" fill="#8ba4c7" />
      <rect x="62" y="36" width="9" height="18" rx="4.5" fill="#8ba4c7" />

      {/* 头部 */}
      <rect data-part="head" x="15" y="26" width="50" height="40" rx="18" fill="url(#mb-face)" />

      {/* 面罩 + 双眼 + 微笑 */}
      <rect data-part="visor" x="21" y="35" width="38" height="22" rx="11" fill="url(#mb-visor)" />
      <circle data-part="eye" cx="32" cy="44.5" r="5" fill="#f6d27a" />
      <circle cx="30.5" cy="43" r="1.8" fill="#ffffff" />
      <circle data-part="eye" cx="48" cy="44.5" r="5" fill="#f6d27a" />
      <circle cx="46.5" cy="43" r="1.8" fill="#ffffff" />
      <path data-part="smile" d="M36 50.5 Q40 54 44 50.5" stroke="#f6d27a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
