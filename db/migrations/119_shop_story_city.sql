-- 119: Привязка магазинов и сторис к городу/региону.
-- Город хранится текстом, как у объявлений (listings.city), чтобы
-- фильтры и лента шопсов могли сравнивать значения без лишних join'ов.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS region text NOT NULL DEFAULT '';
ALTER TABLE user_stories ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';
ALTER TABLE company_stories ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_companies_city ON companies(city) WHERE city <> '';
CREATE INDEX IF NOT EXISTS idx_user_stories_city ON user_stories(city) WHERE city <> '';
CREATE INDEX IF NOT EXISTS idx_company_stories_city ON company_stories(city) WHERE city <> '';
