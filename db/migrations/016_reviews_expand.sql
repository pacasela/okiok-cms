-- =========================================================
-- 016_reviews_expand.sql — Этап 2: расширенные отзывы и рейтинги
--
-- Расширяет таблицу reviews:
--   * отзыв может быть на профиль (target_user_id), на компанию
--     (company_id) или на объявление (listing_id). Все три колонки
--     nullable, логика определяется заполнением ровно одной из них.
--   * добавляет status (visible/hidden/deleted) для soft-delete
--     и модерации, а также поля модератора.
--   * добавляет title к отзыву.
--
-- Создаёт:
--   * review_complaints — жалобы на отзывы.
--   * rating_aggregates — материализованная агрегация рейтингов
--     по объектам (user/company/listing) для быстрого чтения.
--   * триггер recalc_review_rating() — пересчёт агрегатов и
--     обновление profiles.rating / companies.rating+reviews_count
--     при INSERT/UPDATE/DELETE на reviews.
--
-- Всё идемпотентно и безопасно для live-БД.
-- =========================================================

-- ---------------------------------------------------------
-- 1. REVIEWS — расширение колонок
-- ---------------------------------------------------------
ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS listing_id uuid REFERENCES listings(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS title text DEFAULT '',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'visible'
    CHECK (status IN ('visible','hidden','deleted')),
  ADD COLUMN IF NOT EXISTS moderated_at timestamptz,
  ADD COLUMN IF NOT EXISTS moderated_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS moderation_reason text DEFAULT '',
  ADD COLUMN IF NOT EXISTS response text DEFAULT '',
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS responded_by uuid REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_company ON reviews(company_id);
CREATE INDEX IF NOT EXISTS idx_reviews_listing ON reviews(listing_id);
CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews(status);

-- ---------------------------------------------------------
-- 2. REVIEW COMPLAINTS — жалобы на отзывы
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_complaints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reason text NOT NULL DEFAULT '',
  comment text DEFAULT '',
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','reviewing','dismissed','hidden','deleted')),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_review_complaints_review ON review_complaints(review_id);
CREATE INDEX IF NOT EXISTS idx_review_complaints_status ON review_complaints(status);

-- ---------------------------------------------------------
-- 3. RATING AGGREGATES — материализованный рейтинг объекта
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS rating_aggregates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('user','company','listing')),
  target_id uuid NOT NULL,
  average numeric(3,2) NOT NULL DEFAULT 0,
  count int NOT NULL DEFAULT 0,
  dist_1 int NOT NULL DEFAULT 0,
  dist_2 int NOT NULL DEFAULT 0,
  dist_3 int NOT NULL DEFAULT 0,
  dist_4 int NOT NULL DEFAULT 0,
  dist_5 int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (target_type, target_id)
);

-- ---------------------------------------------------------
-- 4. ТРИГГЕР-ФУНКЦИЯ пересчёта рейтинга
-- ---------------------------------------------------------
CREATE OR REPLACE FUNCTION recalc_review_rating()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_target_type text;
  v_target_id uuid;
  agg RECORD;
BEGIN
  -- Определяем целевой объект (только видимые отзывы учитываем).
  IF TG_OP = 'DELETE' THEN
    -- Для DELETE используем старые значения (NEW недоступен).
    IF OLD.company_id IS NOT NULL THEN
      v_target_type := 'company'; v_target_id := OLD.company_id;
    ELSIF OLD.listing_id IS NOT NULL THEN
      v_target_type := 'listing'; v_target_id := OLD.listing_id;
    ELSIF OLD.target_user_id IS NOT NULL THEN
      v_target_type := 'user'; v_target_id := OLD.target_user_id;
    ELSE
      RETURN OLD;
    END IF;
  ELSE
    IF NEW.company_id IS NOT NULL THEN
      v_target_type := 'company'; v_target_id := NEW.company_id;
    ELSIF NEW.listing_id IS NOT NULL THEN
      v_target_type := 'listing'; v_target_id := NEW.listing_id;
    ELSIF NEW.target_user_id IS NOT NULL THEN
      v_target_type := 'user'; v_target_id := NEW.target_user_id;
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  -- Пересчитываем агрегат по целевому объекту (учитываем только visible).
  SELECT
    COALESCE(AVG(r.rating), 0)::numeric(3,2) AS average,
    COUNT(*)::int AS count,
    COUNT(*) FILTER (WHERE r.rating = 1)::int AS dist_1,
    COUNT(*) FILTER (WHERE r.rating = 2)::int AS dist_2,
    COUNT(*) FILTER (WHERE r.rating = 3)::int AS dist_3,
    COUNT(*) FILTER (WHERE r.rating = 4)::int AS dist_4,
    COUNT(*) FILTER (WHERE r.rating = 5)::int AS dist_5
  INTO agg
  FROM reviews r
  WHERE r.status = 'visible'
    AND (
      (v_target_type = 'company' AND r.company_id = v_target_id)
      OR (v_target_type = 'listing' AND r.listing_id = v_target_id)
      OR (v_target_type = 'user' AND r.target_user_id = v_target_id)
    );

  -- Upsert агрегата.
  INSERT INTO rating_aggregates (target_type, target_id, average, count, dist_1, dist_2, dist_3, dist_4, dist_5, updated_at)
  VALUES (v_target_type, v_target_id, agg.average, agg.count, agg.dist_1, agg.dist_2, agg.dist_3, agg.dist_4, agg.dist_5, now())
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
  IF v_target_type = 'user' THEN
    UPDATE profiles
    SET rating = agg.average
    WHERE id = v_target_id;
  ELSIF v_target_type = 'company' THEN
    UPDATE companies
    SET rating = agg.average,
        reviews_count = agg.count
    WHERE id = v_target_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ---------------------------------------------------------
-- 5. ТРИГГЕР на reviews (AFTER INSERT OR UPDATE OR DELETE)
-- ---------------------------------------------------------
DROP TRIGGER IF EXISTS reviews_recalc_rating ON reviews;
CREATE TRIGGER reviews_recalc_rating
  AFTER INSERT OR UPDATE OR DELETE ON reviews
  FOR EACH ROW EXECUTE FUNCTION recalc_review_rating();