/**
 * Kiểm thử đơn vị cho các hàm lọc tìm kiếm bạn bè/thành viên trong `src/lib/search.ts`.
 */
import { describe, expect, it } from 'vitest'
import { filterFriendsByQuery, matchesFriendSearch, type SearchableFriend } from './search'

const SAMPLE_FRIENDS: SearchableFriend[] = [
  {
    name: 'Sang',
    bankShortName: 'Vietcombank',
    accountNo: '1023456789',
    accountName: 'NGUYEN NGOC THANH SANG',
  },
  {
    name: 'Phụng',
    bankShortName: 'Techcombank',
    accountNo: '19034567890011',
    accountName: 'TRAN THI MY PHUNG',
  },
  {
    name: 'Mơ',
    bankShortName: 'TPBank',
    accountNo: '03456789012',
    accountName: 'LE THI MO',
  },
  {
    name: 'Đức Anh',
    bankShortName: 'MBBank',
    accountNo: '098765432100',
    accountName: 'PHAM DUC ANH',
  },
  {
    name: 'Thảo',
  },
]

describe('matchesFriendSearch', () => {
  it('trả về true khi từ khóa rỗng hoặc chỉ chứa khoảng trắng', () => {
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], '')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[4], '   ')).toBe(true)
  })

  it('khớp tên tiếng Việt không phân biệt dấu, hoa/thường và chữ đ/Đ', () => {
    expect(matchesFriendSearch(SAMPLE_FRIENDS[1], 'phung')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[1], 'PHỤNG')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[2], 'mo')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[3], 'duc')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[4], 'thao')).toBe(true)
  })

  it('khớp theo tên ngắn ngân hàng, số tài khoản và tên chủ tài khoản', () => {
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], 'vietcombank')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[1], '190345')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[2], 'LE THI MO')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[4], 'vietcombank')).toBe(false)
  })

  it('khớp nhiều từ rời rạc trên các trường khác nhau', () => {
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], 'sang vietcombank')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], 'sang 102345')).toBe(true)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], 'sang techcombank')).toBe(false)
  })

  it('không khớp mọi mục khi từ khóa chỉ chứa ký tự đặc biệt', () => {
    expect(matchesFriendSearch(SAMPLE_FRIENDS[0], '@@@')).toBe(false)
    expect(matchesFriendSearch(SAMPLE_FRIENDS[4], '---')).toBe(false)
  })
})

describe('filterFriendsByQuery', () => {
  it('trả về toàn bộ danh sách theo đúng thứ tự khi từ khóa rỗng', () => {
    const result = filterFriendsByQuery(SAMPLE_FRIENDS, '   ')
    expect(result).toEqual(SAMPLE_FRIENDS)
    expect(result).not.toBe(SAMPLE_FRIENDS)
  })

  it('lọc đúng các phần tử khớp và giữ nguyên thứ tự gốc', () => {
    expect(filterFriendsByQuery(SAMPLE_FRIENDS, 'bank').map((f) => f.name)).toEqual([
      'Sang',
      'Phụng',
      'Mơ',
      'Đức Anh',
    ])
    expect(filterFriendsByQuery(SAMPLE_FRIENDS, '@@@')).toEqual([])
  })
})
