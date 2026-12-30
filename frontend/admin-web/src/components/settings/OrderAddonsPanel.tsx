'use client'

/**
 * 统一「加工项 / 特殊选项」配置面板（V280）。
 *
 * 两者在配置层同构：都维护名称 / 状态、都可有通用算料规则（calc_rule）与收费规则（fee_rule）。
 * 这里用一个紧凑的页签把两块放进同一入口；点击不同深链（?domain=processing-items /
 * ?domain=special-options）默认落到对应页签，URL 契约不变。
 */
import { useEffect, useState } from 'react'
import ProcessingItemsPanel from '@/components/production-config/ProcessingItemsPanel'
import OptionCatalogPanel from './OptionCatalogPanel'

export default function OrderAddonsPanel({
  initialTab = 'processing',
}: {
  initialTab?: 'processing' | 'special'
}) {
  const [tab, setTab] = useState<'processing' | 'special'>(initialTab)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  return (
    <section className="space-y-3" data-testid="order-addons-panel">
      <div className="flex items-center gap-1 border-b border-neutral-200" data-testid="order-addons-tabs">
        {([
          { key: 'processing', label: '加工项' },
          { key: 'special', label: '特殊选项' },
        ] as const).map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            data-testid={`order-addons-tab-${entry.key}`}
            aria-selected={tab === entry.key}
            data-state={tab === entry.key ? 'active' : 'inactive'}
            onClick={() => setTab(entry.key)}
            className={
              '-mb-px border-b-2 px-4 py-2 text-sm transition-colors ' +
              (tab === entry.key
                ? 'border-primary-600 font-medium text-primary-700'
                : 'border-transparent text-neutral-500 hover:text-neutral-800')
            }
          >
            {entry.label}
          </button>
        ))}
      </div>
      {tab === 'processing' ? (
        <ProcessingItemsPanel embedded />
      ) : (
        <OptionCatalogPanel />
      )}
    </section>
  )
}
