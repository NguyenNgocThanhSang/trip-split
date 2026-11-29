// @vitest-environment jsdom
/**
 * Kiểm thử trang danh sách chuyến đi của Admin (`AdminTrips`) trên môi trường jsdom.
 * Kiểm tra hộp đồng bộ dữ liệu đa người dùng (PR-A): đếm chuyến thiếu `ownerUid`,
 * khóa nút khi đang chạy, hiển thị hậu kiểm khớp/lệch và báo lỗi khi thất bại.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdmin } from '@/data/auth'
import { type LegacySyncReport, syncLegacyDataForAdmin } from '@/data/migration'
import { useTripList } from '@/data/trips'
import type { Trip } from '@/data/types'
import { AdminTrips } from './AdminTrips'

vi.mock('@/data/firebase', () => ({
  db: {},
}))

vi.mock('@/data/auth', () => ({
  useAdmin: vi.fn(),
  signOut: vi.fn(),
}))

vi.mock('@/data/trips', () => ({
  useTripList: vi.fn(),
  updateTrip: vi.fn(),
}))

vi.mock('@/data/migration', () => ({
  syncLegacyDataForAdmin: vi.fn(),
}))

const mockUseAdmin = vi.mocked(useAdmin)
const mockUseTripList = vi.mocked(useTripList)
const mockSyncLegacyDataForAdmin = vi.mocked(syncLegacyDataForAdmin)

const ts = {} as Trip['createdAt']

function makeTrip(id: string, name: string, ownerUid?: string): Trip {
  return {
    id,
    name,
    ownerUid,
    members: [
      { id: 'sang', name: 'Sang', hasStaticQr: false },
      { id: 'chung', name: 'Chung', hasStaticQr: false },
    ],
    memberIds: ['sang', 'chung'],
    allowGuestExpenses: false,
    locked: false,
    createdAt: ts,
    updatedAt: ts,
  }
}

beforeEach(() => {
  mockUseAdmin.mockReturnValue({ status: 'admin', uid: 'admin-uid-123' })
  mockUseTripList.mockReturnValue({
    status: 'ok',
    trips: [makeTrip('t1', 'Đà Lạt cũ'), makeTrip('t2', 'Phú Quốc mới', 'admin-uid-123')],
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AdminTrips — Hộp đồng bộ dữ liệu đa người dùng (PR-A)', () => {
  it('hiển thị số chuyến đang thiếu ownerUid và ẩn hộp đồng bộ nếu không phải admin', () => {
    const { rerender } = render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    expect(screen.getByText(/đồng bộ dữ liệu đa người dùng/i)).toBeInTheDocument()
    expect(screen.getByText(/1 chuyến chưa gắn ownerUid/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /đồng bộ chuyến đi & danh bạ/i })).toBeEnabled()

    mockUseAdmin.mockReturnValue({ status: 'not-admin', email: 'other@example.com' })
    rerender(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )
    expect(screen.queryByText(/đồng bộ dữ liệu đa người dùng/i)).not.toBeInTheDocument()
  })

  it('khóa nút trong khi đang đồng bộ và hiển thị kết quả hậu kiểm khớp 1-1 khi hoàn tất', async () => {
    const user = userEvent.setup()
    let resolveSync: (value: LegacySyncReport) => void = () => {}
    mockSyncLegacyDataForAdmin.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSync = resolve
        }),
    )

    render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    const syncButton = screen.getByRole('button', { name: /đồng bộ chuyến đi & danh bạ/i })
    await user.click(syncButton)

    expect(syncButton).toBeDisabled()
    expect(mockSyncLegacyDataForAdmin).toHaveBeenCalledTimes(1)
    expect(mockSyncLegacyDataForAdmin).toHaveBeenCalledWith(expect.anything(), 'admin-uid-123')

    resolveSync({
      tripsClaimed: 1,
      friendsWritten: 5,
      friendsRemoved: 0,
      totalTrips: 2,
      missingOwnerTripsCount: 0,
      legacyFriendsCount: 5,
      mirroredFriendsCount: 5,
      friendsMatched: true,
    })

    await waitFor(() => {
      expect(syncButton).toBeEnabled()
    })
    expect(screen.getByText(/chuyến thiếu ownerUid:\s*0 \/ 2/i)).toBeInTheDocument()
    expect(screen.getByText(/5 ↔ 5.*đã khớp/i)).toBeInTheDocument()
  })

  it('hiển thị cảnh báo khi hậu kiểm bị lệch hoặc đồng bộ ném lỗi', async () => {
    const user = userEvent.setup()
    mockSyncLegacyDataForAdmin.mockResolvedValueOnce({
      tripsClaimed: 0,
      friendsWritten: 3,
      friendsRemoved: 0,
      totalTrips: 2,
      missingOwnerTripsCount: 1,
      legacyFriendsCount: 3,
      mirroredFriendsCount: 2,
      friendsMatched: false,
    })

    render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    const syncButton = screen.getByRole('button', { name: /đồng bộ chuyến đi & danh bạ/i })
    await user.click(syncButton)

    await waitFor(() => {
      expect(screen.getByText(/chuyến thiếu ownerUid:\s*1 \/ 2/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/3 ↔ 2.*lệch dữ liệu/i)).toBeInTheDocument()

    mockSyncLegacyDataForAdmin.mockRejectedValueOnce(new Error('permission-denied'))
    await user.click(syncButton)

    await waitFor(() => {
      expect(screen.getByText(/không thể đồng bộ dữ liệu/i)).toBeInTheDocument()
    })
  })
})
