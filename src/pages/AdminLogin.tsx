/**
 * Màn hình đăng nhập & đăng ký TripSplit (`/login`).
 * Xử lý đủ 4 trạng thái từ `useAuth()`:
 * - `loading`: hiển thị Skeleton;
 * - `signed-out`: `Tabs` Đăng nhập / Đăng ký bằng Email + Mật khẩu, Quên mật khẩu, và Đăng nhập Google (trên WebView Zalo/Messenger giữ form Email/Mật khẩu, chỉ thay nút Google bằng hướng dẫn mở Safari/Chrome — §6.2);
 * - `unverified`: màn hình chờ xác thực email đầy đủ (kiểm tra lại thủ công + tự động qua `visibilitychange` throttle 3s, gửi lại cooldown 60s, nhắc Thư rác/Quảng cáo, Đăng xuất — §4.2, §6.2);
 * - `verified`: điều hướng về `?next=` đã lọc chống Open Redirect (`sanitizeNextPath`).
 */
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  LogIn,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  getAuthErrorMessage,
  refreshEmailVerification,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOut,
  signUpWithEmail,
  useAuth,
} from '@/data/auth'
import { isEmbeddedWebView, sanitizeNextPath } from '@/lib/authUtils'
import { logError, logWarn } from '@/lib/logger'

const AUTO_CHECK_THROTTLE_MS = 3000
const RESEND_COOLDOWN_SECONDS = 60

/**
 * Trang đăng nhập, đăng ký và chờ xác thực email của TripSplit (`/login`).
 * Tự động chuyển tới `?next=` (hoặc `/trips`) ngay khi `useAuth()` xác nhận JWT có `email_verified === true`.
 *
 * @returns Giao diện xác thực tương ứng trạng thái phiên đăng nhập hiện tại
 */
export function AdminLogin() {
  const auth = useAuth()
  const [searchParams] = useSearchParams()

  const [authTab, setAuthTab] = useState<'login' | 'register'>('login')
  const [showForgotPassword, setShowForgotPassword] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [resetNotice, setResetNotice] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCheckingVerification, setIsCheckingVerification] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  const lastAutoCheckRef = useRef(0)
  const isAutoCheckingRef = useRef(false)

  const nextPath = sanitizeNextPath(searchParams.get('next'))
  const inEmbeddedWebView = isEmbeddedWebView(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
  )

  // Đếm ngược thời gian khóa nút "Gửi lại email xác thực" để tránh chạm hạn mức spam email của Firebase
  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendCooldown])

  // Trên điện thoại, khi người dùng mở app Mail bấm link xác thực rồi quay lại tab trình duyệt, tự kiểm tra lại (§4.2 #4)
  useEffect(() => {
    if (auth.status !== 'unverified') return

    function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastAutoCheckRef.current < AUTO_CHECK_THROTTLE_MS) return
      if (isAutoCheckingRef.current) return

      lastAutoCheckRef.current = now
      isAutoCheckingRef.current = true
      void refreshEmailVerification()
        .catch((error) => {
          // Chạy ngầm khi đổi app: chỉ ghi log cảnh báo để không làm phiền bằng toast lỗi khi mạng vừa nối lại
          logWarn('auth.autoRefreshVerification', 'Không tự kiểm tra được xác thực email', {
            reason: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(() => {
          isAutoCheckingRef.current = false
        })
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [auth.status])

  // Đã đăng nhập và xác thực email -> đi thẳng tới trang đích hợp lệ
  if (auth.status === 'verified') {
    return <Navigate to={nextPath} replace />
  }

  /**
   * Kích hoạt popup đăng nhập Google và thông báo lỗi bằng toast tiếng Việt nếu thất bại.
   */
  async function handleGoogleSignIn() {
    setFormError(null)
    setIsSubmitting(true)
    try {
      await signInWithGoogle()
    } catch (error) {
      const message = getAuthErrorMessage(error)
      if (message.includes('đóng cửa sổ')) {
        logWarn('auth.signInGoogle', message)
      } else {
        logError('auth.signInGoogle', error)
      }
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Xử lý đăng nhập bằng Email và Mật khẩu.
   *
   * @param event - Sự kiện submit form
   */
  async function handleEmailSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (!email.trim()) {
      setFormError('Vui lòng nhập địa chỉ email.')
      return
    }
    if (!password) {
      setFormError('Vui lòng nhập mật khẩu.')
      return
    }

    setIsSubmitting(true)
    try {
      await signInWithEmail(email, password)
    } catch (error) {
      const message = getAuthErrorMessage(error)
      logError('auth.signInEmail', error)
      setFormError(message)
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Xử lý đăng ký tài khoản mới bằng Email + Mật khẩu và gửi email xác thực.
   *
   * @param event - Sự kiện submit form
   */
  async function handleEmailSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (!email.trim()) {
      setFormError('Vui lòng nhập địa chỉ email.')
      return
    }
    if (password.length < 6) {
      setFormError('Mật khẩu cần có ít nhất 6 ký tự.')
      return
    }
    if (password !== confirmPassword) {
      setFormError('Mật khẩu xác nhận không khớp.')
      return
    }

    setIsSubmitting(true)
    try {
      const result = await signUpWithEmail(email, password)
      if (!result.verificationEmailSent) {
        toast.error(
          result.verificationErrorMessage ??
            'Đã tạo tài khoản nhưng chưa gửi được email xác thực. Hãy thử bấm gửi lại.',
        )
      } else {
        toast.success('Đã tạo tài khoản! Vui lòng kiểm tra email để xác thực.')
      }
    } catch (error) {
      const message = getAuthErrorMessage(error)
      logError('auth.signUpEmail', error)
      setFormError(message)
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Gửi email đặt lại mật khẩu và hiển thị thông báo trung tính nhắc kiểm tra Thư rác/Quảng cáo.
   *
   * @param event - Sự kiện submit form
   */
  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    setResetNotice(null)

    if (!email.trim()) {
      setFormError('Vui lòng nhập địa chỉ email để khôi phục mật khẩu.')
      return
    }

    setIsSubmitting(true)
    try {
      await sendPasswordReset(email)
      setResetNotice(
        'Nếu email đã đăng ký bằng mật khẩu, liên kết đặt lại mật khẩu đã được gửi. Vui lòng kiểm tra cả mục Thư rác (Spam) hoặc Quảng cáo.',
      )
    } catch (error) {
      const message = getAuthErrorMessage(error)
      logError('auth.sendPasswordReset', error)
      setFormError(message)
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
   * Kiểm tra lại trạng thái xác thực email theo thao tác bấm nút của người dùng.
   */
  async function handleRefreshVerification() {
    setIsCheckingVerification(true)
    try {
      const verified = await refreshEmailVerification()
      if (verified) {
        toast.success('Email đã được xác thực!')
      } else {
        toast.info('Chưa thấy xác thực email. Hãy mở hộp thư bấm liên kết rồi thử lại.')
      }
    } catch (error) {
      logError('auth.refreshEmailVerification', error)
      toast.error(getAuthErrorMessage(error))
    } finally {
      setIsCheckingVerification(false)
    }
  }

  /**
   * Gửi lại email xác thực và kích hoạt bộ đếm ngược cooldown 60 giây.
   */
  async function handleResendVerification() {
    setIsSubmitting(true)
    try {
      await resendVerificationEmail()
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
      toast.success('Đã gửi lại email xác thực. Hãy kiểm tra cả mục Thư rác (Spam).')
    } catch (error) {
      logError('auth.resendVerificationEmail', error)
      toast.error(getAuthErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Đăng xuất tài khoản chưa xác thực email để người dùng đổi tài khoản khác.
   */
  async function handleSignOut() {
    setIsSubmitting(true)
    try {
      await signOut()
      setResendCooldown(0)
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
            Đăng nhập bằng Email/Mật khẩu hoặc Google để tạo chuyến đi riêng, quản lý danh bạ bạn bè và cài đặt chia tiền.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {auth.status === 'loading' && (
            <div className="flex flex-col gap-3" aria-busy="true">
              <Skeleton className="h-11 w-full rounded-lg" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )}

          {auth.status === 'signed-out' && (
            <>
              {showForgotPassword ? (
                <form
                  noValidate
                  onSubmit={(e) => void handlePasswordReset(e)}
                  className="flex flex-col gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <h2 className="text-base font-semibold">Quên mật khẩu</h2>
                    <p className="text-xs text-muted-foreground">
                      Nhập email bạn đã đăng ký bằng mật khẩu để nhận liên kết đặt lại mật khẩu mới.
                    </p>
                  </div>

                  {formError && (
                    <Alert variant="destructive">
                      <ShieldAlert />
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  )}

                  {resetNotice && (
                    <Alert>
                      <CheckCircle2 />
                      <AlertTitle>Đã tiếp nhận yêu cầu</AlertTitle>
                      <AlertDescription>{resetNotice}</AlertDescription>
                    </Alert>
                  )}

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="reset-email">Email</Label>
                    <Input
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder="ban@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={isSubmitting}
                      className="min-h-11"
                    />
                  </div>

                  <Button type="submit" className="min-h-11 w-full" disabled={isSubmitting}>
                    {isSubmitting ? 'Đang gửi email...' : 'Gửi email đặt lại mật khẩu'}
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 w-full"
                    disabled={isSubmitting}
                    onClick={() => {
                      setShowForgotPassword(false)
                      setFormError(null)
                      setResetNotice(null)
                    }}
                  >
                    Quay lại đăng nhập
                  </Button>
                </form>
              ) : (
                <>
                  <Tabs
                    value={authTab}
                    onValueChange={(value) => {
                      setAuthTab(value === 'register' ? 'register' : 'login')
                      setFormError(null)
                      setPassword('')
                      setConfirmPassword('')
                    }}
                  >
                    <TabsList className="grid h-11 w-full grid-cols-2">
                      <TabsTrigger value="login" className="min-h-10">
                        Đăng nhập
                      </TabsTrigger>
                      <TabsTrigger value="register" className="min-h-10">
                        Đăng ký
                      </TabsTrigger>
                    </TabsList>

                    {formError && (
                      <Alert variant="destructive" className="mt-3">
                        <ShieldAlert />
                        <AlertDescription>{formError}</AlertDescription>
                      </Alert>
                    )}

                    <TabsContent value="login" className="mt-3">
                      <form
                        noValidate
                        onSubmit={(e) => void handleEmailSignIn(e)}
                        className="flex flex-col gap-3"
                      >
                        <div className="flex flex-col gap-2">
                          <Label htmlFor="login-email">Email</Label>
                          <Input
                            id="login-email"
                            type="email"
                            autoComplete="email"
                            inputMode="email"
                            placeholder="ban@example.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            disabled={isSubmitting}
                            className="min-h-11"
                          />
                        </div>

                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="login-password">Mật khẩu</Label>
                            <button
                              type="button"
                              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                              onClick={() => {
                                setShowForgotPassword(true)
                                setFormError(null)
                                setResetNotice(null)
                              }}
                            >
                              Quên mật khẩu?
                            </button>
                          </div>
                          <Input
                            id="login-password"
                            type="password"
                            autoComplete="current-password"
                            placeholder="Nhập mật khẩu"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            disabled={isSubmitting}
                            className="min-h-11"
                          />
                        </div>

                        <Button type="submit" className="min-h-11 w-full" disabled={isSubmitting}>
                          {isSubmitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
                        </Button>
                      </form>
                    </TabsContent>

                    <TabsContent value="register" className="mt-3">
                      <form
                        noValidate
                        onSubmit={(e) => void handleEmailSignUp(e)}
                        className="flex flex-col gap-3"
                      >
                        <div className="flex flex-col gap-2">
                          <Label htmlFor="register-email">Email</Label>
                          <Input
                            id="register-email"
                            type="email"
                            autoComplete="email"
                            inputMode="email"
                            placeholder="ban@example.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            disabled={isSubmitting}
                            className="min-h-11"
                          />
                        </div>

                        <div className="flex flex-col gap-2">
                          <Label htmlFor="register-password">Mật khẩu</Label>
                          <Input
                            id="register-password"
                            type="password"
                            autoComplete="new-password"
                            placeholder="Tối thiểu 6 ký tự"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            disabled={isSubmitting}
                            className="min-h-11"
                          />
                        </div>

                        <div className="flex flex-col gap-2">
                          <Label htmlFor="register-confirm-password">Nhập lại mật khẩu</Label>
                          <Input
                            id="register-confirm-password"
                            type="password"
                            autoComplete="new-password"
                            placeholder="Nhập lại mật khẩu"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            disabled={isSubmitting}
                            className="min-h-11"
                          />
                        </div>

                        <Button type="submit" className="min-h-11 w-full" disabled={isSubmitting}>
                          {isSubmitting ? 'Đang tạo tài khoản...' : 'Tạo tài khoản'}
                        </Button>
                      </form>
                    </TabsContent>
                  </Tabs>

                  <div className="relative flex items-center gap-3 py-1">
                    <Separator className="flex-1" />
                    <span className="text-xs text-muted-foreground">hoặc</span>
                    <Separator className="flex-1" />
                  </div>

                  {inEmbeddedWebView ? (
                    <div className="flex flex-col gap-3">
                      <Alert>
                        <ExternalLink />
                        <AlertTitle>Trình duyệt trong Zalo/Messenger chặn đăng nhập Google</AlertTitle>
                        <AlertDescription>
                          Bạn vẫn có thể dùng Email/Mật khẩu ở trên, hoặc mở bằng Safari/Chrome nếu muốn đăng nhập Google.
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
                      variant="outline"
                      className="min-h-11 w-full"
                      onClick={() => void handleGoogleSignIn()}
                      disabled={isSubmitting}
                    >
                      <LogIn />
                      {isSubmitting ? 'Đang mở đăng nhập Google...' : 'Tiếp tục với Google'}
                    </Button>
                  )}
                </>
              )}
            </>
          )}

          {auth.status === 'unverified' && (
            <div className="flex flex-col gap-3">
              <Alert>
                <MailCheck />
                <AlertTitle>Xác thực email để tiếp tục</AlertTitle>
                <AlertDescription>
                  {auth.user.email
                    ? `Chúng tôi cần xác thực địa chỉ ${auth.user.email} trước khi bạn tạo hoặc quản lý chuyến đi.`
                    : 'Tài khoản này chưa xác thực địa chỉ email nên chưa thể tạo hoặc quản lý chuyến đi.'}
                </AlertDescription>
              </Alert>

              <p className="text-xs text-muted-foreground">
                Hãy mở email gửi từ <span className="font-medium">noreply@...firebaseapp.com</span> và bấm vào liên kết xác thực. Nếu chưa thấy, hãy kiểm tra mục <span className="font-medium">Thư rác (Spam) / Quảng cáo</span>.
              </p>

              <Button
                type="button"
                className="min-h-11 w-full"
                onClick={() => void handleRefreshVerification()}
                disabled={isCheckingVerification || isSubmitting}
              >
                <RefreshCw />
                {isCheckingVerification
                  ? 'Đang kiểm tra xác thực...'
                  : 'Tôi đã xác thực email — Tiếp tục'}
              </Button>

              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                onClick={() => void handleResendVerification()}
                disabled={isSubmitting || resendCooldown > 0}
              >
                {resendCooldown > 0
                  ? `Gửi lại sau (${resendCooldown}s)`
                  : 'Gửi lại email xác thực'}
              </Button>

              <Button
                type="button"
                variant="ghost"
                className="min-h-11 w-full"
                onClick={() => void handleSignOut()}
                disabled={isSubmitting}
              >
                <LogOut />
                {isSubmitting ? 'Đang đăng xuất...' : 'Đăng xuất'}
              </Button>
            </div>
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
