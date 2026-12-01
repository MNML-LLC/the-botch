// カレンダー表示用日付ユーティリティ

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'] as const

/**
 * イベント名から日付をパース（例: "20260207_テニス" → "2026-02-07"）
 * 先頭8桁が YYYYMMDD パターンかつカレンダー上存在する日付の場合のみ抽出。
 * 20260230 のような不正日付は null を返す (Issue #426: migration と挙動を揃える)。
 */
export function parseEventDate(eventName: string): string | null {
  const match = eventName.match(/^(\d{4})(\d{2})(\d{2})/)
  if (!match) return null
  const [, y, m, d] = match
  const year = Number(y)
  const month = Number(m)
  const day = Number(d)
  // UTC で組み立ててラウンドトリップし、オーバーフロー (例: 2/30 → 3/2) を弾く
  const built = new Date(Date.UTC(year, month - 1, day))
  if (
    built.getUTCFullYear() !== year ||
    built.getUTCMonth() !== month - 1 ||
    built.getUTCDate() !== day
  ) {
    return null
  }
  return `${y}-${m}-${d}`
}

function toDate(input: Date | string): Date {
  return input instanceof Date ? input : new Date(input)
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/**
 * 絶対日付（例: `2026/11/2(日)`）
 */
export function formatDateAbs(date: Date | string): string {
  const d = toDate(date)
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS_JA[d.getDay()]})`
}

/**
 * 相対日付（例: `今日` / `昨日` / `3日前` / `明日` / `3日後`）
 * `now` を指定しない場合は `new Date()` を使用。
 */
export function formatDateRel(date: Date | string, now: Date = new Date()): string {
  const target = startOfDay(toDate(date))
  const base = startOfDay(now)
  const diff = Math.round((target.getTime() - base.getTime()) / (1000 * 60 * 60 * 24))
  if (diff === 0) return '今日'
  if (diff === -1) return '昨日'
  if (diff === 1) return '明日'
  if (diff < 0) return `${-diff}日前`
  return `${diff}日後`
}

/**
 * 相対日付 + 絶対日付（例: `3日前 · 2026/11/2(日)`）
 */
export function formatDateBoth(date: Date | string, now: Date = new Date()): string {
  return `${formatDateRel(date, now)} · ${formatDateAbs(date)}`
}

/**
 * 月次チャート軸ラベル（例: `2026/11`）
 */
export function formatMonthLabel(date: Date | string): string {
  const d = toDate(date)
  return `${d.getFullYear()}/${d.getMonth() + 1}`
}

/**
 * 期間フィルタ値（UI/API 共通）
 * - current-month: 今月（月初〜現在時刻）
 * - current-fy:    今期（会計年度 11 月始まり）
 * - last-fy:       前期（1 つ前の会計年度）
 * - all:           全期間
 * - custom:        カスタム範囲（from/to を併用）
 */
export type PeriodValue =
  | 'current-month'
  | 'current-fy'
  | 'last-fy'
  | 'all'
  | 'custom'

/**
 * 期間フィルタ状態（コンポーネントが保持する値）
 */
export interface PeriodState {
  period: PeriodValue
  from?: string
  to?: string
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000

/**
 * 指定日が JST でどの会計年度 (開始年) に属するかを返す
 * 境界: 10/31 JST は前年 FY、11/1 00:00 JST は当年 FY
 *
 * 注: 「開始年」(= FY 内部表現。2026/11〜2027/10 は 2026) を返す。
 * 画面表示用の「終わる年」(2027) が欲しい場合は {@link getFiscalYearName} を使う。
 */
export function getFiscalYearFromDate(date: Date | string): number {
  const d = toDate(date)
  // JST の年月を取るために UTC+9 シフトして UTC コンポーネントを読む
  const jst = new Date(d.getTime() + JST_OFFSET_MS)
  const month = jst.getUTCMonth() + 1
  const year = jst.getUTCFullYear()
  return month >= 11 ? year : year - 1
}

/**
 * 指定日が属する会計年度の「表示年」(= 終わる年, startYear + 1) を返す。
 * CEO 決定 (Issue #432): 年度は終わる年で呼ぶ。
 *   - 2026/11/1〜2027/10/31 → 2027 (= 「2027年度」)
 *   - 境界 10/31 23:59 JST → 2026年度 / 11/1 00:00 JST → 2027年度
 *
 * 画面表示・`year=YYYY` クエリ・`availableYears` は全てこの値を使う。
 * これが「年度名の算出を 1 か所に集約する」共通関数 (Issue #432 要件 1)。
 */
export function getFiscalYearName(date: Date | string): number {
  return getFiscalYearFromDate(date) + 1
}

/**
 * 会計年度開始年 (JST) から range を組み立てる内部ヘルパー。
 * 会計年度: 11月1日 00:00 JST 〜 翌年10月31日 23:59:59.999 JST
 */
function fiscalYearRangeFromStart(
  startYear: number,
): { from: Date; to: Date; label: string; fy: number } {
  // JST 11/1 00:00 = UTC (startYear, 10, 1) - 9h
  const from = new Date(Date.UTC(startYear, 10, 1, 0, 0, 0, 0) - JST_OFFSET_MS)
  // JST 翌年 10/31 23:59:59.999 = UTC (startYear+1, 9, 31, 23, 59, 59, 999) - 9h
  const to = new Date(
    Date.UTC(startYear + 1, 9, 31, 23, 59, 59, 999) - JST_OFFSET_MS,
  )
  // Issue #432: 年度は終わる年で呼ぶ (2026/11〜2027/10 = 「2027年度」)
  const label = `${startYear + 1}年度`
  return { from, to, label, fy: startYear }
}

/**
 * 指定日が属する会計年度の範囲を offset 分ずらして返す
 * offset=0 → 今期、offset=-1 → 前期、offset=1 → 次期
 * 会計年度: 11月1日 00:00 JST 〜 翌年10月31日 23:59:59.999 JST
 *
 * 境界は JST 基準 (Vercel UTC 等でも同じ結果になる)。11/1 00:00 JST の記録は今期に入る。
 * `fy` は会計年度の「開始年」(内部表現)、`label` は「終わる年」で命名した表示文字列。
 */
export function getFiscalYearRange(
  ref: Date | string = new Date(),
  offset: number = 0,
): { from: Date; to: Date; label: string; fy: number } {
  const baseFy = getFiscalYearFromDate(ref)
  return fiscalYearRangeFromStart(baseFy + offset)
}

/**
 * 会計年度の「開始年」から range を取得する (fy-badges 等で fy を既に持っている場合向け)。
 */
export function getFiscalYearRangeByStartYear(
  startYear: number,
): { from: Date; to: Date; label: string; fy: number } {
  return fiscalYearRangeFromStart(startYear)
}

/**
 * 指定日が属する「月初〜月末」の範囲 (JST 基準)
 * Issue #426: Vercel UTC 実行でも JST 基準の月で判定する。
 * `to` は月末 23:59:59.999 JST (今月の先の予定も今月扱いになる — displayDate 基準フィルタのため)。
 *
 * 例: ref = 2026-10-31T15:00:00Z (= JST 2026-11-01 00:00) → 2026年11月の範囲を返す。
 */
export function getCurrentMonthRange(ref: Date = new Date()): {
  from: Date
  to: Date
  label: string
} {
  const jst = new Date(ref.getTime() + JST_OFFSET_MS)
  const y = jst.getUTCFullYear()
  const m = jst.getUTCMonth() // 0-11
  // JST y/m/1 00:00 = UTC (y, m, 1) - 9h
  const from = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - JST_OFFSET_MS)
  // JST 月末 23:59:59.999 = JST 翌月 1 日の 1ms 前 = UTC (y, m+1, 1) - 9h - 1ms
  const to = new Date(Date.UTC(y, m + 1, 1, 0, 0, 0, 0) - JST_OFFSET_MS - 1)
  const label = `${y}/${m + 1}月`
  return { from, to, label }
}

/**
 * 会計年度の表示年 (= 終わる年, startYear + 1) を "2027年度" 表記にする UI ヘルパー。
 * Issue #432 で年度表示を「終わる年」に統一した。
 * `availableYears` / `year=YYYY` は全てこの表示年 (数値) を扱うので、
 * 年セレクタや年ラベルは常にこの関数を通すこと。
 */
export function formatFiscalYearLabel(displayYear: number): string {
  return `${displayYear}年度`
}

/**
 * PeriodValue を日付範囲に変換（all / custom は null を返す場合あり）
 */
export function getPeriodRange(
  period: PeriodValue,
  ref: Date = new Date(),
  custom?: { from?: string; to?: string },
): { from: Date | null; to: Date | null; label: string } {
  switch (period) {
    case 'current-month': {
      const r = getCurrentMonthRange(ref)
      return { from: r.from, to: r.to, label: '今月' }
    }
    case 'current-fy': {
      const r = getFiscalYearRange(ref, 0)
      return { from: r.from, to: r.to, label: '今期' }
    }
    case 'last-fy': {
      const r = getFiscalYearRange(ref, -1)
      return { from: r.from, to: r.to, label: '前期' }
    }
    case 'all':
      return { from: null, to: null, label: '全期間' }
    case 'custom': {
      const f = custom?.from ? new Date(custom.from) : null
      const t = custom?.to ? new Date(custom.to) : null
      return { from: f, to: t, label: 'カスタム' }
    }
  }
}

/**
 * PeriodState を URLSearchParams 系クエリに書き出す
 * - all: 何も書かない
 * - current-month / current-fy / last-fy: period=... のみ
 * - custom: period=custom + from/to
 */
export function appendPeriodSearchParams(
  params: URLSearchParams,
  state: PeriodState,
): void {
  if (state.period === 'all') return
  params.set('period', state.period)
  if (state.period === 'custom') {
    if (state.from) params.set('from', state.from)
    if (state.to) params.set('to', state.to)
  }
}

/**
 * サーバー側: SearchParams から期間フィルタを解釈して Date 範囲を返す
 * 優先順: period > from/to > year（後方互換）
 */
export function parsePeriodFromSearchParams(
  searchParams: URLSearchParams,
  now: Date = new Date(),
): { from: Date | null; to: Date | null } {
  const periodParam = searchParams.get('period') as PeriodValue | null
  const fromParam = searchParams.get('from')
  const toParam = searchParams.get('to')
  const yearParam = searchParams.get('year')

  if (periodParam) {
    const range = getPeriodRange(periodParam, now, {
      from: fromParam ?? undefined,
      to: toParam ?? undefined,
    })
    return { from: range.from, to: range.to }
  }
  if (fromParam || toParam) {
    return {
      from: fromParam ? new Date(fromParam) : null,
      to: toParam ? new Date(toParam) : null,
    }
  }
  if (yearParam) {
    const n = Number(yearParam)
    if (Number.isFinite(n)) {
      // year=YYYY は会計年度の「表示年」(= 終わる年) として扱う。
      // Issue #432: 2026/11〜2027/10 = 「2027年度」なので year=2027 → startYear=2026。
      // (Issue #426 で導入した「開始年基準」から 1 年シフトしている。)
      // 境界は JST 基準 (getFiscalYearRange が JST の UTC 表現を返す)。
      const r = getFiscalYearRangeByStartYear(n - 1)
      return { from: r.from, to: r.to }
    }
  }
  return { from: null, to: null }
}

/**
 * WarikanEvent の displayDate を算出する
 * 優先順: eventName先頭YYYYMMDD → paymentDeadline → detailDeadline → null
 */
export function computeDisplayDate(
  eventName: string,
  paymentDeadline: Date | string | null,
  detailDeadline: Date | string | null,
): Date | null {
  // 1. eventName の先頭8桁が YYYYMMDD パターン
  const parsed = parseEventDate(eventName)
  if (parsed) {
    return new Date(parsed)
  }

  // 2. paymentDeadline
  if (paymentDeadline) {
    return paymentDeadline instanceof Date ? paymentDeadline : new Date(paymentDeadline)
  }

  // 3. detailDeadline
  if (detailDeadline) {
    return detailDeadline instanceof Date ? detailDeadline : new Date(detailDeadline)
  }

  return null
}
