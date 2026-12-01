/**
 * /api/otokogi GET・POST の単体テスト
 *
 * Prisma クライアントおよび stats-cache を vi.mock でモックし、
 * Route Handler の入出力・バリデーション・エラーハンドリング・キャッシュ無効化を
 * DB なしで検証する。
 * 実行: npx vitest run tests/otokogi-route.test.ts
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createRequest, parseResponse } from './helpers'

// Prisma クライアントをモック（Route Handler のインポート前に定義。vi.mock は hoisting される）
vi.mock('@/lib/prisma', () => ({
  prisma: {
    otokogiEvent: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
  },
}))

// 統計キャッシュ無効化の呼び出し検証用にモック
// 本体は Promise を返す非同期関数なのでモックも Promise を返すようにする
vi.mock('@/lib/stats-cache', () => ({
  invalidateStatsCache: vi.fn().mockResolvedValue(undefined),
  getCachedStats: vi.fn().mockResolvedValue(null),
  setCachedStats: vi.fn().mockResolvedValue(undefined),
}))

// モック定義後にインポート
import { prisma } from '@/lib/prisma'
import { invalidateStatsCache } from '@/lib/stats-cache'
import { GET, POST } from '@/app/api/otokogi/route'

type MockFn = ReturnType<typeof vi.fn>
const mockedFindMany = prisma.otokogiEvent.findMany as unknown as MockFn
const mockedCreate = prisma.otokogiEvent.create as unknown as MockFn
const mockedInvalidateStatsCache = invalidateStatsCache as unknown as MockFn

let consoleErrorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  // handleApiError は 500 パスで console.error を呼ぶので抑制する
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleErrorSpy.mockRestore()
})

// ============================================================
// GET /api/otokogi
// ============================================================
describe('GET /api/otokogi', () => {
  test('フィルタなし → 200 と data / nextCursor:null を返す', async () => {
    const fakeEvents = [
      { id: 'e1', eventName: '男気1', eventDate: new Date('2026-01-01') },
      { id: 'e2', eventName: '男気2', eventDate: new Date('2026-02-01') },
    ]
    mockedFindMany.mockResolvedValue(fakeEvents)

    const res = await GET(createRequest('/api/otokogi'))
    const { status, data } = await parseResponse<{
      data: typeof fakeEvents
      nextCursor: string | null
    }>(res)

    expect(status).toBe(200)
    expect(data.data).toHaveLength(2)
    expect(data.nextCursor).toBeNull()
    expect(mockedFindMany).toHaveBeenCalledTimes(1)
    expect(mockedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        take: 21, // 次ページ判定用に take+1
        orderBy: { eventDate: 'desc' },
      })
    )
  })

  test('year=YYYY → eventDate に年度 (表示年=終わる年, JST) の範囲が設定される (Issue #432)', async () => {
    mockedFindMany.mockResolvedValue([])
    // Issue #432: year=2027 = 「2027年度」(= 2026/11〜2027/10)
    await GET(createRequest('/api/otokogi', { searchParams: { year: '2027' } }))

    const callArgs = mockedFindMany.mock.calls[0][0] as {
      where: { eventDate: { gte: Date; lte: Date } }
    }
    // 2027年度 = 2026/11/1 00:00 JST 〜 2027/10/31 23:59:59.999 JST
    const JST = 9 * 3600 * 1000
    expect(callArgs.where.eventDate.gte).toEqual(
      new Date(Date.UTC(2026, 10, 1) - JST),
    )
    expect(callArgs.where.eventDate.lte).toEqual(
      new Date(Date.UTC(2027, 9, 31, 23, 59, 59, 999) - JST),
    )
  })

  test('year が非数値 → 400 (共通ヘルパー, Issue #426)', async () => {
    const res = await GET(
      createRequest('/api/otokogi', { searchParams: { year: 'abc' } }),
    )
    const { status, data } = await parseResponse<{ error: string }>(res)
    expect(status).toBe(400)
    expect(data.error).toContain('year')
    expect(mockedFindMany).not.toHaveBeenCalled()
  })

  test('year が範囲外 (1800 / 99999) → 400 (共通ヘルパー, Issue #426)', async () => {
    const res1 = await GET(
      createRequest('/api/otokogi', { searchParams: { year: '1800' } }),
    )
    expect((await parseResponse(res1)).status).toBe(400)
    const res2 = await GET(
      createRequest('/api/otokogi', { searchParams: { year: '99999' } }),
    )
    expect((await parseResponse(res2)).status).toBe(400)
    expect(mockedFindMany).not.toHaveBeenCalled()
  })

  test('year=2027 と period=current-fy は "今" が 2027年度 内なら同一範囲になる (Issue #432 受け入れ条件)', async () => {
    // JST 2027/1/15 は 2027年度 (2026/11〜2027/10) の真ん中
    const JST = 9 * 3600 * 1000
    const nowInFy = new Date(Date.UTC(2027, 0, 15) - JST)
    vi.useFakeTimers()
    vi.setSystemTime(nowInFy)
    try {
      mockedFindMany.mockResolvedValue([])
      await GET(createRequest('/api/otokogi', { searchParams: { year: '2027' } }))
      await GET(
        createRequest('/api/otokogi', { searchParams: { period: 'current-fy' } }),
      )

      const yearArgs = mockedFindMany.mock.calls[0][0] as {
        where: { eventDate: { gte: Date; lte: Date } }
      }
      const periodArgs = mockedFindMany.mock.calls[1][0] as {
        where: { eventDate: { gte: Date; lte: Date } }
      }
      expect(yearArgs.where.eventDate.gte).toEqual(periodArgs.where.eventDate.gte)
      expect(yearArgs.where.eventDate.lte).toEqual(periodArgs.where.eventDate.lte)
      // いずれも 2027年度 (2026/11/1 00:00 JST 〜 2027/10/31 23:59:59.999 JST)
      expect(yearArgs.where.eventDate.gte).toEqual(
        new Date(Date.UTC(2026, 10, 1) - JST),
      )
      expect(yearArgs.where.eventDate.lte).toEqual(
        new Date(Date.UTC(2027, 9, 31, 23, 59, 59, 999) - JST),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  test('payer フィルタ → where.payerId に反映される', async () => {
    mockedFindMany.mockResolvedValue([])
    await GET(
      createRequest('/api/otokogi', {
        searchParams: { payer: '00000000-0000-0000-0000-000000000010' },
      })
    )

    expect(mockedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { payerId: '00000000-0000-0000-0000-000000000010' },
      })
    )
  })

  test('year + payer 併用 → 両方が where に反映される', async () => {
    mockedFindMany.mockResolvedValue([])
    // Issue #432: year=2026 = 「2026年度」(= 2025/11〜2026/10)
    await GET(
      createRequest('/api/otokogi', {
        searchParams: {
          year: '2026',
          payer: '00000000-0000-0000-0000-000000000010',
        },
      })
    )

    const callArgs = mockedFindMany.mock.calls[0][0] as {
      where: { payerId: string; eventDate: { gte: Date; lte: Date } }
    }
    expect(callArgs.where.payerId).toBe('00000000-0000-0000-0000-000000000010')
    // 2026年度 = 2025/11/1 00:00 JST 〜 2026/10/31 23:59:59.999 JST (Issue #432)
    const JST = 9 * 3600 * 1000
    expect(callArgs.where.eventDate.gte).toEqual(
      new Date(Date.UTC(2025, 10, 1) - JST),
    )
    expect(callArgs.where.eventDate.lte).toEqual(
      new Date(Date.UTC(2026, 9, 31, 23, 59, 59, 999) - JST),
    )
  })

  test('cursor 指定 → skip:1 と cursor:{id} が設定される', async () => {
    mockedFindMany.mockResolvedValue([])
    await GET(createRequest('/api/otokogi', { searchParams: { cursor: 'cursor-id-1' } }))

    expect(mockedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 1,
        cursor: { id: 'cursor-id-1' },
      })
    )
  })

  test('cursor なし → skip / cursor は付与されない', async () => {
    mockedFindMany.mockResolvedValue([])
    await GET(createRequest('/api/otokogi'))

    const callArgs = mockedFindMany.mock.calls[0][0] as Record<string, unknown>
    expect(callArgs.skip).toBeUndefined()
    expect(callArgs.cursor).toBeUndefined()
  })

  test('take+1 (=21) 件返却 → data は 20 件、nextCursor は 21 番目の id', async () => {
    const fakeEvents = Array.from({ length: 21 }, (_, i) => ({
      id: `evt-${i}`,
      eventName: `男気${i}`,
      eventDate: new Date('2026-01-01'),
    }))
    mockedFindMany.mockResolvedValue(fakeEvents)

    const res = await GET(createRequest('/api/otokogi'))
    const { status, data } = await parseResponse<{
      data: { id: string }[]
      nextCursor: string | null
    }>(res)

    expect(status).toBe(200)
    expect(data.data).toHaveLength(20)
    expect(data.nextCursor).toBe('evt-20')
    // 20 番目までがレスポンスに含まれる
    expect(data.data[0].id).toBe('evt-0')
    expect(data.data[19].id).toBe('evt-19')
  })

  test('20 件以下返却 → nextCursor は null', async () => {
    const fakeEvents = Array.from({ length: 10 }, (_, i) => ({
      id: `evt-${i}`,
      eventDate: new Date('2026-01-01'),
    }))
    mockedFindMany.mockResolvedValue(fakeEvents)

    const res = await GET(createRequest('/api/otokogi'))
    const { data } = await parseResponse<{
      data: unknown[]
      nextCursor: string | null
    }>(res)

    expect(data.data).toHaveLength(10)
    expect(data.nextCursor).toBeNull()
  })

  test('Prisma が例外を投げる → 500 + fallbackMessage', async () => {
    mockedFindMany.mockRejectedValue(new Error('DB error'))

    const res = await GET(createRequest('/api/otokogi'))
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(500)
    expect(data.error).toBe('男気イベント一覧の取得に失敗しました')
  })
})

// ============================================================
// POST /api/otokogi
// ============================================================
describe('POST /api/otokogi', () => {
  const validPayload = {
    eventDate: '2026-04-01',
    eventName: 'テスト男気',
    payerId: '00000000-0000-0000-0000-000000000010',
    amount: 10_000,
    participantIds: ['00000000-0000-0000-0000-000000000001'],
  }

  test('正常系（最小ボディ） → 201 と作成イベントを返し、キャッシュを無効化する', async () => {
    const fakeCreated = {
      id: 'created-id',
      eventName: 'テスト男気',
      payer: { id: 'x', name: '支払者' },
      participants: [{ member: { id: 'x', name: 'テスト' } }],
    }
    mockedCreate.mockResolvedValue(fakeCreated)

    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body: validPayload })
    )
    const { status, data } = await parseResponse<{ id: string }>(res)

    expect(status).toBe(201)
    expect(data.id).toBe('created-id')
    expect(mockedCreate).toHaveBeenCalledTimes(1)

    const args = mockedCreate.mock.calls[0][0] as {
      data: {
        eventDate: Date
        eventName: string
        payerId: string
        amount: number
        place: string | null
        hasAlbum: boolean
        memo: string | null
        eventId: string | null
        participants: { create: { memberId: string }[] }
      }
    }
    expect(args.data.eventDate).toEqual(new Date('2026-04-01'))
    expect(args.data.eventName).toBe('テスト男気')
    expect(args.data.payerId).toBe('00000000-0000-0000-0000-000000000010')
    expect(args.data.amount).toBe(10_000)
    expect(args.data.place).toBeNull()
    expect(args.data.hasAlbum).toBe(false)
    expect(args.data.memo).toBeNull()
    expect(args.data.eventId).toBeNull()
    expect(args.data.participants.create).toEqual([
      { memberId: '00000000-0000-0000-0000-000000000001' },
    ])

    // 統計キャッシュ無効化が呼ばれる
    expect(mockedInvalidateStatsCache).toHaveBeenCalledTimes(1)
  })

  test('全フィールド指定 → Date 変換・全項目が反映される', async () => {
    mockedCreate.mockResolvedValue({ id: 'full-created' })

    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: {
          eventDate: '2026-05-15',
          eventName: '花見男気',
          payerId: '00000000-0000-0000-0000-000000000010',
          amount: 12000,
          place: '新宿御苑',
          hasAlbum: true,
          memo: 'テストメモ',
          eventId: '00000000-0000-0000-0000-000000000020',
          participantIds: [
            '00000000-0000-0000-0000-000000000001',
            '00000000-0000-0000-0000-000000000002',
          ],
        },
      })
    )
    const { status } = await parseResponse(res)

    expect(status).toBe(201)
    const args = mockedCreate.mock.calls[0][0] as {
      data: {
        eventDate: Date
        eventName: string
        payerId: string
        amount: number
        place: string | null
        hasAlbum: boolean
        memo: string | null
        eventId: string | null
        participants: { create: { memberId: string }[] }
      }
    }
    expect(args.data.eventDate).toEqual(new Date('2026-05-15'))
    expect(args.data.eventName).toBe('花見男気')
    expect(args.data.payerId).toBe('00000000-0000-0000-0000-000000000010')
    expect(args.data.amount).toBe(12000)
    expect(args.data.place).toBe('新宿御苑')
    expect(args.data.hasAlbum).toBe(true)
    expect(args.data.memo).toBe('テストメモ')
    expect(args.data.eventId).toBe('00000000-0000-0000-0000-000000000020')
    expect(args.data.participants.create).toEqual([
      { memberId: '00000000-0000-0000-0000-000000000001' },
      { memberId: '00000000-0000-0000-0000-000000000002' },
    ])

    expect(mockedInvalidateStatsCache).toHaveBeenCalledTimes(1)
  })

  test('eventDate 欠損 → 400 + Prisma / キャッシュ無効化は呼ばれない', async () => {
    const { eventDate: _omit, ...body } = validPayload
    void _omit
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('イベント日')
    expect(mockedCreate).not.toHaveBeenCalled()
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })

  test('eventName 欠損 → 400', async () => {
    const { eventName: _omit, ...body } = validPayload
    void _omit
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('イベント名')
    expect(mockedCreate).not.toHaveBeenCalled()
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })

  test('eventName 空文字 → 400', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, eventName: '' },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('イベント名')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('payerId 欠損 → 400', async () => {
    const { payerId: _omit, ...body } = validPayload
    void _omit
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('支払い担当')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('amount 欠損 → 400', async () => {
    const { amount: _omit, ...body } = validPayload
    void _omit
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('金額')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('amount が負数 → 400', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: -100 },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('金額')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('amount が 0 → 400（positive でない）', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: 0 },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('金額')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('amount が小数 → 400（int でない）', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: 100.5 },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('金額')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  // Issue #354: 男気は ¥10,000 以上から成立する (CEO ルール)
  test('amount が MIN 未満 (¥9,999) → 400 で拒否される', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: 9_999 },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('男気')
    expect(data.error).toContain('10,000')
    expect(mockedCreate).not.toHaveBeenCalled()
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })

  test('amount が ¥1 → 400 で拒否される (以前は positiveInt だけで通っていた)', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: 1 },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('男気')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('amount が MIN ちょうど (¥10,000) → 201 で成立する', async () => {
    mockedCreate.mockResolvedValue({ id: 'min-ok' })
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, amount: 10_000 },
      })
    )
    const { status } = await parseResponse(res)
    expect(status).toBe(201)
    expect(mockedCreate).toHaveBeenCalledTimes(1)
  })

  test('participantIds 欠損 → 400', async () => {
    const { participantIds: _omit, ...body } = validPayload
    void _omit
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('参加メンバー')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('participantIds が空配列 → 400', async () => {
    const res = await POST(
      createRequest('/api/otokogi', {
        method: 'POST',
        body: { ...validPayload, participantIds: [] },
      })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(400)
    expect(data.error).toContain('参加メンバー')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  test('ボディが空オブジェクト → 400（必須項目欠損）', async () => {
    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body: {} })
    )
    const { status } = await parseResponse(res)
    expect(status).toBe(400)
    expect(mockedCreate).not.toHaveBeenCalled()
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })

  test('不正な JSON ボディ → 400', async () => {
    const rawReq = new NextRequest('http://localhost:3000/api/otokogi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid json',
    })
    const res = await POST(rawReq)
    const { status } = await parseResponse(res)
    expect(status).toBe(400)
    expect(mockedCreate).not.toHaveBeenCalled()
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })

  test('Prisma create が例外を投げる → 500 + fallbackMessage、キャッシュも無効化されない', async () => {
    mockedCreate.mockRejectedValue(new Error('DB error'))

    const res = await POST(
      createRequest('/api/otokogi', { method: 'POST', body: validPayload })
    )
    const { status, data } = await parseResponse<{ error: string }>(res)

    expect(status).toBe(500)
    expect(data.error).toBe('男気イベントの作成に失敗しました')
    expect(mockedInvalidateStatsCache).not.toHaveBeenCalled()
  })
})
