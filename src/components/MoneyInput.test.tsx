// @vitest-environment jsdom
/**
 * Kiểm thử ô nhập tiền VND (`MoneyInput`) trên jsdom: viết tắt, phép tính nhanh, preview và trạng thái lỗi.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MoneyInput } from './MoneyInput'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('MoneyInput', () => {
  it('phân tích chuỗi viết tắt "190k" thành 190000 và hiển thị preview "= 190.000đ"', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} aria-label="Số tiền" />)

    const input = screen.getByLabelText('Số tiền')
    await user.type(input, '190k')

    expect(onChange).toHaveBeenLastCalledWith(190000)
    expect(screen.getByText('= 190.000đ')).toBeInTheDocument()
  })

  it('hiểu số trần ngắn là nghìn VND và vẫn preview theo VND', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} aria-label="Số tiền" />)

    await user.type(screen.getByLabelText('Số tiền'), '45')

    expect(onChange).toHaveBeenLastCalledWith(45000)
    expect(screen.getByText('= 45.000đ')).toBeInTheDocument()
  })

  it('trả về null và hiện thông báo "Số tiền không hợp lệ" khi nhập "abc"', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} aria-label="Số tiền" />)

    await user.type(screen.getByLabelText('Số tiền'), 'abc')

    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('alert')).toHaveTextContent('Số tiền không hợp lệ')
  })

  it('chấp nhận giá trị 0 khi bật allowZero', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} allowZero aria-label="Số riêng" />)

    await user.type(screen.getByLabelText('Số riêng'), '0')

    expect(onChange).toHaveBeenLastCalledWith(0)
    expect(screen.getByText('= 0đ')).toBeInTheDocument()
  })

  it('đặt thuộc tính inputMode="text" để bàn phím điện thoại gõ được ký tự k/tr', () => {
    render(<MoneyInput value={null} onChange={vi.fn()} aria-label="Số tiền" />)

    expect(screen.getByLabelText('Số tiền')).toHaveAttribute('inputmode', 'text')
  })

  it('cộng biểu thức nhiều số hạng và hiển thị tổng đã định dạng', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} aria-label="Số tiền" />)

    await user.type(screen.getByLabelText('Số tiền'), '45k+35k')

    expect(onChange).toHaveBeenLastCalledWith(80000)
    expect(screen.getByText('= 80.000đ')).toBeInTheDocument()
  })

  it('nối phép cộng vào giá trị ban đầu đang được hiển thị', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={80000} onChange={onChange} aria-label="Số tiền" />)

    await user.type(screen.getByLabelText('Số tiền'), '+15k')

    expect(onChange).toHaveBeenLastCalledWith(95000)
    expect(screen.getByText('= 95.000đ')).toBeInTheDocument()
  })

  it('gợi ý khi biểu thức đang dở và báo lỗi sau khi rời ô nhập', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const onInvalidChange = vi.fn()
    render(
      <MoneyInput
        value={null}
        onChange={onChange}
        onInvalidChange={onInvalidChange}
        aria-label="Số tiền"
      />,
    )
    const input = screen.getByLabelText('Số tiền')

    await user.type(input, '45k+')

    expect(screen.getByText('Nhập tiếp số tiền...')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'false')
    expect(onInvalidChange).toHaveBeenLastCalledWith(true)
    expect(onChange).toHaveBeenLastCalledWith(null)

    fireEvent.blur(input)

    expect(screen.getByRole('alert')).toHaveTextContent('Số tiền không hợp lệ')
    expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  it('báo lỗi cho biểu thức có kết quả âm', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MoneyInput value={null} onChange={onChange} aria-label="Số tiền" />)

    await user.type(screen.getByLabelText('Số tiền'), '50k-60k')

    expect(screen.getByRole('alert')).toHaveTextContent('Số tiền không hợp lệ')
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})
