-- Issue #426: display_date backfill for warikan_events (idempotent, re-runnable).
-- Priority matches lib/date-utils.ts computeDisplayDate:
--   1) event_name の先頭 8 桁 YYYYMMDD (カレンダー上存在する日付のみ)
--   2) payment_deadline
--   3) detail_deadline
--
-- 不正日付 (例: 20260230 / 20260431 / 20250229) は parseEventDate 側の null
-- フォールバックと挙動を合わせ、payment_deadline → detail_deadline に落とす。
-- インラインの CASE + to_date だと Postgres のバージョンによっては
-- `date/time field value out of range` で UPDATE 全体が abort するため、
-- PL/pgSQL DO ブロックで 1 行ずつ処理し、BEGIN/EXCEPTION で握りつぶす。
-- to_date が overflow を起こすバージョン (例: '20260230' → 2026-03-02) に備え、
-- to_char でラウンドトリップ検証して差分があれば捨てる。
DO $$
DECLARE
  rec RECORD;
  parsed DATE;
  raw_str TEXT;
BEGIN
  FOR rec IN
    SELECT id, event_name, payment_deadline, detail_deadline
    FROM warikan_events
    WHERE display_date IS NULL
  LOOP
    parsed := NULL;
    IF rec.event_name ~ '^[0-9]{4}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])' THEN
      raw_str := substring(rec.event_name FROM 1 FOR 8);
      BEGIN
        parsed := to_date(raw_str, 'YYYYMMDD');
        IF to_char(parsed, 'YYYYMMDD') <> raw_str THEN
          parsed := NULL;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        parsed := NULL;
      END;
    END IF;
    IF parsed IS NULL THEN
      parsed := COALESCE(rec.payment_deadline, rec.detail_deadline);
    END IF;
    IF parsed IS NOT NULL THEN
      UPDATE warikan_events SET display_date = parsed WHERE id = rec.id;
    END IF;
  END LOOP;
END $$;
