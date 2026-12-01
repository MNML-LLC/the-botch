import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { handleApiError } from '@/lib/api-utils'
import { Prisma, WarikanStatus } from '@/lib/generated/prisma/client'
import { computeDisplayDate, parsePeriodFromSearchParams } from '@/lib/date-utils'
import { MEMBER_SELECT } from '@/lib/prisma-selects'
import { readJsonBody, validationErrorResponse } from '@/lib/api-validation'
import { createWarikanSchema } from '@/lib/schemas/warikan'

/**
 * Issue #426: 期間フィルタはイベント日 (displayDate) 基準で判定する。
 * displayDate が null の行だけ createdAt にフォールバックする (OR 条件)。
 */
function buildEventDateFilter(
  from: Date | null,
  to: Date | null,
): Prisma.WarikanEventWhereInput | null {
  if (!from && !to) return null
  const range = {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  }
  return {
    OR: [
      { displayDate: range },
      { displayDate: null, createdAt: range },
    ],
  }
}

// GET /api/warikan — 割り勘イベント一覧
// クエリ: status / period / from / to / year (backward compat, fiscal year) / cursor
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const cursor = searchParams.get('cursor')
    const yearParam = searchParams.get('year')
    const take = 20

    // year= は非数値だと parsePeriodFromSearchParams が silently 無視するため、
    // ここで明示的に 400 にして member-summary と挙動を揃える (Issue #426)。
    // parsePeriodFromSearchParams は Number(yearParam) を使うので、同じ semantics で検証する
    // ("2026x" は parseInt だと 2026 として通ってしまうが Number では NaN になるため、
    //  Number で揃える)。
    if (yearParam !== null && !searchParams.get('period') && !searchParams.get('from') && !searchParams.get('to')) {
      const parsedYear = Number(yearParam)
      if (!Number.isFinite(parsedYear) || parsedYear < 1970 || parsedYear > 9999) {
        return NextResponse.json(
          { error: 'year の指定が不正です' },
          { status: 400 },
        )
      }
    }

    const where: Prisma.WarikanEventWhereInput = {}

    if (status && Object.values(WarikanStatus).includes(status as WarikanStatus)) {
      where.status = status as WarikanStatus
    }

    // period / from / to / year (いずれも FY ベース / JST) を displayDate 基準で判定
    const { from, to } = parsePeriodFromSearchParams(searchParams)
    const dateFilter = buildEventDateFilter(from, to)
    if (dateFilter) {
      Object.assign(where, dateFilter)
    }

    const events = await prisma.warikanEvent.findMany({
      where,
      include: {
        manager: { select: MEMBER_SELECT },
        participants: {
          select: { member: { select: { id: true, name: true } } },
        },
        _count: {
          select: { expenses: true, settlements: true },
        },
      },
      // Issue #426: イベント日 (displayDate) 基準で降順。null は最後に回し、
      // 同日は createdAt 降順で安定させる (cursor ページネーションのため id も入れる)。
      orderBy: [
        { displayDate: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      take: take + 1, // 次ページ有無の判定用に1件多く取得
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    })

    // 次ページの有無を判定
    let nextCursor: string | null = null
    if (events.length > take) {
      const nextItem = events.pop()!
      nextCursor = nextItem.id
    }

    return NextResponse.json(
      { data: events, nextCursor },
      { headers: { 'Cache-Control': 'private, max-age=300' } },
    )
  } catch (error) {
    return handleApiError(error, { logLabel: '割り勘イベント一覧取得エラー', fallbackMessage: '割り勘イベント一覧の取得に失敗しました' })
  }
}

// POST /api/warikan — 割り勘イベント作成
export async function POST(request: NextRequest) {
  try {
    const parsed = await readJsonBody(request)
    if (!parsed.ok) return parsed.response

    const result = createWarikanSchema.safeParse(parsed.body)
    if (!result.success) {
      return validationErrorResponse(result.error)
    }

    const { eventName, managerId, detailDeadline, paymentDeadline, memo, walicaUrl, eventId, participantIds } = result.data

    // displayDate を算出（カレンダー表示用）
    const ddl = detailDeadline ? new Date(detailDeadline) : null
    const pdl = paymentDeadline ? new Date(paymentDeadline) : null
    const displayDate = computeDisplayDate(eventName, pdl, ddl)

    const event = await prisma.warikanEvent.create({
      data: {
        eventName,
        managerId: managerId ?? null,
        detailDeadline: ddl,
        paymentDeadline: pdl,
        displayDate,
        memo: memo ?? null,
        walicaUrl: walicaUrl ?? null,
        eventId: eventId ?? null,
        participants: {
          create: participantIds.map((memberId) => ({
            memberId,
          })),
        },
      },
      include: {
        manager: true,
        participants: {
          include: { member: true },
        },
      },
    })

    return NextResponse.json(event, { status: 201 })
  } catch (error) {
    return handleApiError(error, { logLabel: '割り勘イベント作成エラー', fallbackMessage: '割り勘イベントの作成に失敗しました' })
  }
}
