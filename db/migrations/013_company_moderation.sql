/*
# Company moderation & extra company fields

Adds:
- `status` column to companies: 'pending' | 'active' | 'rejected' (default 'active'
  for existing rows so nothing breaks).
- `inn` column (optional tax identifier / OGRN).
- Index on status for the admin moderation list.
- Listing count is computed automatically from `listings` table (no column needed).

Existing companies are treated as already-approved (status = 'active').
*/

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('pending','active','rejected'));

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS inn text DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_companies_status ON companies(status);