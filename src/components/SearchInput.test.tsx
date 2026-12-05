// @vitest-environment jsdom
/**
 * Kiểm thử component `SearchInput` trên jsdom:
 * nhập liệu, hiển thị/bấm nút xóa nhanh giữ focus, phím `Escape`, và chặn phím `Enter` submit form cha.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SearchInput } from './SearchInput'

afterEach(() => {
  cleanup()
})

/** Wrapper controlled để kiểm thử đầy đủ vòng đời nhập và xóa từ khóa. */
function ControlledSearch({
  initial = '',
  onSubmit,
}: {
  initial?: string
  onSubmit?: () => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.()
      }}
    >
      <SearchInput
        value={value}
        onChange={setValue}
        placeholder="Tìm kiếm..."
        ariaLabel="Tìm kiếm bạn bè"
      />
    </form>
  )
}

describe('SearchInput', () => {
  it('cập nhật giá trị khi gõ và ẩn/hiện nút xóa nhanh đúng trạng thái', async () => {
    const user = userEvent.setup()
    render(<ControlledSearch />)

    const searchbox = screen.getByRole('searchbox', { name: 'Tìm kiếm bạn bè' })
    expect(screen.queryByRole('button', { name: 'Xóa từ khóa tìm kiếm' })).not.toBeInTheDocument()

    await user.type(searchbox, 'Sang')
    expect(searchbox).toHaveValue('Sang')

    const clearButton = screen.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' })
    await user.click(clearButton)

    expect(searchbox).toHaveValue('')
    expect(searchbox).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Xóa từ khóa tìm kiếm' })).not.toBeInTheDocument()
  })

  it('xóa từ khóa khi nhấn phím Escape', async () => {
    const user = userEvent.setup()
    render(<ControlledSearch initial="Phụng" />)

    const searchbox = screen.getByRole('searchbox', { name: 'Tìm kiếm bạn bè' })
    await user.click(searchbox)
    await user.keyboard('{Escape}')

    expect(searchbox).toHaveValue('')
  })

  it('chặn phím Enter để không submit nhầm biểu mẫu bọc ngoài', async () => {
    const user = userEvent.setup()
    const handleSubmit = vi.fn()
    render(<ControlledSearch onSubmit={handleSubmit} />)

    const searchbox = screen.getByRole('searchbox', { name: 'Tìm kiếm bạn bè' })
    await user.type(searchbox, 'Chung{Enter}')

    expect(handleSubmit).not.toHaveBeenCalled()
    expect(searchbox).toHaveValue('Chung')
  })
})
