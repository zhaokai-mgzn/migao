// case_ids: OR-087
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('@/components/production-config/ProcessingItemsPanel', () => ({
  default: () => <div data-testid="mock-processing-items" />,
}))
vi.mock('@/components/settings/OptionCatalogPanel', () => ({
  default: () => <div data-testid="mock-option-catalog" />,
}))

import OrderAddonsPanel from '@/components/settings/OrderAddonsPanel'

describe('加工项 / 特殊选项统一面板（V280）', () => {
  it('按 initialTab 落到对应页签，点击可切换', () => {
    render(<OrderAddonsPanel initialTab="processing" />)
    expect(screen.getByTestId('mock-processing-items')).toBeInTheDocument()
    expect(screen.queryByTestId('mock-option-catalog')).toBeNull()

    fireEvent.click(screen.getByTestId('order-addons-tab-special'))
    expect(screen.getByTestId('mock-option-catalog')).toBeInTheDocument()
    expect(screen.queryByTestId('mock-processing-items')).toBeNull()
  })

  it('深链 ?domain=special-options ⇒ 默认打开特殊选项页签', () => {
    render(<OrderAddonsPanel initialTab="special" />)
    expect(screen.getByTestId('mock-option-catalog')).toBeInTheDocument()
  })
})
