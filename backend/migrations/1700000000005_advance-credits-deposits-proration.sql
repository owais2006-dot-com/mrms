-- Up Migration
-- =====================================================================
-- MRMS Phase 2: Advance Credits, Security Deposits Ledger, and Proration
-- Guarantees atomicity, immutability, and single-owner integrity.
-- =====================================================================

-- 1. Advance Credits Table
CREATE TABLE advance_credits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  unit_id          uuid REFERENCES units(id),
  contract_id      uuid REFERENCES contracts(id),
  payment_id       uuid REFERENCES payments(id),
  amount           numeric(14,2) NOT NULL CHECK (amount > 0),
  allocated_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0 AND allocated_amount <= amount),
  balance          numeric(14,2) GENERATED ALWAYS AS (amount - allocated_amount) STORED,
  status           text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'PARTIALLY_USED', 'FULLY_USED', 'REVERSED')),
  notes            text,
  is_demo          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES users(id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES users(id)
);

CREATE INDEX advance_credits_tenant_idx ON advance_credits (tenant_id);
CREATE INDEX advance_credits_unit_idx ON advance_credits (unit_id);
CREATE INDEX advance_credits_status_idx ON advance_credits (status) WHERE balance > 0;
CREATE TRIGGER trg_advance_credits_updated BEFORE UPDATE ON advance_credits FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Advance Allocations Table (Immutable link between advance credit and rent records)
CREATE TABLE advance_allocations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  advance_credit_id uuid NOT NULL REFERENCES advance_credits(id),
  rent_record_id    uuid NOT NULL REFERENCES rent_records(id),
  amount            numeric(14,2) NOT NULL CHECK (amount <> 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES users(id)
);

CREATE INDEX advance_allocations_credit_idx ON advance_allocations (advance_credit_id);
CREATE INDEX advance_allocations_rent_idx   ON advance_allocations (rent_record_id);

-- 3. Security Deposits Ledger
CREATE TABLE security_deposits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no       text,
  contract_id      uuid NOT NULL REFERENCES contracts(id),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  unit_id          uuid NOT NULL REFERENCES units(id),
  transaction_type text NOT NULL CHECK (transaction_type IN ('RECEIVED', 'REFUNDED', 'ADJUSTED_TO_RENT', 'TRANSFERRED')),
  amount           numeric(14,2) NOT NULL CHECK (amount > 0),
  transaction_date date NOT NULL,
  payment_method   payment_method NOT NULL,
  reference_no     text,
  notes            text,
  is_demo          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES users(id)
);

CREATE INDEX security_deposits_tenant_idx ON security_deposits (tenant_id);
CREATE INDEX security_deposits_contract_idx ON security_deposits (contract_id);
CREATE INDEX security_deposits_unit_idx ON security_deposits (unit_id);
CREATE INDEX security_deposits_type_idx ON security_deposits (transaction_type);

-- 4. Proration & Traceability columns
ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS proration_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS proration_override text CHECK (proration_override IS NULL OR proration_override IN ('CALENDAR_DAYS', '30_DAYS', 'DISABLED'));

ALTER TABLE rent_records
  ADD COLUMN IF NOT EXISTS calculation_type text NOT NULL DEFAULT 'FULL_MONTH',
  ADD COLUMN IF NOT EXISTS calculation_details jsonb;

-- 5. Immutability Triggers for Financial Safety
CREATE OR REPLACE FUNCTION advance_credits_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'advance_credits cannot be deleted; reverse them instead' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.amount <> OLD.amount
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'advance_credits identity columns are immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_advance_credits_guard BEFORE UPDATE OR DELETE ON advance_credits FOR EACH ROW EXECUTE FUNCTION advance_credits_guard();

CREATE OR REPLACE FUNCTION advance_allocations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND app_allow_demo_purge()
     AND EXISTS (SELECT 1 FROM advance_credits ac WHERE ac.id = OLD.advance_credit_id AND ac.is_demo) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'advance_allocations are immutable (% not permitted)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER trg_advance_allocations_guard BEFORE UPDATE OR DELETE ON advance_allocations FOR EACH ROW EXECUTE FUNCTION advance_allocations_guard();

CREATE OR REPLACE FUNCTION security_deposits_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'security_deposits cannot be deleted; record an offsetting transaction instead' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'security_deposits are immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_security_deposits_guard BEFORE UPDATE OR DELETE ON security_deposits FOR EACH ROW EXECUTE FUNCTION security_deposits_guard();

-- 6. Demo flag defaults for new tables
ALTER TABLE advance_credits ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE security_deposits ALTER COLUMN is_demo SET DEFAULT app_is_demo();

-- 7. Proration settings default in settings
UPDATE settings
   SET value = value || '{"proration_method":"CALENDAR_DAYS"}'::jsonb
 WHERE key = 'rent' AND NOT (value ? 'proration_method');

-- Down Migration
DROP TRIGGER IF EXISTS trg_security_deposits_guard ON security_deposits;
DROP TRIGGER IF EXISTS trg_advance_allocations_guard ON advance_allocations;
DROP TRIGGER IF EXISTS trg_advance_credits_guard ON advance_credits;
DROP FUNCTION IF EXISTS security_deposits_guard(), advance_allocations_guard(), advance_credits_guard();
DROP TABLE IF EXISTS security_deposits, advance_allocations, advance_credits;
ALTER TABLE contracts DROP COLUMN IF EXISTS proration_enabled, DROP COLUMN IF EXISTS proration_override;
ALTER TABLE rent_records DROP COLUMN IF EXISTS calculation_type, DROP COLUMN IF EXISTS calculation_details;
