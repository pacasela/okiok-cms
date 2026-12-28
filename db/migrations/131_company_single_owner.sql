-- =========================================================
-- 131_company_single_owner.sql
--
-- Гарантирует, что у магазина (компании) не больше одного владельца
-- в company_members. Раньше уникальности не было: приглашение с ролью
-- owner или гонка при передаче владения могли создать двух owner'ов.
--
-- 1. Если у компании уже несколько owner-записей — оставляем одну
--    (совпадающую с companies.user_id, иначе самую раннюю),
--    остальные понижаем до модераторов.
-- 2. Если у компании вообще нет owner-записи — добавляем её из
--    companies.user_id (или повышаем существующую запись владельца).
-- 3. Частичный уникальный индекс: один owner на компанию.
-- =========================================================

WITH ranked AS (
  SELECT m.id,
         row_number() OVER (
           PARTITION BY m.company_id
           ORDER BY (m.user_id = c.user_id) DESC, m.created_at ASC, m.id ASC
         ) AS rn
    FROM company_members m
    JOIN companies c ON c.id = m.company_id
   WHERE m.role = 'owner'
)
UPDATE company_members m
   SET role = 'moderator', updated_at = now()
  FROM ranked r
 WHERE m.id = r.id
   AND r.rn > 1;

INSERT INTO company_members (company_id, user_id, role)
SELECT c.id, c.user_id, 'owner'
  FROM companies c
 WHERE NOT EXISTS (
   SELECT 1 FROM company_members cm
    WHERE cm.company_id = c.id AND cm.role = 'owner'
 )
ON CONFLICT (company_id, user_id) DO UPDATE
  SET role = 'owner', updated_at = now();

CREATE UNIQUE INDEX IF NOT EXISTS ux_company_members_one_owner
  ON company_members (company_id)
  WHERE role = 'owner';
