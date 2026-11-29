/**
 * Bộ kiểm thử tích hợp cho lớp dữ liệu `src/data/*` chạy trực tiếp trên Firestore Emulator.
 * Kiểm tra ghi batch nguyên tử trip + memberQrs, xóa dây chuyền cascade và tương thích với firestore.rules.
 */
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  setDoc,
  setLogLevel,
  Timestamp,
} from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addExpense, deleteExpense, updateExpense } from '@/data/expenses'
import { deleteFriend, saveFriend } from '@/data/friends'
import { getMemberQr } from '@/data/memberQrs'
import { syncLegacyDataForAdmin } from '@/data/migration'
import { addPayment, deletePayment } from '@/data/payments'
import { createTrip, deleteTripCascade, updateTrip } from '@/data/trips'
import { ADMIN_UID, makeEnv } from '../helpers/env'

const SAMPLE_QR = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

let env: RulesTestEnvironment

function adminDb(): Firestore {
  return env.authenticatedContext(ADMIN_UID).firestore() as unknown as Firestore
}

function guestDb(): Firestore {
  return env.unauthenticatedContext().firestore() as unknown as Firestore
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

describe('Lớp dữ liệu Firestore (Emulator)', () => {
  it('createTrip tạo ID 10 ký tự, ghi ownerUid, đồng bộ memberIds và ghi memberQrs trong cùng writeBatch', async () => {
    const db = adminDb()
    const tripId = await createTrip(
      db,
      ADMIN_UID,
      {
        name: 'Đà Lạt 2026',
        startDate: '2026-12-20',
        endDate: '',
        members: [
          {
            id: 'sang',
            name: 'Sang',
            bankBin: '970436',
            bankShortName: 'Vietcombank',
            accountNo: '0123456789',
            accountName: 'NGUYEN NGOC SANG',
            hasStaticQr: true,
          },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        allowGuestExpenses: true,
        locked: false,
      },
      { sang: SAMPLE_QR },
    )

    expect(tripId).toMatch(/^[a-z0-9]{10}$/)

    const tripSnap = await getDoc(doc(db, 'trips', tripId))
    expect(tripSnap.exists()).toBe(true)
    const tripData = tripSnap.data()!
    expect(tripData.ownerUid).toBe(ADMIN_UID)
    expect(tripData.memberIds).toEqual(['sang', 'chung'])
    expect(tripData.startDate).toBe('2026-12-20')
    // Trường optional rỗng không được ghi vào document
    expect('endDate' in tripData).toBe(false)

    expect(await getMemberQr(guestDb(), tripId, 'sang')).toBe(SAMPLE_QR)
    expect(await getMemberQr(guestDb(), tripId, 'chung')).toBeNull()
  })

  it('updateTrip cập nhật memberIds, giữ ownerUid, xóa startDate rỗng, xóa QR cũ và thêm QR cho thành viên mới', async () => {
    const db = adminDb()
    const tripId = await createTrip(
      db,
      ADMIN_UID,
      {
        name: 'Đà Lạt 2026',
        startDate: '2026-12-20',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: true },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
          { id: 'mo', name: 'Mơ', hasStaticQr: false },
        ],
        allowGuestExpenses: false,
        locked: false,
      },
      { sang: SAMPLE_QR },
    )

    // Bỏ Chung, giữ Sang (xóa QR), thêm Phụng (có QR mới) trong 1 writeBatch
    await updateTrip(
      db,
      tripId,
      {
        name: 'Đà Lạt cuối năm',
        startDate: '',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: false },
          { id: 'mo', name: 'Mơ', hasStaticQr: false },
          { id: 'phung', name: 'Phụng', hasStaticQr: true },
        ],
        allowGuestExpenses: true,
        locked: false,
      },
      { sang: null, phung: SAMPLE_QR },
    )

    const tripSnap = await getDoc(doc(db, 'trips', tripId))
    const data = tripSnap.data()!
    expect(data.name).toBe('Đà Lạt cuối năm')
    expect(data.ownerUid).toBe(ADMIN_UID)
    expect(data.memberIds).toEqual(['sang', 'mo', 'phung'])
    expect('startDate' in data).toBe(false)
    expect(await getMemberQr(db, tripId, 'sang')).toBeNull()
    expect(await getMemberQr(db, tripId, 'phung')).toBe(SAMPLE_QR)
  })

  it('addExpense và addPayment với quyền khách tuân thủ schema rules và ghi đúng tác giả', async () => {
    const db = adminDb()
    const tripId = await createTrip(
      db,
      ADMIN_UID,
      {
        name: 'Vũng Tàu',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: false },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        allowGuestExpenses: true,
        locked: false,
      },
      {},
    )

    const guest = guestDb()
    await addExpense(
      guest,
      tripId,
      {
        name: 'Ăn sáng',
        amount: 100000,
        payerId: 'sang',
        participantIds: ['sang', 'chung'],
        fixedAmounts: {},
        note: '',
        date: '2026-12-20',
      },
      'guest',
    )

    const expSnap = await getDocs(collection(guest, 'trips', tripId, 'expenses'))
    expect(expSnap.size).toBe(1)
    const expDoc = expSnap.docs[0]
    expect(expDoc.data().createdBy).toBe('guest')
    expect(Object.values(expDoc.data()).every((v) => v !== undefined)).toBe(true)

    await updateExpense(guest, tripId, expDoc.id, {
      name: 'Ăn sáng (đã sửa)',
      amount: 120000,
      payerId: 'sang',
      participantIds: ['sang', 'chung'],
      fixedAmounts: { chung: 50000 },
      note: 'thêm cà phê',
      date: '2026-12-20',
    })
    const updatedExp = await getDoc(doc(guest, 'trips', tripId, 'expenses', expDoc.id))
    expect(updatedExp.data()?.amount).toBe(120000)

    await addPayment(
      guest,
      tripId,
      { fromId: 'chung', toId: 'sang', amount: 50000, note: '' },
      'guest',
    )
    const paySnap = await getDocs(collection(guest, 'trips', tripId, 'payments'))
    expect(paySnap.size).toBe(1)
    expect(paySnap.docs[0].data().markedBy).toBe('guest')

    await deletePayment(guest, tripId, paySnap.docs[0].id)
    expect((await getDocs(collection(guest, 'trips', tripId, 'payments'))).empty).toBe(true)

    await deleteExpense(guest, tripId, expDoc.id)
    expect((await getDocs(collection(guest, 'trips', tripId, 'expenses'))).empty).toBe(true)
  })

  it('saveFriend và deleteFriend xử lý đúng các trường optional khi tạo và cập nhật', async () => {
    const db = adminDb()
    const friendId = await saveFriend(db, {
      name: 'Sang',
      bankBin: '970436',
      bankShortName: 'Vietcombank',
      accountNo: '0123456789',
      accountName: 'NGUYEN NGOC SANG',
      momoQrDataUrl: SAMPLE_QR,
    })

    await saveFriend(db, {
      id: friendId,
      name: 'Sang (mới)',
      bankBin: '',
      bankShortName: '',
      accountNo: '',
      accountName: '',
      momoQrDataUrl: '',
    })

    const updated = await getDoc(doc(db, 'friends', friendId))
    expect(updated.data()?.name).toBe('Sang (mới)')
    expect('bankBin' in updated.data()!).toBe(false)
    expect('momoQrDataUrl' in updated.data()!).toBe(false)

    await deleteFriend(db, friendId)
    expect((await getDoc(doc(db, 'friends', friendId))).exists()).toBe(false)
  })

  it('deleteTripCascade xóa sạch trip cùng toàn bộ expenses, payments và memberQrs', async () => {
    const db = adminDb()
    const tripId = await createTrip(
      db,
      ADMIN_UID,
      {
        name: 'Phú Quốc',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: true },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        allowGuestExpenses: false,
        locked: false,
      },
      { sang: SAMPLE_QR },
    )

    await addExpense(
      db,
      tripId,
      {
        name: 'Vé máy bay',
        amount: 2000000,
        payerId: 'sang',
        participantIds: ['sang', 'chung'],
        fixedAmounts: {},
        note: '',
        date: '2026-12-20',
      },
      'admin',
    )
    await addPayment(
      db,
      tripId,
      { fromId: 'chung', toId: 'sang', amount: 1000000, note: '' },
      'admin',
    )

    await deleteTripCascade(db, tripId)

    expect((await getDoc(doc(db, 'trips', tripId))).exists()).toBe(false)
    // Sau khi trip cha bị xóa, tripExists(tripId) = false nên dùng withSecurityRulesDisabled để xác minh subcollection đã sạch
    await env.withSecurityRulesDisabled(async (ctx) => {
      const rawDb = ctx.firestore() as unknown as Firestore
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'expenses'))).empty).toBe(true)
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'payments'))).empty).toBe(true)
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'memberQrs'))).empty).toBe(true)
    })
  })

  it('syncLegacyDataForAdmin gắn ownerUid bảo toàn updatedAt, mirror danh bạ khớp 1-1 và lũy đẳng khi chạy lại', async () => {
    const oldCreatedAt = Timestamp.fromMillis(1700000000000)
    const oldUpdatedAt = Timestamp.fromMillis(1700005000000)
    const newerUpdatedAt = Timestamp.fromMillis(1700010000000)

    await env.withSecurityRulesDisabled(async (ctx) => {
      const rawDb = ctx.firestore() as unknown as Firestore
      // Chuyến cũ chưa có ownerUid
      await setDoc(doc(rawDb, 'trips', 'legacytrip'), {
        name: 'Đà Lạt cũ',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: false },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        memberIds: ['sang', 'chung'],
        allowGuestExpenses: false,
        locked: false,
        createdAt: oldCreatedAt,
        updatedAt: oldUpdatedAt,
      })
      // Chuyến đã có ownerUid sẵn
      await setDoc(doc(rawDb, 'trips', 'ownedtrip1'), {
        ownerUid: ADMIN_UID,
        name: 'Nha Trang mới',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: false },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        memberIds: ['sang', 'chung'],
        allowGuestExpenses: false,
        locked: false,
        createdAt: oldCreatedAt,
        updatedAt: newerUpdatedAt,
      })
      // Danh bạ gốc ở /friends
      await setDoc(doc(rawDb, 'friends', 'sang'), {
        name: 'Sang',
        bankBin: '970436',
        bankShortName: 'Vietcombank',
        accountNo: '0123456789',
        accountName: 'NGUYEN NGOC SANG',
        momoQrDataUrl: SAMPLE_QR,
        createdAt: oldCreatedAt,
        updatedAt: oldUpdatedAt,
      })
      await setDoc(doc(rawDb, 'friends', 'chung'), {
        name: 'Chung',
        createdAt: oldCreatedAt,
        updatedAt: newerUpdatedAt,
      })
      // Bản ghi rác ở ngăn mirror phải bị xóa khi chạy sync
      await setDoc(doc(rawDb, 'users', ADMIN_UID, 'friends', 'ghost'), {
        name: 'Ghost',
        createdAt: oldCreatedAt,
        updatedAt: oldUpdatedAt,
      })
    })

    const db = adminDb()
    const r1 = await syncLegacyDataForAdmin(db, ADMIN_UID)
    expect(r1).toEqual({
      tripsClaimed: 1,
      friendsWritten: 2,
      friendsRemoved: 1,
      totalTrips: 2,
      missingOwnerTripsCount: 0,
      legacyFriendsCount: 2,
      mirroredFriendsCount: 2,
      friendsMatched: true,
    })

    // Kiểm tra chuyến cũ giữ nguyên updatedAt, không bị nhảy sang thời gian mới
    const legacyTripSnap = await getDoc(doc(db, 'trips', 'legacytrip'))
    expect(legacyTripSnap.data()?.ownerUid).toBe(ADMIN_UID)
    expect(legacyTripSnap.data()?.updatedAt.toMillis()).toBe(oldUpdatedAt.toMillis())

    const ownedTripSnap = await getDoc(doc(db, 'trips', 'ownedtrip1'))
    expect(ownedTripSnap.data()?.updatedAt.toMillis()).toBe(newerUpdatedAt.toMillis())

    // Kiểm tra bản sao mirror giữ nguyên Timestamp gốc và đã xóa bản ghi dư
    const mirroredSang = await getDoc(doc(db, 'users', ADMIN_UID, 'friends', 'sang'))
    expect(mirroredSang.data()?.createdAt.toMillis()).toBe(oldCreatedAt.toMillis())
    expect(mirroredSang.data()?.updatedAt.toMillis()).toBe(oldUpdatedAt.toMillis())
    expect(mirroredSang.data()?.momoQrDataUrl).toBe(SAMPLE_QR)
    expect((await getDoc(doc(db, 'users', ADMIN_UID, 'friends', 'ghost'))).exists()).toBe(false)

    // Xóa 1 bạn bè ở /friends gốc rồi chạy lại đồng bộ: mirror phải xóa theo và tripsClaimed == 0
    await deleteDoc(doc(db, 'friends', 'chung'))
    const r2 = await syncLegacyDataForAdmin(db, ADMIN_UID)
    expect(r2).toEqual({
      tripsClaimed: 0,
      friendsWritten: 1,
      friendsRemoved: 1,
      totalTrips: 2,
      missingOwnerTripsCount: 0,
      legacyFriendsCount: 1,
      mirroredFriendsCount: 1,
      friendsMatched: true,
    })
    expect((await getDoc(doc(db, 'users', ADMIN_UID, 'friends', 'chung'))).exists()).toBe(false)
  })
})
