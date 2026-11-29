/**
 * Màn hình đăng nhập TripSplit (`/login`).
 * Xử lý 4 trạng thái từ `useAuth()`: đang kiểm tra, chưa đăng nhập (hỗ trợ Google Popup hoặc cảnh báo WebView Zalo/Messenger),
 * tài khoản chưa xác thực email (`unverified`) và đã đăng nhập hợp lệ (`verified` → chuyển về `?next=` an toàn).
 */
import { ArrowLeft, Copy, ExternalLink, LogIn, LogOut, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { getAuthErrorMessage, signInWithGoogle, signOut, useAuth } from '@/data/auth'
import { isEmbeddedWebView, sanitizeNextPath } from '@/lib/authUtils'
import { logError, logWarn } from '@/lib/logger'

/**
 * Trang đăng nhập TripSplit bằng Google Sign-In.
 * Tự động chuyển tới `?next=` (hoặc `/trips`) khi tài khoản đã xác thực email.
 *
 * @returns Giao diện đăng nhập, cảnh báo WebView/tài khoản chưa xác thực hoặc điều hướng sang trang đích
 */
export function AdminLogin() {
  const auth = useAuth()
  const [searchParams] = useSearchParams()
  const [isSubmitting, setIsSubmitting] = useState(false)

  const nextPath = sanitizeNextPath(searchParams.get('next'))
  const inEmbeddedWebView = isEmbeddedWebView(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
  )

  // Đã đăng nhập và xác thực email -> đi thẳng tới trang đích hợp lệ
  if (auth.status === 'verified') {
    return <Navigate to={nextPath} replace />
  }

  /**
   * Kích hoạt popup đăng nhập Google và thông báo lỗi bằng toast tiếng Việt nếu thất bại.
   */
  async function handleSignIn() {
    setIsSubmitting(true)
    try {
      await signInWithGoogle()
    } catch (error) {
      const message = getAuthErrorMessage(error)
      if (message.includes('đóng cửa sổ')) {
        logWarn('auth.signIn', message)
      } else {
        logError('auth.signIn', error)
      }
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Sao chép URL trang đăng nhập hiện tại khi người dùng mở trong WebView Zalo/Messenger để dán vào Safari/Chrome.
   */
  async function handleCopyLoginLink() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      toast.success('Đã copy link! Hãy mở bằng Safari hoặc Chrome để đăng nhập Google.')
    } catch (error) {
      logWarn('auth.copyLoginLink', 'Không copy được link trong WebView', {
        reason: error instanceof Error ? error.message : String(error),
      })
      toast.error('Không thể copy tự động. Hãy sao chép đường dẫn từ thanh địa chỉ.')
    }
  }

  /**
   * Đăng xuất tài khoản chưa xác thực email để người dùng chọn tài khoản khác.
   */
  async function handleSignOut() {
    setIsSubmitting(true)
    try {
      await signOut()
      toast.success('Đã đăng xuất.')
    } catch (error) {
      logError('auth.signOut', error)
      toast.error('Không thể đăng xuất lúc này. Vui lòng thử lại.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col justify-center gap-4 p-4">
      <Card>
        <CardHeader>
          <CardTitle>Đăng nhập TripSplit</CardTitle>
          <CardDescription>
            Đăng nhập bằng tài khoản Google để tạo chuyến đi riêng, quản lý danh bạ bạn bè và cài đặt chia tiền.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {auth.status === 'loading' && (
            <div className="flex flex-col gap-3" aria-busy="true">
              <Skeleton className="h-11 w-full rounded-lg" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )}

          {auth.status === 'signed-out' &&
            (inEmbeddedWebView ? (
              <div className="flex flex-col gap-3">
                <Alert>
                  <ExternalLink />
                  <AlertTitle>Trình duyệt trong Zalo/Messenger chặn đăng nhập Google</AlertTitle>
                  <AlertDescription>
                    Hãy bấm sao chép liên kết bên dưới và mở bằng Safari hoặc Chrome để đăng nhập an toàn.
                  </AlertDescription>
                </Alert>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  onClick={() => void handleCopyLoginLink()}
                >
                  <Copy />
                  Copy link, mở bằng Safari/Chrome
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                className="min-h-11 w-full"
                onClick={() => void handleSignIn()}
                disabled={isSubmitting}
              >
                <LogIn />
                {isSubmitting ? 'Đang mở đăng nhập Google...' : 'Tiếp tục với Google'}
              </Button>
            ))}

          {auth.status === 'unverified' && (
            <>
              <Alert variant="destructive">
                <ShieldAlert />
                <AlertTitle>Tài khoản này chưa xác thực email</AlertTitle>
                <AlertDescription>
                  {auth.user.email
                    ? `Tài khoản ${auth.user.email} chưa xác thực địa chỉ email nên chưa thể tạo hoặc quản lý chuyến đi.`
                    : 'Tài khoản này chưa xác thực địa chỉ email nên chưa thể tạo hoặc quản lý chuyến đi.'}
                </AlertDescription>
              </Alert>

              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                onClick={() => void handleSignOut()}
                disabled={isSubmitting}
              >
                <LogOut />
                {isSubmitting ? 'Đang đăng xuất...' : 'Đăng xuất'}
              </Button>
            </>
          )}
        </CardContent>

        <CardFooter>
          <Button asChild variant="ghost" className="min-h-11 w-full">
            <Link to="/">
              <ArrowLeft />
              Về trang chủ
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}
