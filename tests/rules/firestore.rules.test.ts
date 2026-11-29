/**
 * Bộ kiểm thử tích hợp cho `firestore.rules` (Multi-Organizer) chạy trực tiếp trên Firestore Emulator.
 * Bao phủ đầy đủ ma trận phân quyền Khách/Chủ chuyến đi, cách ly dữ liệu Alice ↔ Bob,
 * chặn tài khoản chưa xác thực email (`email_verified: false`), `allow list` theo `where('ownerUid', ...)`
 * và các ràng buộc schema trong `docs/multi-user-auth-design.md` §5.2.
 */
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import {
  ALICE_UID,
  BOB_UID,
  guestDb as makeGuestDb,
  makeEnv,
  seedTrip,
  UNVERIFIED_UID,
  unverifiedDb as makeUnverifiedDb,
  verifiedDb,
} from '../helpers/env'

const TRIP_ID = 'k3x9p2qm7a'
const SAMPLE_QR_DATA_URL = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

let env: RulesTestEnvironment

const guestDb = () => makeGuestDb(env)
const aliceDb = () => verifiedDb(env, ALICE_UID)
const bobDb = () => verifiedDb(env, BOB_UID)
const unverifiedDb = () => makeUnverifiedDb(env, UNVERIFIED_UID)

function validTripPayload(ownerUid: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerUid,
    name: 'Đà Lạt 2026',
    members: [
      { id: 'sang', name: 'Sang', hasStaticQr: true },
      { id: 'chung', name: 'Chung', hasStaticQr: false },
    ],
    memberIds: ['sang', 'chung'],
    allowGuestExpenses: false,
    locked: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  }
}

function validExpensePayload(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Ăn sáng',
    amount: 190000,
    payerId: 'sang',
    participantIds: ['sang', 'chung', 'mo', 'phung'],
    fixedAmounts: { chung: 45000, mo: 45000 },
    note: '',
    date: '2026-12-20',
    createdBy: 'guest',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  }
}

function validPaymentPayload(overrides: Record<string, unknown> = {}) {
  return {
    fromId: 'chung',
    toId: 'sang',
    amount: 273750,
    note: 'Chuyển khoản Vietcombank',
    markedBy: 'guest',
    paidAt: serverTimestamp(),
    ...overrides,
  }
}

beforeAll(async () => {
  setLogLevel('error')
  env = await makeEnv()
})

beforeEach(async () => {
  await env.clearFirestore()
})

afterAll(async () => {
  await env.cleanup()
})

describe('Firestore Security Rules (Multi-Organizer)', () => {
  describe('1. Quyền đọc đơn lẻ (get) và liệt kê chuyến đi (list)', () => {
    it('cho phép get đúng một chuyến đi khi biết ID, nhưng chỉ cho list chuyến của chính chủ có where(ownerUid)', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID })
      await seedTrip(env, 'bobtrip001', { ownerUid: BOB_UID })

      // Khách không đăng nhập vẫn xem được 1 chuyến khi biết tripId
      await assertSucceeds(getDoc(doc(guestDb(), 'trips', TRIP_ID)))

      // Khách, tài khoản chưa xác thực mail và truy vấn không có where đều bị chặn list
      await assertFails(getDocs(collection(guestDb(), 'trips')))
      await assertFails(
        getDocs(query(collection(guestDb(), 'trips'), where('ownerUid', '==', ALICE_UID))),
      )
      await assertFails(
        getDocs(query(collection(unverifiedDb(), 'trips'), where('ownerUid', '==', UNVERIFIED_UID))),
      )
      await assertFails(getDocs(collection(aliceDb(), 'trips')))

      // Alice chỉ được list chuyến có where('ownerUid', '==', ALICE_UID), không được list chuyến của Bob
      await assertSucceeds(
        getDocs(query(collection(aliceDb(), 'trips'), where('ownerUid', '==', ALICE_UID))),
      )
      await assertFails(
        getDocs(query(collection(aliceDb(), 'trips'), where('ownerUid', '==', BOB_UID))),
      )
    })
  })

  describe('2. Bảo vệ chuyến đi, QR MoMo và danh bạ cá nhân khỏi khách & người dùng khác', () => {
    it('chặn khách và người dùng khác (Bob) sửa chuyến, ghi memberQrs hoặc chạm danh bạ của Alice', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: true })

      // Chặn cả khách lẫn Bob sửa thông tin chuyến của Alice
      for (const db of [guestDb(), bobDb()]) {
        await assertFails(
          updateDoc(doc(db, 'trips', TRIP_ID), {
            members: [
              { id: 'sang', name: 'Sang', accountNo: '999999999', hasStaticQr: false },
              { id: 'chung', name: 'Chung', hasStaticQr: false },
            ],
            memberIds: ['sang', 'chung'],
            updatedAt: serverTimestamp(),
          }),
        )
        await assertFails(
          updateDoc(doc(db, 'trips', TRIP_ID), {
            allowGuestExpenses: false,
            updatedAt: serverTimestamp(),
          }),
        )
        await assertFails(
          updateDoc(doc(db, 'trips', TRIP_ID), {
            locked: true,
            updatedAt: serverTimestamp(),
          }),
        )
        await assertFails(deleteDoc(doc(db, 'trips', TRIP_ID)))
        await assertFails(
          setDoc(doc(db, 'trips', TRIP_ID, 'memberQrs', 'sang'), {
            dataUrl: SAMPLE_QR_DATA_URL,
            updatedAt: serverTimestamp(),
          }),
        )
      }

      // Chặn Bob (và khách) đọc/ghi/xóa ngăn danh bạ của Alice
      await assertFails(getDoc(doc(guestDb(), 'users', ALICE_UID, 'friends', 'sang')))
      await assertFails(getDocs(collection(bobDb(), 'users', ALICE_UID, 'friends')))
      await assertFails(
        setDoc(doc(bobDb(), 'users', ALICE_UID, 'friends', 'sang'), {
          name: 'Sang',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )

      // Collection /friends gốc cũ đã đóng hoàn toàn kể cả với Alice
      await assertFails(getDocs(collection(aliceDb(), 'friends')))
      await assertFails(
        setDoc(doc(aliceDb(), 'friends', 'sang'), {
          name: 'Sang',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
    })
  })

  describe('3. Thêm khoản chi (expenses)', () => {
    it('chỉ cho khách thêm khoản chi khi allowGuestExpenses=true, chưa khóa và hợp lệ', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: false, locked: false })
      await assertFails(
        setDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e1'), validExpensePayload()),
      )

      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: true, locked: false })
      await assertSucceeds(
        setDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e1'), validExpensePayload()),
      )
      // Bob mở link chuyến của Alice cũng chỉ thêm được với createdBy='guest', bị chặn giả mạo 'admin'
      await assertSucceeds(
        setDoc(doc(bobDb(), 'trips', TRIP_ID, 'expenses', 'eBobGuest'), validExpensePayload()),
      )
      await assertFails(
        setDoc(
          doc(bobDb(), 'trips', TRIP_ID, 'expenses', 'eBobFakeOwner'),
          validExpensePayload({ createdBy: 'admin' }),
        ),
      )

      // Chặn khách giả mạo createdBy='admin' hoặc tham chiếu thành viên không thuộc chuyến
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e2'),
          validExpensePayload({ createdBy: 'admin' }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e3'),
          validExpensePayload({ payerId: 'ghost' }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e4'),
          validExpensePayload({ participantIds: ['sang', 'ghost'], fixedAmounts: {} }),
        ),
      )

      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: true, locked: true })
      await assertFails(
        setDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'e5'), validExpensePayload()),
      )
    })
  })

  describe('4. Sửa và xóa khoản chi (expenses)', () => {
    it('chặn khách và người dùng khác sửa/xóa khoản của chủ chuyến và chặn đổi createdBy', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: true, locked: false })

      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore()
        await setDoc(
          doc(db, 'trips', TRIP_ID, 'expenses', 'eOwner'),
          validExpensePayload({ createdBy: 'admin' }),
        )
        await setDoc(
          doc(db, 'trips', TRIP_ID, 'expenses', 'eGuest'),
          validExpensePayload({ createdBy: 'guest' }),
        )
      })

      for (const db of [guestDb(), bobDb()]) {
        await assertFails(
          updateDoc(doc(db, 'trips', TRIP_ID, 'expenses', 'eOwner'), {
            amount: 1000,
            updatedAt: serverTimestamp(),
          }),
        )
        await assertFails(deleteDoc(doc(db, 'trips', TRIP_ID, 'expenses', 'eOwner')))
      }

      await assertSucceeds(
        updateDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'eGuest'), {
          amount: 200000,
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        updateDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'eGuest'), {
          createdBy: 'admin',
          updatedAt: serverTimestamp(),
        }),
      )
      await assertSucceeds(deleteDoc(doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'eGuest')))
    })
  })

  describe('5. Sổ cái thanh toán (payments)', () => {
    it('cho khách tạo/xóa payment guest khi chưa khóa, chặn Bob mạo danh chủ chuyến và cấm update mọi payment', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, locked: false })

      await assertSucceeds(
        setDoc(doc(guestDb(), 'trips', TRIP_ID, 'payments', 'p1'), validPaymentPayload()),
      )
      await assertFails(
        setDoc(
          doc(bobDb(), 'trips', TRIP_ID, 'payments', 'pBobFake'),
          validPaymentPayload({ markedBy: 'admin' }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'payments', 'pSelf'),
          validPaymentPayload({ toId: 'chung' }),
        ),
      )

      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(
          doc(ctx.firestore(), 'trips', TRIP_ID, 'payments', 'pOwner'),
          validPaymentPayload({ markedBy: 'admin' }),
        )
      })

      await assertFails(
        updateDoc(doc(guestDb(), 'trips', TRIP_ID, 'payments', 'p1'), { amount: 100000 }),
      )
      await assertFails(
        updateDoc(doc(aliceDb(), 'trips', TRIP_ID, 'payments', 'p1'), { amount: 100000 }),
      )

      await assertFails(deleteDoc(doc(guestDb(), 'trips', TRIP_ID, 'payments', 'pOwner')))
      await assertFails(deleteDoc(doc(bobDb(), 'trips', TRIP_ID, 'payments', 'pOwner')))
      await assertSucceeds(deleteDoc(doc(guestDb(), 'trips', TRIP_ID, 'payments', 'p1')))

      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, locked: true })
      await assertFails(
        setDoc(doc(guestDb(), 'trips', TRIP_ID, 'payments', 'p2'), validPaymentPayload()),
      )
    })
  })

  describe('6. Kiểm tra schema chặt trên dữ liệu ghi', () => {
    it('chặn chuỗi vượt độ dài, số tiền âm/thập phân, field lạ, key ngoài participantIds và thời gian giả', async () => {
      await seedTrip(env, TRIP_ID, { ownerUid: ALICE_UID, allowGuestExpenses: true, locked: false })

      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badLen'),
          validExpensePayload({ name: 'a'.repeat(101) }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badNeg'),
          validExpensePayload({ amount: -100 }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badFloat'),
          validExpensePayload({ amount: 100.5 }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badExtra'),
          validExpensePayload({ hacked: true }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badFixedKey'),
          validExpensePayload({ fixedAmounts: { ghost: 1 } }),
        ),
      )
      await assertFails(
        setDoc(
          doc(guestDb(), 'trips', TRIP_ID, 'expenses', 'badTime'),
          validExpensePayload({ createdAt: Timestamp.fromDate(new Date(2020, 0, 1)) }),
        ),
      )
    })
  })

  describe('7. Quyền chủ chuyến đi, tài khoản chưa xác thực email và danh bạ riêng', () => {
    it('cho phép Alice và Bob quản lý độc lập chuyến đi & danh bạ riêng, chặn sửa/xóa ownerUid', async () => {
      const aliceTrip = validTripPayload(ALICE_UID)
      const bobTrip = validTripPayload(BOB_UID, { name: 'Phú Quốc 2026' })

      // Alice và Bob cùng tạo chuyến của riêng mình
      await assertSucceeds(setDoc(doc(aliceDb(), 'trips', TRIP_ID), aliceTrip))
      await assertSucceeds(setDoc(doc(bobDb(), 'trips', 'bobtrip001'), bobTrip))

      // Chặn tạo thiếu ownerUid, sai ownerUid, ID sai chuẩn hoặc < 2 thành viên
      const noOwner = { ...aliceTrip } as Record<string, unknown>
      delete noOwner.ownerUid
      await assertFails(setDoc(doc(aliceDb(), 'trips', 'noowner001'), noOwner))
      await assertFails(setDoc(doc(aliceDb(), 'trips', 'spoof00001'), validTripPayload(BOB_UID)))
      await assertFails(setDoc(doc(aliceDb(), 'trips', 'Dalat-2026'), aliceTrip))
      await assertFails(
        setDoc(doc(aliceDb(), 'trips', 'a2b3c4d5e6'), {
          ...aliceTrip,
          members: [{ id: 'sang', name: 'Sang', hasStaticQr: false }],
          memberIds: ['sang'],
        }),
      )

      // Alice sửa chuyến hợp lệ được phép; chặn đổi hoặc xóa ownerUid hay sửa createdAt
      await assertSucceeds(
        updateDoc(doc(aliceDb(), 'trips', TRIP_ID), {
          locked: true,
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        updateDoc(doc(aliceDb(), 'trips', TRIP_ID), {
          ownerUid: BOB_UID,
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        updateDoc(doc(aliceDb(), 'trips', TRIP_ID), {
          ownerUid: deleteField(),
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        updateDoc(doc(aliceDb(), 'trips', TRIP_ID), {
          createdAt: Timestamp.fromDate(new Date(2020, 0, 1)),
          updatedAt: serverTimestamp(),
        }),
      )

      // Ghi/xóa memberQrs cho thành viên thuộc chuyến của chính mình
      await assertSucceeds(
        setDoc(doc(aliceDb(), 'trips', TRIP_ID, 'memberQrs', 'sang'), {
          dataUrl: SAMPLE_QR_DATA_URL,
          updatedAt: serverTimestamp(),
        }),
      )
      await assertSucceeds(deleteDoc(doc(aliceDb(), 'trips', TRIP_ID, 'memberQrs', 'sang')))

      // Alice và Bob CRUD độc lập trong ngăn users/{uid}/friends/{friendId}
      await assertSucceeds(
        setDoc(doc(aliceDb(), 'users', ALICE_UID, 'friends', 'sang'), {
          name: 'Sang',
          bankBin: '970436',
          bankShortName: 'Vietcombank',
          accountNo: '0123456789',
          accountName: 'NGUYEN NGOC SANG',
          momoQrDataUrl: SAMPLE_QR_DATA_URL,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
      await assertSucceeds(
        setDoc(doc(bobDb(), 'users', BOB_UID, 'friends', 'minh'), {
          name: 'Minh',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        setDoc(doc(aliceDb(), 'users', ALICE_UID, 'friends', 'badBin'), {
          name: 'Chung',
          bankBin: '97043',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
      await assertFails(
        setDoc(doc(aliceDb(), 'users', ALICE_UID, 'friends', 'badQr'), {
          name: 'Mơ',
          momoQrDataUrl: 'http://x',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
      await assertSucceeds(deleteDoc(doc(aliceDb(), 'users', ALICE_UID, 'friends', 'sang')))
    })

    it('chặn tài khoản chưa xác thực email (email_verified: false) tạo chuyến đi hoặc đọc/ghi danh bạ riêng', async () => {
      await assertFails(
        setDoc(doc(unverifiedDb(), 'trips', 'unverif001'), validTripPayload(UNVERIFIED_UID)),
      )
      await assertFails(getDocs(collection(unverifiedDb(), 'users', UNVERIFIED_UID, 'friends')))
      await assertFails(
        setDoc(doc(unverifiedDb(), 'users', UNVERIFIED_UID, 'friends', 'sang'), {
          name: 'Sang',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      )
    })
  })

  describe('8. Mặc định chặn mọi collection khác', () => {
    it('chặn ghi vào đường dẫn ngoài danh sách collection được phép kể cả với tài khoản đã xác thực email', async () => {
      await assertFails(setDoc(doc(aliceDb(), 'other', 'x'), { hello: 'world' }))
    })
  })
})
