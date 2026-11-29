/**
 * Component bảo vệ toàn bộ các route cá nhân (`/trips/*`, `/friends`).
 * Chờ kiểm tra phiên đăng nhập bằng Skeleton và chuyển hướng người chưa xác thực về `/login?next=...`.
 */
import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/data/auth'

/**
 * Props của component `AdminGuard`.
 */
export interface AdminGuardProps {
  /** Nội dung con tùy chọn; nếu không truyền sẽ render `<Outlet />` cho các route lồng nhau. */
  children?: ReactNode
}

/**
 * Bọc các màn hình yêu cầu tài khoản đã đăng nhập và xác thực email (`status === 'verified'`).
 * - `loading`: hiển thị khung xương (Skeleton) để tránh chớp màn hình đăng nhập.
 * - `signed-out` hoặc `unverified`: chuyển hướng về `/login` kèm `?next=` để quay lại đúng trang sau khi đăng nhập.
 * - `verified`: hiển thị nội dung trang được bảo vệ.
 *
 * @param props Props chứa `children` tùy chọn
 * @returns Giao diện chờ, thẻ `<Navigate>` hoặc nội dung được phép truy cập
 */
export function AdminGuard({ children }: AdminGuardProps) {
  const auth = useAuth()
  const location = useLocation()

  if (auth.status === 'loading') {
    return (
      <div
        className="flex flex-col gap-4 p-4"
        aria-busy="true"
        aria-label="Đang kiểm tra phiên đăng nhập"
      >
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    )
  }

  if (auth.status !== 'verified') {
    const nextTarget = `${location.pathname}${location.search}`
    return <Navigate to={`/login?next=${encodeURIComponent(nextTarget)}`} replace />
  }

  return <>{children ?? <Outlet />}</>
}
