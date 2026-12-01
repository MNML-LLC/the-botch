/**
 * date-utils.ts ユニットテスト — The botch
 *
 * 相対+絶対日付・会計年度・月次ラベルのフォーマット検証
 * 実行: npx vitest run tests/date-utils.test.ts
 */
import { describe, test, expect } from 'vitest'
import {
  formatDateAbs,
  formatDateRel,
  formatDateBoth,
  getFiscalYearFromDate,
  getFiscalYearName,
  getFiscalYearRange,
  getFiscalYearRangeByStartYear,
  getCurrentMonthRange,
  getPeriodRange,
  appendPeriodSearchParams,
  parsePeriodFromSearchParams,
  formatMonthLabel,
  parseEventDate,
  computeDisplayDate,
  formatFiscalYearLabel,
} from '@/lib/date-utils'

const JST_OFFSET_MS = 9 * 60 * 60 * 1000

describe('formatDateAbs', () => {
  test('`YYYY/M/D(週)` 形式', () => {
    // 2026-11-02 is Monday → (月)
    expect(formatDateAbs(new Date(2026, 10, 2))).toBe('2026/11/2(月)')
    // 2026-01-01 is Thursday → (木)
    expect(formatDateAbs(new Date(2026, 0, 1))).toBe('2026/1/1(木)')
  })

  test('文字列入力も扱える', () => {
    expect(formatDateAbs('2026-11-01T00:00:00')).toContain('2026/11/1')
  })
})

describe('formatDateRel', () => {
  const now = new Date(2026, 10, 1) // 2026-11-01

  test('今日', () => {
    expect(formatDateRel(new Date(2026, 10, 1), now)).toBe('今日')
  })

  test('昨日 / 明日', () => {
    expect(formatDateRel(new Date(2026, 9, 31), now)).toBe('昨日')
    expect(formatDateRel(new Date(2026, 10, 2), now)).toBe('明日')
  })

  test('N日前 / N日後', () => {
    expect(formatDateRel(new Date(2026, 9, 29), now)).toBe('3日前')
    expect(formatDateRel(new Date(2026, 10, 8), now)).toBe('7日後')
  })

  test('時刻違いで同日なら 今日', () => {
    const t = new Date(2026, 10, 1, 23, 59, 59)
    expect(formatDateRel(t, now)).toBe('今日')
  })
})

describe('formatDateBoth', () => {
  test('相対 · 絶対 を連結', () => {
    const now = new Date(2026, 10, 1)
    const d = new Date(2026, 9, 29) // 3日前
    expect(formatDateBoth(d, now)).toBe('3日前 · 2026/10/29(木)')
  })
})

describe('formatMonthLabel', () => {
  test('`YYYY/M` 形式', () => {
    expect(formatMonthLabel(new Date(2026, 10, 15))).toBe('2026/11')
    expect(formatMonthLabel(new Date(2026, 0, 1))).toBe('2026/1')
  })
})

describe('parseEventDate (既存)', () => {
  test('先頭 YYYYMMDD を抽出', () => {
    expect(parseEventDate('20260207_テニス')).toBe('2026-02-07')
  })
  test('マッチしない場合は null', () => {
    expect(parseEventDate('テニス')).toBeNull()
  })
  // Issue #426: 不正日付は migration (DO block) と挙動を揃えて null
  test('不正日付 2月30日 → null (Issue #426)', () => {
    expect(parseEventDate('20260230_テニス')).toBeNull()
  })
  test('不正日付 4月31日 → null (Issue #426)', () => {
    expect(parseEventDate('20260431_花見')).toBeNull()
  })
  test('閏年でない年の 2月29日 → null (Issue #426)', () => {
    expect(parseEventDate('20250229_test')).toBeNull()
  })
  test('閏年の 2月29日 → OK', () => {
    expect(parseEventDate('20240229_test')).toBe('2024-02-29')
  })
})

describe('getFiscalYearRange (JST ベース, Issue #426 / #432)', () => {
  // JST 時刻を UTC Date で表現するヘルパー
  const jstDate = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) =>
    new Date(Date.UTC(y, m, d, h, min, s, ms) - JST_OFFSET_MS)

  test('offset=0 (今期): JST 2026-11-01 00:00 は開始年 2026 / 表示年 2027 (2026/11〜2027/10)', () => {
    const r = getFiscalYearRange(jstDate(2026, 10, 1), 0)
    expect(r.fy).toBe(2026)
    expect(r.from).toEqual(jstDate(2026, 10, 1, 0, 0, 0, 0))
    expect(r.to).toEqual(jstDate(2027, 9, 31, 23, 59, 59, 999))
    // Issue #432: 年度は終わる年で呼ぶ
    expect(r.label).toBe('2027年度')
  })

  test('offset=-1 (前期): JST 2026-11-01 → 開始年 2025 / 表示年 2026 (2025/11〜2026/10)', () => {
    const r = getFiscalYearRange(jstDate(2026, 10, 1), -1)
    expect(r.fy).toBe(2025)
    expect(r.from).toEqual(jstDate(2025, 10, 1))
    expect(r.to).toEqual(jstDate(2026, 9, 31, 23, 59, 59, 999))
    expect(r.label).toBe('2026年度')
  })

  test('offset=1 (次期): JST 2026-11-01 → 開始年 2027 / 表示年 2028', () => {
    const r = getFiscalYearRange(jstDate(2026, 10, 1), 1)
    expect(r.fy).toBe(2027)
    expect(r.label).toBe('2028年度')
  })

  test('JST 境界 10/31 23:59 は前年度に属する (Issue #432: 終わる年 = 2026年度)', () => {
    const r = getFiscalYearRange(jstDate(2026, 9, 31, 23, 59, 59, 999), 0)
    expect(r.fy).toBe(2025)
    expect(r.label).toBe('2026年度')
  })

  test('JST 境界 11/1 00:00 は当年度に属する (Issue #432: 終わる年 = 2027年度)', () => {
    const r = getFiscalYearRange(jstDate(2026, 10, 1, 0, 0, 0, 0), 0)
    expect(r.fy).toBe(2026)
    expect(r.label).toBe('2027年度')
  })

  test('閏年 JST 2024/2/29 → 開始年 2023 / 表示年 2024 (2023/11〜2024/10)', () => {
    const r = getFiscalYearRange(jstDate(2024, 1, 29), 0)
    expect(r.fy).toBe(2023)
    expect(r.from).toEqual(jstDate(2023, 10, 1))
    expect(r.to).toEqual(jstDate(2024, 9, 31, 23, 59, 59, 999))
    expect(r.label).toBe('2024年度')
  })

  test('年末年始跨ぎ JST 2027/1/15 → 開始年 2026 / 表示年 2027', () => {
    const r = getFiscalYearRange(jstDate(2027, 0, 15), 0)
    expect(r.fy).toBe(2026)
    expect(r.label).toBe('2027年度')
  })

  test('ref 省略時は "今" を基準に動く', () => {
    const r = getFiscalYearRange()
    const expectedFy = getFiscalYearFromDate(new Date())
    expect(r.fy).toBe(expectedFy)
  })
})

describe('getFiscalYearRangeByStartYear (Issue #432)', () => {
  const jstDate = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) =>
    new Date(Date.UTC(y, m, d, h, min, s, ms) - JST_OFFSET_MS)

  test('開始年 2026 → 2026/11/1 JST 〜 2027/10/31 JST, label=2027年度', () => {
    const r = getFiscalYearRangeByStartYear(2026)
    expect(r.fy).toBe(2026)
    expect(r.from).toEqual(jstDate(2026, 10, 1))
    expect(r.to).toEqual(jstDate(2027, 9, 31, 23, 59, 59, 999))
    expect(r.label).toBe('2027年度')
  })
})

describe('getFiscalYearName (Issue #432: 年度名の共通関数)', () => {
  const jstDate = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) =>
    new Date(Date.UTC(y, m, d, h, min, s, ms) - JST_OFFSET_MS)

  test('開始年 + 1 を返す (= 終わる年)', () => {
    expect(getFiscalYearName(jstDate(2026, 10, 1))).toBe(2027) // 2026/11/1 JST → 2027年度
    expect(getFiscalYearName(jstDate(2027, 0, 15))).toBe(2027) // 2027/1/15 JST → 2027年度
    expect(getFiscalYearName(jstDate(2027, 9, 31, 23, 59))).toBe(2027) // 2027/10/31 23:59 → 2027年度
  })

  test('境界 (Issue #432 受け入れ条件): JST 10/31 23:59 → 2026年度 (= 2026)', () => {
    expect(getFiscalYearName(jstDate(2026, 9, 31, 23, 59, 59, 999))).toBe(2026)
  })

  test('境界 (Issue #432 受け入れ条件): JST 11/1 00:00 → 2027年度 (= 2027)', () => {
    expect(getFiscalYearName(jstDate(2026, 10, 1, 0, 0, 0, 0))).toBe(2027)
  })
})

describe('getFiscalYearFromDate (JST 境界, Issue #426 / #432: 開始年基準)', () => {
  const jstDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(Date.UTC(y, m, d, h, min) - JST_OFFSET_MS)

  test('JST 10/31 23:59 → 開始年 (前年)', () => {
    expect(getFiscalYearFromDate(jstDate(2026, 9, 31, 23, 59))).toBe(2025)
  })

  test('JST 11/1 00:00 → 開始年 (当年)', () => {
    expect(getFiscalYearFromDate(jstDate(2026, 10, 1, 0, 0))).toBe(2026)
  })

  test('JST 2027/1/15 → 開始年 2026 (= 2027年度の内部表現)', () => {
    expect(getFiscalYearFromDate(jstDate(2027, 0, 15))).toBe(2026)
  })

  test('JST 2026/5/15 → 開始年 2025 (= 2026年度の内部表現)', () => {
    expect(getFiscalYearFromDate(jstDate(2026, 4, 15))).toBe(2025)
  })
})

describe('getCurrentMonthRange (JST 基準, 月初〜月末, Issue #426)', () => {
  // JST 時刻を UTC Date で表現するヘルパー
  const jstDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(Date.UTC(y, m, d, h, min) - JST_OFFSET_MS)

  test('JST 2026-11-15 14:30 → from=JST 11/1 00:00, to=JST 11/30 23:59:59.999', () => {
    const ref = jstDate(2026, 10, 15, 14, 30)
    const r = getCurrentMonthRange(ref)
    expect(r.from).toEqual(jstDate(2026, 10, 1, 0, 0))
    // JST 11/30 23:59:59.999 = JST 12/1 00:00 の 1ms 前
    expect(r.to).toEqual(new Date(Date.UTC(2026, 11, 1) - JST_OFFSET_MS - 1))
    expect(r.label).toBe('2026/11月')
  })

  test('JST 境界 2026-10-31T15:00Z (= JST 2026-11-01 00:00) は 11 月に属する', () => {
    const ref = new Date('2026-10-31T15:00:00.000Z')
    const r = getCurrentMonthRange(ref)
    expect(r.from).toEqual(jstDate(2026, 10, 1, 0, 0))
    expect(r.to).toEqual(new Date(Date.UTC(2026, 11, 1) - JST_OFFSET_MS - 1))
    expect(r.label).toBe('2026/11月')
  })

  test('JST 境界 2026-10-31T14:59Z (= JST 2026-10-31 23:59) は 10 月に属する', () => {
    const ref = new Date('2026-10-31T14:59:00.000Z')
    const r = getCurrentMonthRange(ref)
    expect(r.from).toEqual(jstDate(2026, 9, 1, 0, 0))
    expect(r.to).toEqual(new Date(Date.UTC(2026, 10, 1) - JST_OFFSET_MS - 1))
    expect(r.label).toBe('2026/10月')
  })

  test('to は月末 (今月の先の予定も今月に入る): JST 2026-11-01 の時点で to は 11/30 23:59', () => {
    const ref = jstDate(2026, 10, 1, 0, 0)
    const r = getCurrentMonthRange(ref)
    // 11/19 のイベント (= 今月の "先" の予定) も to <= 範囲内
    const future = jstDate(2026, 10, 19, 10, 0)
    expect(future.getTime()).toBeGreaterThan(ref.getTime())
    expect(future.getTime()).toBeLessThanOrEqual(r.to.getTime())
  })

  test('年またぎ: JST 2027-01-10 → from=JST 1/1, to=JST 1/31 23:59:59.999', () => {
    const ref = jstDate(2027, 0, 10)
    const r = getCurrentMonthRange(ref)
    expect(r.from).toEqual(jstDate(2027, 0, 1))
    expect(r.to).toEqual(new Date(Date.UTC(2027, 1, 1) - JST_OFFSET_MS - 1))
    expect(r.label).toBe('2027/1月')
  })
})

describe('getPeriodRange', () => {
  const ref = new Date(2026, 10, 15) // 2026-11-15 (2027年度の中盤)

  // UTC Date を JST 側に戻して年月を読むユーティリティ
  const jstYear = (d: Date) =>
    new Date(d.getTime() + JST_OFFSET_MS).getUTCFullYear()
  const jstMonth = (d: Date) =>
    new Date(d.getTime() + JST_OFFSET_MS).getUTCMonth()

  test('current-month (JST 月初〜月末, Issue #426)', () => {
    // ref = JST 2026-11-15 中盤 (TZ 独立にするため UTC で明示的に組む)
    const refJst = new Date(Date.UTC(2026, 10, 15, 9, 0) - JST_OFFSET_MS)
    const r = getPeriodRange('current-month', refJst)
    // JST 11/1 00:00 と JST 11/30 23:59:59.999
    expect(r.from).toEqual(new Date(Date.UTC(2026, 10, 1) - JST_OFFSET_MS))
    expect(r.to).toEqual(new Date(Date.UTC(2026, 11, 1) - JST_OFFSET_MS - 1))
    expect(r.label).toBe('今月')
  })

  test('current-fy', () => {
    const r = getPeriodRange('current-fy', ref)
    expect(jstYear(r.from!)).toBe(2026)
    expect(jstMonth(r.from!)).toBe(10) // JST 11月
    expect(jstYear(r.to!)).toBe(2027)
    expect(r.label).toBe('今期')
  })

  test('last-fy', () => {
    const r = getPeriodRange('last-fy', ref)
    expect(jstYear(r.from!)).toBe(2025)
    expect(jstYear(r.to!)).toBe(2026)
    expect(r.label).toBe('前期')
  })

  test('all は from/to とも null', () => {
    const r = getPeriodRange('all', ref)
    expect(r.from).toBeNull()
    expect(r.to).toBeNull()
    expect(r.label).toBe('全期間')
  })

  test('custom は入力をパースして返す', () => {
    const r = getPeriodRange('custom', ref, { from: '2026-01-01', to: '2026-06-30' })
    expect(r.from?.toISOString().slice(0, 10)).toBe('2026-01-01')
    expect(r.to?.toISOString().slice(0, 10)).toBe('2026-06-30')
  })

  test('custom で値が無ければ null', () => {
    const r = getPeriodRange('custom', ref, {})
    expect(r.from).toBeNull()
    expect(r.to).toBeNull()
  })
})

describe('appendPeriodSearchParams', () => {
  test('all は何も書かない', () => {
    const p = new URLSearchParams()
    appendPeriodSearchParams(p, { period: 'all' })
    expect(p.toString()).toBe('')
  })

  test('current-fy は period のみ', () => {
    const p = new URLSearchParams()
    appendPeriodSearchParams(p, { period: 'current-fy' })
    expect(p.get('period')).toBe('current-fy')
    expect(p.get('from')).toBeNull()
  })

  test('custom は from/to も書く', () => {
    const p = new URLSearchParams()
    appendPeriodSearchParams(p, { period: 'custom', from: '2026-01-01', to: '2026-06-30' })
    expect(p.get('period')).toBe('custom')
    expect(p.get('from')).toBe('2026-01-01')
    expect(p.get('to')).toBe('2026-06-30')
  })
})

describe('parsePeriodFromSearchParams', () => {
  const now = new Date(2026, 10, 15) // 2026-11-15
  const jstYear = (d: Date) =>
    new Date(d.getTime() + JST_OFFSET_MS).getUTCFullYear()
  const jstMonth = (d: Date) =>
    new Date(d.getTime() + JST_OFFSET_MS).getUTCMonth()

  test('period=current-fy → 2027年度 (2026/11〜2027/10)', () => {
    const p = new URLSearchParams({ period: 'current-fy' })
    const r = parsePeriodFromSearchParams(p, now)
    expect(jstYear(r.from!)).toBe(2026)
    expect(jstMonth(r.from!)).toBe(10)
    expect(jstYear(r.to!)).toBe(2027)
  })

  test('period=last-fy → 2026年度 (2025/11〜2026/10)', () => {
    const p = new URLSearchParams({ period: 'last-fy' })
    const r = parsePeriodFromSearchParams(p, now)
    expect(jstYear(r.from!)).toBe(2025)
    expect(jstYear(r.to!)).toBe(2026)
  })

  test('period=all → null, null', () => {
    const p = new URLSearchParams({ period: 'all' })
    const r = parsePeriodFromSearchParams(p, now)
    expect(r.from).toBeNull()
    expect(r.to).toBeNull()
  })

  test('period=custom + from/to', () => {
    const p = new URLSearchParams({ period: 'custom', from: '2026-01-01', to: '2026-06-30' })
    const r = parsePeriodFromSearchParams(p, now)
    expect(r.from?.toISOString().slice(0, 10)).toBe('2026-01-01')
    expect(r.to?.toISOString().slice(0, 10)).toBe('2026-06-30')
  })

  test('backward compat: year=2027 → 2027年度 (= 2026/11/1 JST 〜 2027/10/31 JST, Issue #432)', () => {
    const p = new URLSearchParams({ year: '2027' })
    const r = parsePeriodFromSearchParams(p, now)
    // 2026/11/1 00:00 JST = UTC 2026/10/31 15:00
    expect(r.from).toEqual(new Date(Date.UTC(2026, 10, 1) - JST_OFFSET_MS))
    // 2027/10/31 23:59:59.999 JST = UTC 2027/10/31 14:59:59.999
    expect(r.to).toEqual(
      new Date(Date.UTC(2027, 9, 31, 23, 59, 59, 999) - JST_OFFSET_MS),
    )
  })

  test('year=YYYY と period=current-fy は "今" が同じ年度なら同一範囲を返す (Issue #432)', () => {
    // 2027年度 (2026/11〜2027/10) 中盤の今
    const nowFy = new Date(Date.UTC(2027, 0, 15) - JST_OFFSET_MS) // JST 2027-01-15
    const fromYear = parsePeriodFromSearchParams(new URLSearchParams({ year: '2027' }), nowFy)
    const fromPeriod = parsePeriodFromSearchParams(
      new URLSearchParams({ period: 'current-fy' }),
      nowFy,
    )
    expect(fromYear.from).toEqual(fromPeriod.from)
    expect(fromYear.to).toEqual(fromPeriod.to)
  })

  test('from/to のみ', () => {
    const p = new URLSearchParams({ from: '2026-05-01', to: '2026-06-01' })
    const r = parsePeriodFromSearchParams(p, now)
    expect(r.from?.toISOString().slice(0, 10)).toBe('2026-05-01')
    expect(r.to?.toISOString().slice(0, 10)).toBe('2026-06-01')
  })

  test('何も無ければ null, null', () => {
    const p = new URLSearchParams()
    const r = parsePeriodFromSearchParams(p, now)
    expect(r.from).toBeNull()
    expect(r.to).toBeNull()
  })
})

describe('formatFiscalYearLabel (Issue #426 / #432)', () => {
  test('表示年 (= 終わる年) を受け取って `N年度` 形式を返す', () => {
    // Issue #432: availableYears や year= は表示年 (終わる年)。
    // この関数はその数値をそのままラベル化する。
    expect(formatFiscalYearLabel(2027)).toBe('2027年度')
    expect(formatFiscalYearLabel(2026)).toBe('2026年度')
    expect(formatFiscalYearLabel(2025)).toBe('2025年度')
  })
})

describe('computeDisplayDate (既存)', () => {
  test('eventName 優先', () => {
    const r = computeDisplayDate('20260207_テニス', '2026-03-01', '2026-02-01')
    expect(r?.toISOString().slice(0, 10)).toBe('2026-02-07')
  })
  test('eventName なければ paymentDeadline', () => {
    const r = computeDisplayDate('テニス', '2026-03-01', '2026-02-01')
    expect(r?.toISOString().slice(0, 10)).toBe('2026-03-01')
  })
  test('両方なければ detailDeadline', () => {
    const r = computeDisplayDate('テニス', null, '2026-02-01')
    expect(r?.toISOString().slice(0, 10)).toBe('2026-02-01')
  })
  test('どれもなければ null', () => {
    expect(computeDisplayDate('テニス', null, null)).toBeNull()
  })
  // Issue #426: eventName の先頭 8 桁が不正日付なら paymentDeadline → detailDeadline にフォールバック
  test('不正日付 20260230 → paymentDeadline にフォールバック (Issue #426)', () => {
    const r = computeDisplayDate('20260230_テニス', '2026-03-01', '2026-02-01')
    expect(r?.toISOString().slice(0, 10)).toBe('2026-03-01')
  })
  test('不正日付 + paymentDeadline なし → detailDeadline にフォールバック', () => {
    const r = computeDisplayDate('20260230_テニス', null, '2026-02-01')
    expect(r?.toISOString().slice(0, 10)).toBe('2026-02-01')
  })
  test('不正日付 + 両方なし → null', () => {
    expect(computeDisplayDate('20260230_テニス', null, null)).toBeNull()
  })
})
