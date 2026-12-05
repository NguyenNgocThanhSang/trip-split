/**
 * Ô nhập tìm kiếm dùng chung theo chuẩn mobile-first (chiều cao tối thiểu 44px),
 * tích hợp biểu tượng kính lúp, nút xóa nhanh và chặn phím Enter làm submit nhầm biểu mẫu cha.
 */
import { type KeyboardEvent, useRef } from 'react'
import { Search, X } from 'lucide-react'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'

/** Props của component `SearchInput`. */
export interface SearchInputProps {
  /** Thuộc tính `id` tùy chọn gắn vào thẻ `<input>` để liên kết `<Label htmlFor>`. */
  id?: string
  /** Giá trị từ khóa tìm kiếm hiện tại (controlled). */
  value: string
  /** Callback được gọi mỗi khi nội dung tìm kiếm thay đổi hoặc bị xóa. */
  onChange: (value: string) => void
  /** Chuỗi gợi ý hiển thị khi ô tìm kiếm trống. */
  placeholder?: string
  /** Nhãn truy cập (`aria-label`) bắt buộc cho ô tìm kiếm. */
  ariaLabel: string
  /** Nhãn truy cập (`aria-label`) cho nút xóa nhanh từ khóa. */
  clearLabel?: string
  /** Lớp CSS bổ sung cho khung `InputGroup` bên ngoài. */
  className?: string
}

/**
 * Ô tìm kiếm gọn nhẹ dùng `InputGroup` của shadcn/ui, hỗ trợ nút xóa nhanh và phím `Escape`.
 * Chặn hành vi mặc định của phím `Enter` để khi gõ trên bàn phím di động không vô tình gửi form bọc ngoài.
 *
 * @param props - Thuộc tính ô tìm kiếm (`value`, `onChange`, `ariaLabel`, `placeholder`, `clearLabel`)
 * @returns Thành phần ô tìm kiếm chuẩn mobile-first
 */
export function SearchInput({
  id,
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearLabel = 'Xóa từ khóa tìm kiếm',
  className,
}: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  /**
   * Xử lý phím tắt trên ô tìm kiếm:
   * - `Enter`: chặn submit nhầm khi nằm trong `<form>` (vd. trang tạo/sửa chuyến đi).
   * - `Escape`: xóa nhanh từ khóa hiện có.
   *
   * @param event - Sự kiện nhấn phím từ thẻ `<input>`
   */
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      return
    }
    if (event.key === 'Escape' && value.length > 0) {
      event.preventDefault()
      onChange('')
    }
  }

  /**
   * Xóa từ khóa tìm kiếm và đưa con trỏ quay lại ô nhập để người dùng gõ tiếp ngay.
   */
  function handleClear() {
    onChange('')
    inputRef.current?.focus()
  }

  return (
    // Dùng min-h-11 thay cho h-11 để ghi đè lớp h-8 mặc định của InputGroup/Input (repo dùng `cn` không có tailwind-merge)
    <InputGroup className={className ? `min-h-11 ${className}` : 'min-h-11'}>
      <InputGroupAddon align="inline-start">
        <Search className="size-4" aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        id={id}
        type="text"
        role="searchbox"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        className="min-h-11"
      />
      {value.length > 0 && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            aria-label={clearLabel}
            onClick={handleClear}
          >
            <X className="size-4" aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}
