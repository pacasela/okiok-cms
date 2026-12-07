-- Пользовательские поддомены магазинов: company.okiok.ru.
-- Аренда (30 дней, помесячно) и разовая покупка (бессрочно, пока компания активна).
-- TLS: Cloudflare Origin Certificate для *.okiok.ru (Let's Encrypt не используется).

CREATE TABLE IF NOT EXISTS public.company_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  subdomain text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('rent', 'buy')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'released')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_domains_subdomain_active
  ON public.company_domains (lower(subdomain))
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_domains_company_active
  ON public.company_domains (company_id)
  WHERE status = 'active';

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
