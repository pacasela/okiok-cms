-- =========================================================
-- 103_company_verification.sql — реальная проверка компании админом
--
-- Раньше «проверенный» бейдж выставлялся покупкой услуги co_verified:
-- is_verified=true появлялся за деньги. Здесь вводится заявка на
-- верификацию, которую рассматривает ТОЛЬКО администратор.
--
-- Источник истины — companies.verification_status = 'approved'.
-- Колонка is_verified остаётся для обратной совместимости со старыми
-- клиентами, но триггер ниже не даёт ей разойтись с verification_status
-- (в том числе при срабатывании старой expire_user_services() из 096).
--
-- Идемпотентно: CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS /
-- CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE FUNCTION. Безопасно
-- повторно выполнять, в том числе внутри BEGIN/ROLLBACK теста.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.company_verification_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  -- NULL после удаления пользователя: история заявки должна сохраняться.
  user_id        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'rejected')),
  inn            text NOT NULL,
  ogrn           text NOT NULL,
  kpp            text NOT NULL DEFAULT '',
  legal_address  text NOT NULL DEFAULT '',
  website        text NOT NULL DEFAULT '',
  contact_person text NOT NULL DEFAULT '',
  documents      jsonb NOT NULL DEFAULT '[]'::jsonb,
  reject_reason  text,
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  reviewed_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Одна АКТИВНАЯ заявка на компанию: pending или approved. Отклонённые
-- заявки остаются в истории и не мешают повторной подаче.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_verification_active_company
  ON public.company_verification_requests (company_id)
  WHERE status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS idx_company_verification_requests_status
  ON public.company_verification_requests (status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_company_verification_requests_submitted_at
  ON public.company_verification_requests (submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_company_verification_requests_company_history
  ON public.company_verification_requests (company_id, submitted_at DESC);

COMMENT ON TABLE public.company_verification_requests IS
  'Заявки на реальную проверку компании; решение принимает только администратор';
COMMENT ON COLUMN public.company_verification_requests.status IS
  'pending — на рассмотрении, approved — проверена, rejected — отклонена с причиной';
COMMENT ON COLUMN public.company_verification_requests.documents IS
  'Массив ссылок/описаний подтверждающих документов (jsonb)';

-- Состояние верификации самой компании.
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'none';
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.companies'::regclass
       AND conname = 'companies_verification_status_check'
  ) THEN
    ALTER TABLE public.companies ADD CONSTRAINT companies_verification_status_check
      CHECK (verification_status IN ('none', 'pending', 'approved', 'rejected'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_companies_verification_status
  ON public.companies (verification_status);

COMMENT ON COLUMN public.companies.verification_status IS
  'Источник истины для бейджа: только approved означает реальную проверку админом';
COMMENT ON COLUMN public.companies.is_verified IS
  'Дублирует verification_status = approved для старых клиентов; выставляется только админом';

-- ---------------------------------------------------------
-- Нормализация исторических данных.
--
-- На момент первого применения заявок ещё нет: все компании, которые
-- были «проверены» покупкой/простая флагом, перестают быть проверенными.
-- Повторный запуск НЕ затирает уже одобренные админом компании —
-- для них существует approved-заявка.
-- ---------------------------------------------------------
UPDATE public.companies c
   SET is_verified       = false,
       verification_status = 'none',
       verified_at       = NULL,
       verified_by       = NULL
 WHERE c.is_verified = true
   AND COALESCE(c.verification_status, 'none') <> 'approved'
   AND NOT EXISTS (
     SELECT 1 FROM public.company_verification_requests r
      WHERE r.company_id = c.id AND r.status = 'approved'
   );

-- Инвариант на уровне БД: is_verified не может быть true без одобренной
-- заявки. Защищает от старых веток, которые пишут is_verified напрямую
-- (вызовы из 096 expire_user_services, PATCH админки и т.п.).
CREATE OR REPLACE FUNCTION public.companies_sync_verified_flag()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.is_verified := (NEW.verification_status = 'approved');
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_companies_sync_verified ON public.companies;
CREATE TRIGGER trg_companies_sync_verified
  BEFORE UPDATE OF is_verified, verification_status ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.companies_sync_verified_flag();

COMMENT ON FUNCTION public.companies_sync_verified_flag() IS
  'is_verified всегда равен verification_status = approved; бейдж не ставится деньгами';

-- Покупка co_verified/verified_seller НЕ даёт бейдж, но оставляет в заказе
-- отметку «ускоренная проверка» — админ видит её в очереди заявок.
ALTER TABLE public.company_service_orders
  ADD COLUMN IF NOT EXISTS verification_fast_track boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_service_orders.verification_fast_track IS
  'Оплаченная ускоренная проверка; бейдж всё равно выставляет только администратор';
