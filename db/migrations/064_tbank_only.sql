-- =========================================================
-- 064_tbank_only.sql
--
-- Продукт принимает оплату ТОЛЬКО через Т-Банк.
--
--   * Включаем провайдера tbank (раньше он был выключен в сиде, и страница
--     пополнения оставалась без способа оплаты).
--   * Остальные провайдеры выключаем: их UI/вебхуки удалены из кода.
--     Строки в payment_providers НЕ удаляем — на них ссылаются исторические
--     payment_transactions (FK), и удаление сломало бы историю операций.
--
-- Идемпотентно: повторный запуск ничего не меняет.
-- Откат (если когда-либо понадобится вернуть песочницу):
--   UPDATE payment_providers SET enabled = false WHERE code = 'tbank';
--   UPDATE payment_providers SET enabled = true  WHERE code <> 'tbank';
-- Важно: enabled не означает «тестовый режим». Боевой приём денег всё равно
-- требует terminal_key/password в payment_providers.config и test_mode = false.
-- =========================================================

UPDATE payment_providers
   SET enabled = true,
       updated_at = now()
 WHERE code = 'tbank';

UPDATE payment_providers
   SET enabled = false,
       updated_at = now()
 WHERE code <> 'tbank'
   AND enabled = true;

-- Webhook обязан находить платёж по external_id (T-Bank PaymentId) быстро:
-- при повторных уведомлениях это самый частый поиск.
-- Пустая строка — это «id ещё не присвоен» (колонка по умолчанию ''), а не
-- реальный PaymentId. DEFAULT '' превращал бы любой второй незавершённый
-- платёж в дубль '' и ломал бы INSERT. Убираем дефолт и нормализуем историю.
ALTER TABLE payment_transactions ALTER COLUMN external_id DROP DEFAULT;
UPDATE payment_transactions SET external_id = NULL WHERE external_id = '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_external_id
  ON payment_transactions (external_id)
  WHERE external_id IS NOT NULL;
