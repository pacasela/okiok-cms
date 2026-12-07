-- Возврат/отзыв платежа: финальным успехом считается только CONFIRMED,
-- а REVERSED/REFUND по уже оплаченному платежу делают сторно.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.payment_transactions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE 'ALTER TABLE public.payment_transactions DROP CONSTRAINT ' || quote_ident(c);
  END LOOP;
END $$;

ALTER TABLE public.payment_transactions
  ADD CONSTRAINT payment_transactions_status_check
  CHECK (status IN ('pending','paid','failed','canceled','refunded'));

ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

-- Один возврат на платёж: повторный webhook REVERSED не спишет деньги дважды.
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_transactions_refund_reference
  ON public.order_transactions (reference)
  WHERE type = 'refund' AND reference <> '';
