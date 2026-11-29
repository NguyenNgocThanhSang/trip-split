/**
 * Bộ kiểm thử tích hợp cho lớp dữ liệu `src/data/*` (Multi-Organizer) chạy trực tiếp trên Firestore Emulator.
 * Kiểm tra `createTrip` kèm `ownerUid` + `memberQrs` batch nguyên tử, xóa dây chuyền cascade,
 * danh bạ riêng theo `users/{uid}/friends` và cách ly dữ liệu giữa Alice ↔ Bob.
 */
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  query,
  setLogLevel,
  where,
} from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addExpense, deleteExpense, updateExpense } from '@/data/expenses'
import { deleteFriend, saveFriend } from '@/data/friends'
import { getMemberQr } from '@/data/memberQrs'
import { addPayment, deletePayment } from '@/data/payments'
import { createTrip, deleteTripCascade, updateTrip } from '@/data/trips'
import { ALICE_UID, BOB_UID, guestDb as makeGuestDb, makeEnv, verifiedDb } from '../helpers/env'

const SAMPLE_QR = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

let env: RulesTestEnvironment

function aliceDb(): Firestore {
  return verifiedDb(env, ALICE_UID)
}

function bobDb(): Firestore {
  return verifiedDb(env, BOB_UID)
}

function guestDb(): Firestore {
  return makeGuestDb(env)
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

describe('Lớp dữ liệu Firestore (Emulator - Multi-Organizer)', () => {
  it('createTrip tạo ID 10 ký tự, ghi ownerUid, đồng bộ memberIds và ghi memberQrs trong cùng writeBatch', async () => {
    const db = aliceDb()
    const tripId = await createTrip(
      db,
      ALICE_UID,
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
    expect(tripData.ownerUid).toBe(ALICE_UID)
    expect(tripData.memberIds).toEqual(['sang', 'chung'])
    expect(tripData.startDate).toBe('2026-12-20')
    expect('endDate' in tripData).toBe(false)

    expect(await getMemberQr(guestDb(), tripId, 'sang')).toBe(SAMPLE_QR)
    expect(await getMemberQr(guestDb(), tripId, 'chung')).toBeNull()
  })

  it('updateTrip cập nhật memberIds, giữ ownerUid, xóa startDate rỗng, xóa QR cũ và thêm QR cho thành viên mới', async () => {
    const db = aliceDb()
    const tripId = await createTrip(
      db,
      ALICE_UID,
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
    expect(data.ownerUid).toBe(ALICE_UID)
    expect(data.memberIds).toEqual(['sang', 'mo', 'phung'])
    expect('startDate' in data).toBe(false)
    expect(await getMemberQr(db, tripId, 'sang')).toBeNull()
    expect(await getMemberQr(db, tripId, 'phung')).toBe(SAMPLE_QR)
  })

  it('addExpense và addPayment với quyền khách tuân thủ schema rules và ghi đúng tác giả', async () => {
    const db = aliceDb()
    const tripId = await createTrip(
      db,
      ALICE_UID,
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

  it('saveFriend và deleteFriend lưu riêng trong users/{ownerUid}/friends và cách ly giữa Alice với Bob', async () => {
    const aDb = aliceDb()
    const bDb = bobDb()

    const aliceFriendId = await saveFriend(aDb, ALICE_UID, {
      name: 'Sang',
      bankBin: '970436',
      bankShortName: 'Vietcombank',
      accountNo: '0123456789',
      accountName: 'NGUYEN NGOC SANG',
      momoQrDataUrl: SAMPLE_QR,
    })

    const bobFriendId = await saveFriend(bDb, BOB_UID, {
      name: 'Minh',
    })

    const aliceSnap = await getDocs(collection(aDb, 'users', ALICE_UID, 'friends'))
    const bobSnap = await getDocs(collection(bDb, 'users', BOB_UID, 'friends'))
    expect(aliceSnap.docs.map((d) => d.id)).toEqual([aliceFriendId])
    expect(bobSnap.docs.map((d) => d.id)).toEqual([bobFriendId])

    // Cập nhật xóa các trường optional rỗng trên ngăn riêng của Alice
    await saveFriend(aDb, ALICE_UID, {
      id: aliceFriendId,
      name: 'Sang (mới)',
      bankBin: '',
      bankShortName: '',
      accountNo: '',
      accountName: '',
      momoQrDataUrl: '',
    })

    const updated = await getDoc(doc(aDb, 'users', ALICE_UID, 'friends', aliceFriendId))
    expect(updated.data()?.name).toBe('Sang (mới)')
    expect('bankBin' in updated.data()!).toBe(false)
    expect('momoQrDataUrl' in updated.data()!).toBe(false)

    await deleteFriend(aDb, ALICE_UID, aliceFriendId)
    expect((await getDoc(doc(aDb, 'users', ALICE_UID, 'friends', aliceFriendId))).exists()).toBe(
      false,
    )
    // Danh bạ của Bob không bị ảnh hưởng
    expect((await getDoc(doc(bDb, 'users', BOB_UID, 'friends', bobFriendId))).exists()).toBe(true)
  })

  it('truy vấn chuyến đi lọc theo where(ownerUid) chỉ trả về các chuyến của đúng người tạo', async () => {
    const aDb = aliceDb()
    const bDb = bobDb()

    const aliceTripId = await createTrip(
      aDb,
      ALICE_UID,
      {
        name: 'Chuyến của Alice',
        members: [
          { id: 'sang', name: 'Sang', hasStaticQr: false },
          { id: 'chung', name: 'Chung', hasStaticQr: false },
        ],
        allowGuestExpenses: false,
        locked: false,
      },
      {},
    )
    await createTrip(
      bDb,
      BOB_UID,
      {
        name: 'Chuyến của Bob',
        members: [
          { id: 'minh', name: 'Minh', hasStaticQr: false },
          { id: 'an', name: 'An', hasStaticQr: false },
        ],
        allowGuestExpenses: false,
        locked: false,
      },
      {},
    )

    const aliceTrips = await getDocs(
      query(collection(aDb, 'trips'), where('ownerUid', '==', ALICE_UID)),
    )
    expect(aliceTrips.docs.map((d) => d.id)).toEqual([aliceTripId])
    expect(aliceTrips.docs[0].data().name).toBe('Chuyến của Alice')
  })

  it('deleteTripCascade xóa sạch trip cùng toàn bộ expenses, payments và memberQrs', async () => {
    const db = aliceDb()
    const tripId = await createTrip(
      db,
      ALICE_UID,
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
    await env.withSecurityRulesDisabled(async (ctx) => {
      const rawDb = ctx.firestore() as unknown as Firestore
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'expenses'))).empty).toBe(true)
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'payments'))).empty).toBe(true)
      expect((await getDocs(collection(rawDb, 'trips', tripId, 'memberQrs'))).empty).toBe(true)
    })
  })
})
