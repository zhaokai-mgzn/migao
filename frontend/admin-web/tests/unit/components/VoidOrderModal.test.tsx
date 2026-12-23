// case_ids: OR-078
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import VoidOrderModal from '@/components/orders/VoidOrderModal'

const defaultProps = { open: true, onClose: vi.fn(), onConfirm: vi.fn() }

describe('VoidOrderModal', () => {
  it('关闭态不渲染', () => {
    render(<VoidOrderModal {...defaultProps} open={false} />)
    expect(screen.queryByRole('dialog', { name: '作废订单' })).toBeNull()
  })

  it('展示作废后果提示；原因必填，填写后可确认并 trim', () => {
    const onConfirm = vi.fn()
    render(<VoidOrderModal {...defaultProps} onConfirm={onConfirm} />)
    expect(screen.getByText(/加工单、计件工资等衍生数据会一并打上作废标记/)).toBeInTheDocument()
    const confirm = screen.getByTestId('void-order-confirm')
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByTestId('void-order-reason'), { target: { value: '  录错单  ' } })
    expect(confirm).not.toBeDisabled()
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledWith('录错单')
  })
})
