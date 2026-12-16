/**
 * Bộ kiểm thử đơn vị cho module xử lý tiền tệ VND (`money.ts`).
 * Bao gồm định dạng hiển thị, viết tắt tiền và phép cộng/trừ nhanh trong biểu thức VND.
 */
import { describe, expect, it } from 'vitest'
import { formatSignedVND, formatVND, isIncompleteMoneyExpression, parseVND } from './money'

describe('formatVND', () => {
  it('định dạng số tiền dương, bằng 0 và âm theo dấu chấm hàng nghìn và hậu tố đ', () => {
    expect(formatVND(190000)).toBe('190.000đ')
    expect(formatVND(0)).toBe('0đ')
    expect(formatVND(-50000)).toBe('-50.000đ')
    // Tổng chi mẫu trong Google Sheet (575k + 260k + 80k + 190k)
    expect(formatVND(1105000)).toBe('1.105.000đ')
  })

  it('trả về dấu gạch ngang "—" khi giá trị không hữu hạn (NaN, Infinity)', () => {
    expect(formatVND(NaN)).toBe('—')
    expect(formatVND(Infinity)).toBe('—')
    expect(formatVND(-Infinity)).toBe('—')
  })
})

describe('formatSignedVND', () => {
  it('hiển thị dấu + cho số dương, - cho số âm và không dấu cho 0đ', () => {
    // Số dư mẫu của Sang và Chung trong DESIGN.md §8.1
    expect(formatSignedVND(826250)).toBe('+826.250đ')
    expect(formatSignedVND(-273750)).toBe('-273.750đ')
    expect(formatSignedVND(0)).toBe('0đ')
  })

  it('trả về dấu gạch ngang "—" khi giá trị không hữu hạn (NaN, Infinity)', () => {
    expect(formatSignedVND(NaN)).toBe('—')
    expect(formatSignedVND(Infinity)).toBe('—')
  })
})

describe('parseVND', () => {
  it.each([
    ['45', 45000],
    ['190', 190000],
    ['4500', 4500],
    ['45500', 45500],
    ['45.500', 45500],
    ['45đ', 45],
    ['190000', 190000],
    ['190.000', 190000],
    ['190,000', 190000],
    ['190 000', 190000],
    ['190.000đ', 190000],
    ['190000 vnd', 190000],
    ['190k', 190000],
    ['190K', 190000],
    ['45k5', 45500],
    ['45.5k', 45500],
    ['45,5k', 45500],
    ['1tr', 1000000],
    ['1m', 1000000],
    ['1 triệu', 1000000],
    ['1tr2', 1200000],
    ['1.2tr', 1200000],
    ['1,2tr', 1200000],
    ['1m2', 1200000],
    ['1tr25', 1250000],
    ['1tr250', 1250000],
    ['1tr05', 1050000],
    ['1tr050', 1050000],
    ['1tr50k', 1050000],
  ])('phân tích chuỗi hợp lệ %s → %i', (input, out) => {
    expect(parseVND(input)).toBe(out)
  })

  it.each(['0', '', 'abc', '-5k', '12.34.56', '1000000001', '2tr'.repeat(2)])(
    'từ chối chuỗi không hợp lệ hoặc vượt biên %s',
    (s) => {
      expect(parseVND(s)).toBeNull()
    },
  )

  it('cho phép số 0 khi bật tùy chọn allowZero (ô số cố định)', () => {
    expect(parseVND('0', { allowZero: true })).toBe(0)
  })

  it('xử lý khoảng trắng lạ (NBSP), dấu + ở đầu và từ chối số thập phân mơ hồ', () => {
    // Review Focus #3: dữ liệu dán từ iOS/Zalo thường dính non-breaking space (\u00A0)
    expect(parseVND('\u00A0190.000\u00A0đ ')).toBe(190000)
    expect(parseVND(' 190k ')).toBe(190000)
    expect(parseVND('+190k')).toBe(190000)
    expect(parseVND('1.5')).toBeNull()
  })

  it('chuẩn hóa chuỗi Unicode dạng tách dấu NFD (dán từ macOS/Word) sang NFC', () => {
    // Chữ "triệu" viết ở dạng NFD: e + dấu nặng (\u0323) + dấu mũ (\u0302)
    expect(parseVND('1 trie\u0323\u0302u')).toBe(1000000)
  })

  it('coi dấu chấm trước hậu tố k/tr là dấu thập phân theo DESIGN.md §8.1', () => {
    // Dấu "." trước hậu tố được hiểu là thập phân (1.000k = 1 * 1000); UI sẽ có preview để người dùng thấy ngay
    expect(parseVND('1.000k')).toBe(1000)
  })

  it('cộng và trừ nhiều số hạng, kể cả khi trộn cách viết và hậu tố tiền tệ', () => {
    expect(parseVND('45+15k')).toBe(60000)
    expect(parseVND('45+45500')).toBe(90500)
    expect(parseVND('45k+35k')).toBe(80000)
    expect(parseVND('200k - 20k + 15k5')).toBe(195500)
    expect(parseVND('80.000đ + 15k')).toBe(95000)
    expect(parseVND('1tr2 - 200k')).toBe(1000000)
    expect(parseVND('+45k + 15k')).toBe(60000)
  })

  it('chuẩn hóa dấu trừ Unicode trong biểu thức', () => {
    expect(parseVND('80k − 15k')).toBe(65000)
    expect(parseVND('80k – 15k')).toBe(65000)
  })

  it('chỉ cho phép tổng bằng 0 khi bật allowZero và từ chối tổng âm', () => {
    expect(parseVND('50k - 50k')).toBeNull()
    expect(parseVND('50k - 50k', { allowZero: true })).toBe(0)
    expect(parseVND('50k - 60k', { allowZero: true })).toBeNull()
    expect(parseVND('50k - 60k + 20k')).toBe(10000)
  })

  it('từ chối biểu thức cụt, toán tử liên tiếp, số hạng sai và tổng vượt biên', () => {
    for (const expression of [
      '45k+',
      '45k-',
      '45k++10k',
      '45k+-10k',
      '45k--10k',
      '-5k+10k',
      '45k+abc',
      '45k+1.5',
      '1000000000+1',
    ]) {
      expect(parseVND(expression)).toBeNull()
    }
    expect(parseVND('9007199254740991+1')).toBeNull()
  })
})

describe('isIncompleteMoneyExpression', () => {
  it.each(['45k+', '45k + 10k - ', '80k −'])('nhận diện biểu thức còn chờ số hạng: %s', (input) => {
    expect(isIncompleteMoneyExpression(input)).toBe(true)
  })

  it.each(['+', '45k++', 'abc+', '50k-60k+', '45k'])(
    'không nhận diện biểu thức chưa hợp lệ hoặc đã hoàn chỉnh: %s',
    (input) => {
      expect(isIncompleteMoneyExpression(input)).toBe(false)
    },
  )
})
