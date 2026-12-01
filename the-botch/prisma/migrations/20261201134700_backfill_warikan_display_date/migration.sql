-- Issue #426: display_date が null の warikan_events を埋める (idempotent)
-- 優先順位は computeDisplayDate() と同じ:
--   1) event_name 先頭 8 桁が YYYYMMDD パターン (0001〜9999 年, 月 01〜12, 日 01〜31)
--   2) payment_deadline
--   3) detail_deadline
--
-- 不正日付 (例: 20260230) で to_date が例外を吐くと migration 全体が失敗するため、
-- 厳密な正規表現で有効な日付文字列だけ抽出してから to_date にかける。
UPDATE warikan_events
SET display_date = CASE
  WHEN event_name ~ '^[0-9]{4}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])' THEN
    to_date(substring(event_name FROM 1 FOR 8), 'YYYYMMDD')
  WHEN payment_deadline IS NOT NULL THEN payment_deadline
  WHEN detail_deadline IS NOT NULL THEN detail_deadline
  ELSE NULL
END
WHERE display_date IS NULL;
