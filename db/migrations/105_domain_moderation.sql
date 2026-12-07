-- =========================================================
-- 105_domain_moderation.sql — покупка/аренда поддомена через модерацию
--
-- Раньше POST /api/services/domain/buy сразу создавал активный
-- company_domains. Теперь оплата создаёт только заявку: активный домен
-- появляется после одобрения администратором. Отклонённая заявка
-- возвращает деньги клиенту и остаётся в истории (повторная подача возможна).
--
-- Существующие активные company_domains (например, myshop) не трогаются:
-- миграция только создаёт новую таблицу/индексы и не трогает старые строки.
--
-- Идемпотентно: CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS /
-- INSERT ... ON CONFLICT. Безопасно повторно выполнять, в том числе
-- внутри BEGIN/ROLLBACK теста.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.company_domain_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  -- NULL после удаления пользователя: история заявки должна сохраняться.
  user_id        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  subdomain      text NOT NULL,
  mode           text NOT NULL CHECK (mode IN ('rent', 'buy')),
  order_id       uuid REFERENCES public.company_service_orders(id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'rejected')),
  reject_reason  text,
  -- Плановая дата окончания на момент подачи. Фактический срок аренды
  -- отсчитывается от одобрения и пересчитывается админом при approve.
  expires_at     timestamptz,
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  reviewed_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Отмечена при освобождении адреса/переходе на другой поддомен:
  -- старая одобренная заявка не должна блокировать повторную подачу.
  released_at    timestamptz
);

-- Одна активная (pending или одобренная, но не освобождённая) заявка
-- на поддомен и на компанию. Отклонённые и освобождённые заявки остаются
-- в истории и не мешают повторной подаче.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_domain_requests_subdomain_active
  ON public.company_domain_requests (lower(subdomain))
  WHERE status IN ('pending', 'approved') AND released_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_domain_requests_company_active
  ON public.company_domain_requests (company_id)
  WHERE status IN ('pending', 'approved') AND released_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_company_domain_requests_status_submitted
  ON public.company_domain_requests (status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_company_domain_requests_submitted_at
  ON public.company_domain_requests (submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_company_domain_requests_company_history
  ON public.company_domain_requests (company_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_company_domain_requests_order
  ON public.company_domain_requests (order_id);

-- Гарантия «не два возврата на один заказ» даже если migration 088
-- ещё не применялась в рабочей базе. Точная форма предиката совпадает
-- с индексом 088, поэтому ON CONFLICT (reference) WHERE ... работает
-- в обоих случаях.
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_transactions_refund_reference
  ON public.order_transactions (reference)
  WHERE type = 'refund' AND reference <> '';

COMMENT ON TABLE public.company_domain_requests IS
  'Заявки на поддомены магазинов: решение принимает только администратор';
COMMENT ON COLUMN public.company_domain_requests.status IS
  'pending — ожидает модерации, approved — адрес подключён, rejected — отклонена с причиной';
COMMENT ON COLUMN public.company_domain_requests.released_at IS
  'Адрес освобождён/заменён: старая одобренная заявка более не блокирует поддомен';

-- Услуги описываются миграцией 101; повторная вставка идемпотентна и
-- нужна только для окружений, где 101 применялась до появления.services.
INSERT INTO public.paid_services
  (code, name, description, price, currency, duration_days, type, target, is_active, sort_order)
VALUES
  ('co_domain_rent', 'Аренда адреса магазина',
   'Красивый адрес вида company.okiok.ru на 30 дней с помесячной оплатой.',
   990, 'RUB', 30, 'subscription', 'company', true, 90),
  ('co_domain_buy', 'Покупка адреса магазина',
   'Красивый адрес вида company.okiok.ru навсегда (пока компания активна).',
   9900, 'RUB', 36500, 'one_time', 'company', true, 91)
ON CONFLICT (code) DO NOTHING;
