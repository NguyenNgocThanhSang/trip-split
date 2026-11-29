/**
 * Lớp xác thực người dùng đa tài khoản dùng Firebase Auth (Google Sign-In và Email/Mật khẩu).
 * Theo dõi JWT claims qua `onIdTokenChanged` để phân biệt trạng thái chưa xác thực email (`unverified`)
 * và đã xác thực (`verified`), hỗ trợ gửi/kiểm tra email xác thực, đặt lại mật khẩu và chờ đồng bộ ngoại tuyến trước khi đăng xuất.
 */
import {
  type ActionCodeSettings,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth'
import { type Firestore, waitForPendingWrites } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { auth } from './firebase'

/** Thông tin tối thiểu của người dùng Firebase Auth dùng cho giao diện và truy vấn theo `uid`. */
export interface AuthUser {
  /** Firebase Auth UID duy nhất và bất biến của tài khoản. */
  uid: string
  /** Địa chỉ email của tài khoản (có thể `null` với một số nhà cung cấp). */
  email: string | null
  /** Tên hiển thị của người dùng (tùy chọn). */
  displayName: string | null
}

/**
 * Trạng thái xác thực ở phía giao diện.
 * Lưu ý: đây chỉ là trạng thái điều hướng UI; quyền đọc/ghi thực tế do `firestore.rules` kiểm soát.
 */
export type AuthState =
  | {
      /** Đang chờ Firebase Auth khôi phục phiên đăng nhập hoặc đọc token claims ban đầu. */
      status: 'loading'
    }
  | {
      /** Chưa có người dùng nào đăng nhập. */
      status: 'signed-out'
    }
  | {
      /** Đã đăng nhập nhưng JWT claim `email_verified` chưa là `true`. */
      status: 'unverified'
      /** Thông tin tài khoản hiện tại. */
      user: AuthUser
      /** Số phiên bản tăng dần mỗi lần `onIdTokenChanged` nhận token mới. */
      tokenRevision: number
    }
  | {
      /** Đã đăng nhập và đã xác thực email thành công (`email_verified === true`). */
      status: 'verified'
      /** Thông tin tài khoản đã xác thực. */
      user: AuthUser
      /** Số phiên bản tăng dần mỗi lần `onIdTokenChanged` nhận token mới để listener tự đăng ký lại khi đổi token. */
      tokenRevision: number
    }

/** Giao diện tối thiểu của Firebase `User` phục vụ unit test `resolveEmailVerified` không cần khởi tạo SDK. */
export interface TokenClaimUser {
  /** Cờ `emailVerified` trên đối tượng User trong bộ nhớ. */
  emailVerified: boolean
  /** Hàm lấy ID Token Result chứa claims thực tế trong JWT gửi lên Firestore. */
  getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }>
}

/** Giao diện tối thiểu của Firebase `User` phục vụ unit test `refreshUserEmailVerification` không cần khởi tạo SDK. */
export interface ReloadableAuthUser {
  /** Cờ `emailVerified` trên đối tượng User sau khi gọi `reload()`. */
  emailVerified: boolean
  /** Tải lại hồ sơ người dùng từ máy chủ Firebase Auth. */
  reload: () => Promise<void>
  /** Cấp lại JWT (`forceRefresh = true` để cập nhật claim `email_verified` ngay lập tức). */
  getIdToken: (forceRefresh?: boolean) => Promise<string>
}

/** Kết quả trả về sau khi đăng ký tài khoản mới bằng Email/Mật khẩu. */
export interface SignUpResult {
  /** `true` nếu email xác thực đã được gửi ngay sau khi tạo tài khoản. */
  verificationEmailSent: boolean
  /** Thông báo lỗi tiếng Việt nếu bước gửi email xác thực thất bại dù tài khoản đã được tạo. */
  verificationErrorMessage?: string
}

/**
 * Trích xuất mã lỗi Firebase (`code`) từ lỗi bất kỳ để dùng chung cho fallback và dịch thông báo.
 *
 * @param error - Đối tượng lỗi ném ra từ Firebase Auth SDK
 * @returns Chuỗi mã lỗi (vd. `'auth/invalid-credential'`) hoặc chuỗi rỗng nếu không có
 */
function getFirebaseErrorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : ''
}

/**
 * Suy luận `AuthState` thuần từ thông tin người dùng, cờ `isEmailVerified` và số phiên bản token.
 * Tách thành hàm thuần để unit test độc lập không cần Firebase SDK.
 *
 * @param user - Thông tin người dùng hiện tại hoặc `null` nếu chưa đăng nhập
 * @param isEmailVerified - Trạng thái xác thực email lấy từ JWT claims (hoặc fallback khi mất mạng)
 * @param tokenRevision - Số thứ tự phiên bản token hiện tại (`>= 0`)
 * @returns Trạng thái `AuthState` tương ứng
 */
export function authStateFor(
  user: AuthUser | null,
  isEmailVerified: boolean,
  tokenRevision: number,
): AuthState {
  if (user === null) {
    return { status: 'signed-out' }
  }
  if (!isEmailVerified) {
    return { status: 'unverified', user, tokenRevision }
  }
  return { status: 'verified', user, tokenRevision }
}

/**
 * Xác định trạng thái `email_verified` thực tế từ JWT claims gửi cho Firestore,
 * tránh race condition khi `user.reload()` cập nhật `user.emailVerified` trước lúc có JWT mới.
 * Nếu thiết bị mất mạng khiến `getIdTokenResult()` reject khi token hết hạn, fallback về `user.emailVerified`
 * để giao diện không bị kẹt vĩnh viễn ở trạng thái `loading` (Review Focus B1).
 *
 * @param user - Đối tượng người dùng Firebase Auth có `emailVerified` và `getIdTokenResult()`
 * @returns Promise trả về `true` nếu người dùng đã xác thực email
 */
export async function resolveEmailVerified(user: TokenClaimUser): Promise<boolean> {
  try {
    const tokenResult = await user.getIdTokenResult()
    return tokenResult.claims.email_verified === true
  } catch {
    // Mất mạng lúc token quá hạn khiến getIdTokenResult() reject -> rơi về user.emailVerified đã lưu cục bộ
    return user.emailVerified
  }
}

/**
 * Chuyển đổi mã lỗi Firebase Auth sang thông báo tiếng Việt dễ hiểu cho người dùng.
 *
 * @param error - Lỗi ném ra từ Firebase Auth SDK
 * @returns Chuỗi thông báo tiếng Việt phù hợp để hiển thị trên UI hoặc toast
 */
export function getAuthErrorMessage(error: unknown): string {
  const code = getFirebaseErrorCode(error)

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email hoặc mật khẩu không đúng. Nếu trước đây bạn dùng Google, hãy chọn "Tiếp tục với Google".'
    case 'auth/email-already-in-use':
      return 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập hoặc dùng Quên mật khẩu.'
    case 'auth/account-exists-with-different-credential':
      return 'Email này đã liên kết với phương thức đăng nhập khác. Hãy thử đăng nhập bằng Google hoặc mật khẩu cũ.'
    case 'auth/weak-password':
      return 'Mật khẩu cần có ít nhất 6 ký tự.'
    case 'auth/invalid-email':
      return 'Địa chỉ email không đúng định dạng.'
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return 'Hệ thống đang giới hạn gửi yêu cầu liên tiếp hoặc chạm hạn mức email trong ngày. Vui lòng thử lại sau.'
    case 'auth/unauthorized-domain':
      return 'Tên miền hiện tại chưa được cấp phép đăng nhập Google (bản xem trước chỉ hỗ trợ đăng nhập Email/Mật khẩu).'
    case 'auth/user-disabled':
      return 'Tài khoản này đã bị vô hiệu hóa.'
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Bạn đã đóng cửa sổ đăng nhập Google.'
    case 'auth/popup-blocked':
      return 'Trình duyệt đang chặn cửa sổ bật lên. Vui lòng cho phép popup rồi thử lại.'
    case 'auth/network-request-failed':
      return 'Không có kết nối mạng. Vui lòng kiểm tra và thử lại.'
    default:
      return 'Đăng nhập thất bại. Vui lòng thử lại.'
  }
}

/**
 * Chờ đồng bộ các thao tác ghi ngoại tuyến lên máy chủ Firestore trong tối đa `timeoutMs` mili-giây.
 * Dùng trước khi đăng xuất để cảnh báo người dùng nếu còn dữ liệu cục bộ chưa kịp đẩy lên (Review Focus B7).
 *
 * @param firestore - Thực thể Firestore đang sử dụng
 * @param timeoutMs - Thời gian chờ tối đa tính bằng mili-giây (mặc định `2500` ms)
 * @param waitFn - Hàm chờ ghi (cho phép tiêm mock trong unit test)
 * @returns `'synced'` nếu mọi thao tác ghi đã đồng bộ, hoặc `'timed-out'` nếu quá thời hạn chờ
 */
export async function waitForPendingWritesWithTimeout(
  firestore: Firestore,
  timeoutMs = 2500,
  waitFn: (fs: Firestore) => Promise<void> = waitForPendingWrites,
): Promise<'synced' | 'timed-out'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeoutPromise = new Promise<'timed-out'>((resolve) => {
      timer = setTimeout(() => resolve('timed-out'), timeoutMs)
    })
    const syncPromise = waitFn(firestore).then(() => 'synced' as const)
    return await Promise.race([syncPromise, timeoutPromise])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

/**
 * Hook theo dõi phiên đăng nhập Firebase Auth theo thời gian thực thông qua `onIdTokenChanged`.
 * Đọc `claims.email_verified` từ JWT (có fallback offline) và tăng `tokenRevision` mỗi lần token thay đổi
 * để các listener dữ liệu tự đăng ký lại ngay khi nhận token mới.
 *
 * @returns Trạng thái `AuthState` hiện tại (`loading`, `signed-out`, `unverified` hoặc `verified`)
 */
export function useAuth(): AuthState {
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  useEffect(() => {
    let generation = 0

    // Dùng onIdTokenChanged thay vì onAuthStateChanged để bắt cả sự kiện cấp lại JWT sau khi xác thực email
    const unsubscribe = onIdTokenChanged(auth, (user) => {
      const currentGen = ++generation
      if (!user) {
        setState({ status: 'signed-out' })
        return
      }

      const authUser: AuthUser = {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
      }

      void resolveEmailVerified(user).then((verified) => {
        // Bỏ qua kết quả trễ nếu phiên đăng nhập/token đã chuyển sang thế hệ mới hơn
        if (currentGen === generation) {
          setState(authStateFor(authUser, verified, currentGen))
        }
      })
    })

    return () => {
      generation += 1
      unsubscribe()
    }
  }, [])

  return state
}

/**
 * Đăng nhập bằng Google Popup thông qua Firebase Auth.
 * Bắt buộc dùng `signInWithPopup` thay vì `signInWithRedirect` để tránh lỗi trên Safari iOS (DESIGN.md §7.4).
 *
 * @returns Promise hoàn tất sau khi người dùng xác nhận đăng nhập thành công
 * @throws FirebaseError Nếu người dùng đóng popup, trình duyệt chặn popup hoặc lỗi mạng
 */
export async function signInWithGoogle(): Promise<void> {
  const provider = new GoogleAuthProvider()
  await signInWithPopup(auth, provider)
}

/**
 * Tạo đường dẫn quay về `/login` sau khi người dùng bấm liên kết trong email xác thực/đặt lại mật khẩu.
 * Trả về `undefined` trong môi trường không có `window` (vd. SSR/test Node).
 *
 * @returns URL đích `<origin>/login` hoặc `undefined`
 */
function buildLoginContinueUrl(): string | undefined {
  return typeof window !== 'undefined' && window.location?.origin
    ? `${window.location.origin}/login`
    : undefined
}

/**
 * Thực thi hành động gửi email Firebase Auth kèm `ActionCodeSettings.url`,
 * tự động thử lại không kèm `ActionCodeSettings` nếu gặp `auth/unauthorized-continue-uri`
 * (thường xảy ra trên URL preview PR của Cloudflare Workers do Firebase không hỗ trợ wildcard `*.workers.dev` — §4.3).
 *
 * @param sendFn - Hàm gửi email nhận `ActionCodeSettings` tùy chọn
 * @param continueUrl - Đường dẫn chuyển tiếp sau khi người dùng bấm liên kết trong email
 * @returns Promise hoàn tất sau khi Firebase chấp nhận yêu cầu gửi email
 * @throws FirebaseError Nếu gặp lỗi ngoài `auth/unauthorized-continue-uri` (vd: hạn mức, mạng)
 */
export async function sendEmailActionWithFallback(
  sendFn: (settings?: ActionCodeSettings) => Promise<void>,
  continueUrl?: string,
): Promise<void> {
  if (!continueUrl) {
    await sendFn(undefined)
    return
  }

  try {
    await sendFn({ url: continueUrl })
  } catch (error) {
    if (getFirebaseErrorCode(error) === 'auth/unauthorized-continue-uri') {
      // Domain preview không nằm trong Authorized domains của Firebase -> gửi email mặc định không kèm continueUrl
      await sendFn(undefined)
      return
    }
    throw error
  }
}

/**
 * Làm mới trạng thái xác thực email của đối tượng `user` theo đúng thứ tự chống race condition (§4.2):
 * tải lại hồ sơ từ máy chủ (`reload()`), rồi ép cấp JWT mới (`getIdToken(true)`) khi đã xác thực
 * để `onIdTokenChanged` nhận token mang `claims.email_verified === true`.
 *
 * @param user - Đối tượng người dùng Firebase Auth hiện tại hoặc `null`
 * @returns Promise trả về `true` nếu email đã được xác thực trên máy chủ và JWT mới đã được lấy
 */
export async function refreshUserEmailVerification(
  user: ReloadableAuthUser | null,
): Promise<boolean> {
  if (!user) return false
  await user.reload()
  if (!user.emailVerified) return false
  // Ép cấp lại JWT để Firestore rules nhận ngay claim email_verified: true trước khi UI mở khóa listener
  await user.getIdToken(true)
  return true
}

/**
 * Đăng nhập bằng Email và Mật khẩu qua Firebase Auth.
 *
 * @param email - Địa chỉ email (tự động cắt khoảng trắng đầu cuối)
 * @param password - Mật khẩu tài khoản
 * @returns Promise hoàn tất khi đăng nhập thành công
 * @throws FirebaseError Khi sai thông tin đăng nhập, tài khoản bị khóa hoặc lỗi mạng
 */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(auth, email.trim(), password)
}

/**
 * Đăng ký tài khoản mới bằng Email và Mật khẩu rồi gửi email xác thực (§4.3).
 * Nếu tạo tài khoản thành công nhưng bước gửi email thất bại (vd. chạm hạn mức), vẫn trả về kết quả
 * để UI báo đúng tình huống vì người dùng đã được đăng nhập ở trạng thái `unverified`.
 *
 * @param email - Địa chỉ email đăng ký (tự động cắt khoảng trắng đầu cuối)
 * @param password - Mật khẩu mới (tối thiểu 6 ký tự)
 * @returns Trạng thái đã gửi email xác thực hay chưa và thông báo lỗi nếu bước gửi email thất bại
 * @throws FirebaseError Nếu bản thân thao tác tạo tài khoản (`createUserWithEmailAndPassword`) thất bại
 */
export async function signUpWithEmail(email: string, password: string): Promise<SignUpResult> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
  try {
    await sendEmailActionWithFallback(
      (settings) => sendEmailVerification(credential.user, settings),
      buildLoginContinueUrl(),
    )
    return { verificationEmailSent: true }
  } catch (error) {
    return {
      verificationEmailSent: false,
      verificationErrorMessage: getAuthErrorMessage(error),
    }
  }
}

/**
 * Gửi lại email xác thực cho tài khoản đang đăng nhập hiện tại (nếu có).
 *
 * @returns Promise hoàn tất sau khi yêu cầu gửi email được tiếp nhận
 * @throws FirebaseError Nếu gửi email thất bại (vd: `auth/too-many-requests`, `auth/quota-exceeded`)
 */
export async function resendVerificationEmail(): Promise<void> {
  const user = auth.currentUser
  if (!user) return
  await sendEmailActionWithFallback(
    (settings) => sendEmailVerification(user, settings),
    buildLoginContinueUrl(),
  )
}

/**
 * Gửi email đặt lại mật khẩu cho địa chỉ email đã đăng ký (§4.3).
 *
 * @param email - Địa chỉ email cần khôi phục mật khẩu (tự động cắt khoảng trắng đầu cuối)
 * @returns Promise hoàn tất sau khi Firebase tiếp nhận yêu cầu gửi email
 * @throws FirebaseError Khi email sai định dạng, vượt hạn mức hoặc lỗi mạng
 */
export async function sendPasswordReset(email: string): Promise<void> {
  await sendEmailActionWithFallback(
    (settings) => sendPasswordResetEmail(auth, email.trim(), settings),
    buildLoginContinueUrl(),
  )
}

/**
 * Kiểm tra lại trạng thái xác thực email cho `auth.currentUser` hiện tại và làm mới JWT nếu đã xác thực.
 *
 * @returns `true` nếu email đã xác thực và token mới đã sẵn sàng; ngược lại trả `false`
 */
export async function refreshEmailVerification(): Promise<boolean> {
  return refreshUserEmailVerification(auth.currentUser)
}

/**
 * Đăng xuất tài khoản hiện tại khỏi Firebase Auth.
 * Cố ý không gọi `terminate`/`clearIndexedDbPersistence` để giữ nguyên cache xem offline trên điện thoại cá nhân.
 *
 * @returns Promise hoàn tất sau khi phiên đăng nhập được xóa
 */
export async function signOut(): Promise<void> {
  await firebaseSignOut(auth)
}
