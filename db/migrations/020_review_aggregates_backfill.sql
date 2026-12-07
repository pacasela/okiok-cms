-- =========================================================
-- 020_review_aggregates_backfill.sql — аудит безопасности
--
-- Существующие отзывы (созданные старой системой отзывов в complaints.js)
-- не имеют записей в rating_aggregates. Выполняем идемпотентный backfill:
-- для каждого видимого отзыва пересчитываем и вставляем/обновляем агрегаты
-- в rating_aggregates (INSERT ... ON CONFLICT), а также синхронизируем
-- profiles.rating / companies.rating + reviews_count.
--
-- Логика дублирует агрегацию из recalc_review_rating() (миграция 016),
-- но выполняется обходным путём (не через триггер) — для уже существующих
-- строк. Повторный запуск безопасен (upsert).
--
-- Идемпотентно.
-- =========================================================

DO $$
DECLARE
  rec RECORD;
  v_avg numeric(3,2);
  v_count int;
  d1 int; d2 int; d3 int; d4 int; d5 int;
BEGIN
  -- Перебираем все уникальные целевые объекты с видимыми отзывами.
  FOR rec IN
    SELECT
      'company' AS target_type, company_id AS target_id
    FROM reviews WHERE status = 'visible' AND company_id IS NOT NULL
    UNION
    SELECT
      'listing' AS target_type, listing_id AS target_id
    FROM reviews WHERE status = 'visible' AND listing_id IS NOT NULL
    UNION
    SELECT
      'user' AS target_type, target_user_id AS target_id
    FROM reviews WHERE status = 'visible' AND target_user_id IS NOT NULL
  LOOP
    IF rec.target_id IS NULL THEN
      CONTINUE;
    END IF;

    -- Пересчитываем агрегат по целевому объекту (только visible).
    SELECT
      COALESCE(AVG(r.rating), 0)::numeric(3,2),
      COUNT(*)::int,
      COUNT(*) FILTER (WHERE r.rating = 1)::int,
      COUNT(*) FILTER (WHERE r.rating = 2)::int,
      COUNT(*) FILTER (WHERE r.rating = 3)::int,
      COUNT(*) FILTER (WHERE r.rating = 4)::int,
      COUNT(*) FILTER (WHERE r.rating = 5)::int
    INTO v_avg, v_count, d1, d2, d3, d4, d5
    FROM reviews r
    WHERE r.status = 'visible'
      AND (
        (rec.target_type = 'company' AND r.company_id = rec.target_id)
        OR (rec.target_type = 'listing' AND r.listing_id = rec.target_id)
        OR (rec.target_type = 'user' AND r.target_user_id = rec.target_id)
      );

    -- Upsert агрегата.
    INSERT INTO rating_aggregates (target_type, target_id, average, count, dist_1, dist_2, dist_3, dist_4, dist_5, updated_at)
    VALUES (rec.target_type, rec.target_id, v_avg, v_count, d1, d2, d3, d4, d5, now())
    ON CONFLICT (target_type, target_id) DO UPDATE SET
      average = EXCLUDED.average,
      count = EXCLUDED.count,
      dist_1 = EXCLUDED.dist_1,
      dist_2 = EXCLUDED.dist_2,
      dist_3 = EXCLUDED.dist_3,
      dist_4 = EXCLUDED.dist_4,
      dist_5 = EXCLUDED.dist_5,
      updated_at = now();

    -- Синхронизируем денормализованные поля профиля / компании.
    IF rec.target_type = 'user' THEN
      UPDATE profiles SET rating = v_avg WHERE id = rec.target_id;
    ELSIF rec.target_type = 'company' THEN
      UPDATE companies SET rating = v_avg, reviews_count = v_count WHERE id = rec.target_id;
    END IF;
  END LOOP;
END
$$;