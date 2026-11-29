/**
 * Khai báo router khung và layout mobile-first tối đa 480px cho ứng dụng TripSplit.
 * Gắn trang chủ, trang chuyến đi công khai `/t/:tripId`, màn hình đăng nhập `/login`,
 * các route cá nhân được bảo vệ bởi `AdminGuard` (`/trips/*`, `/friends`) và redirect tương thích ngược `/admin/*`.
 */
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AdminGuard } from '@/components/AdminGuard'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Toaster } from '@/components/ui/sonner'
import { AdminFriends } from '@/pages/AdminFriends'
import { AdminLogin } from '@/pages/AdminLogin'
import { AdminTripEdit } from '@/pages/AdminTripEdit'
import { AdminTrips } from '@/pages/AdminTrips'
import { HomePage } from '@/pages/HomePage'
import { NotFound } from '@/pages/NotFound'
import { TripPage } from '@/pages/TripPage'

/**
 * Chuyển hướng các đường dẫn `/admin` và `/admin/*` cũ sang đường dẫn mới (`/login`, `/trips/*`, `/friends`)
 * mà vẫn giữ nguyên tham số động và `location.search` (B4).
 *
 * @returns Thẻ `<Navigate replace />` trỏ tới đường dẫn mới tương ứng
 */
export function LegacyAdminRedirect() {
  const location = useLocation()
  const suffix = location.pathname.replace(/^\/admin\/?/, '')
  const targetPath = suffix ? `/${suffix}` : '/login'

  return <Navigate to={{ pathname: targetPath, search: location.search }} replace />
}

/**
 * Cây định tuyến chính của ứng dụng TripSplit (tách riêng khỏi `BrowserRouter` để kiểm thử bằng `MemoryRouter`).
 *
 * @returns Toàn bộ các route công khai, route bảo vệ và chuyển hướng tương thích ngược
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/t/:tripId" element={<TripPage />} />
      <Route path="/login" element={<AdminLogin />} />

      {/* Bảo vệ mọi route quản lý chuyến đi và danh bạ cá nhân bằng AdminGuard */}
      <Route element={<AdminGuard />}>
        <Route path="/trips" element={<AdminTrips />} />
        <Route path="/trips/new" element={<AdminTripEdit />} />
        <Route path="/trips/:tripId" element={<AdminTripEdit />} />
        <Route path="/friends" element={<AdminFriends />} />
      </Route>

      {/* Giữ tương thích ngược cho bookmark /admin cũ */}
      <Route path="/admin" element={<LegacyAdminRedirect />} />
      <Route path="/admin/*" element={<LegacyAdminRedirect />} />

      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

/**
 * Component gốc chứa bộ định tuyến (router) và vùng hiển thị thông báo toast toàn cục.
 *
 * @returns Cây giao diện chính của ứng dụng TripSplit
 */
export function App() {
  return (
    <BrowserRouter>
      {/* Giới hạn chiều rộng 480px và canh giữa theo chuẩn mobile-first (DESIGN.md §9) */}
      <main className="mx-auto max-w-[480px] min-h-dvh">
        <ErrorBoundary>
          <AppRoutes />
        </ErrorBoundary>
      </main>
      <Toaster />
    </BrowserRouter>
  )
}

export default App
