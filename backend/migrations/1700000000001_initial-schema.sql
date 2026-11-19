-- Up Migration
-- =====================================================================
-- MRMS initial schema. Money = NUMERIC(14,2). IDs = UUID.
-- Financial tables are protected by triggers (no DELETE, limited UPDATE).
-- audit_logs is append-only and hash-chained.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------- enums ----------
CREATE TYPE record_status  AS ENUM ('ACTIVE', 'ARCHIVED', 'DELETED');
CREATE TYPE unit_status    AS ENUM ('VACANT', 'OCCUPIED', 'RESERVED', 'UNDER_MAINTENANCE', 'ARCHIVED');
CREATE TYPE tenant_status  AS ENUM ('ACTIVE', 'FORMER', 'ARCHIVED');
-- "Expiring Soon" is DERIVED from end_date + the warning-days setting, so it can never go stale.
CREATE TYPE contract_status AS ENUM ('ACTIVE', 'EXPIRED', 'RENEWED', 'TERMINATED');
CREATE TYPE rent_status    AS ENUM ('PENDING', 'PARTIAL', 'PAID', 'OVERDUE', 'WAIVED', 'CANCELLED');
CREATE TYPE payment_method AS ENUM ('CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER');
CREATE TYPE payment_status AS ENUM ('POSTED', 'VOIDED');
CREATE TYPE payment_kind   AS ENUM ('PAYMENT', 'REVERSAL');

-- ---------- helpers ----------
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Demo data may be purged ONLY when the purge script sets this session flag.
CREATE FUNCTION app_allow_demo_purge() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.allow_demo_purge', true), '') = 'on'
$$;

-- ---------- RBAC ----------
CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text,
  is_system   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_roles_updated BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE permissions (
  code        text PRIMARY KEY,
  module      text NOT NULL,
  description text NOT NULL
);

CREATE TABLE role_permissions (
  role_id         uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_code)
);

-- ---------- users ----------
CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username            citext NOT NULL,
  email               citext NOT NULL,
  full_name           text NOT NULL,
  phone               text,
  password_hash       text NOT NULL,
  role_id             uuid NOT NULL REFERENCES roles(id),
  is_active           boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  failed_login_count  integer NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  last_login_at       timestamptz,
  last_login_ip       text,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid REFERENCES users(id),
  updated_by          uuid REFERENCES users(id),
  record_status       record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at          timestamptz,
  deleted_by          uuid REFERENCES users(id),
  deletion_reason     text,
  CONSTRAINT users_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE UNIQUE INDEX users_username_uq ON users (username) WHERE record_status <> 'DELETED';
CREATE UNIQUE INDEX users_email_uq    ON users (email)    WHERE record_status <> 'DELETED';
CREATE INDEX users_role_idx ON users (role_id);
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  replaced_by uuid REFERENCES refresh_tokens(id),
  ip          text,
  user_agent  text
);
CREATE INDEX refresh_tokens_user_idx   ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id)
);

-- ---------- market structure ----------
CREATE TABLE sections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL,
  name            text NOT NULL,
  description     text,
  sort_order      integer NOT NULL DEFAULT 0,
  is_demo         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES users(id),
  updated_by      uuid REFERENCES users(id),
  record_status   record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at      timestamptz,
  deleted_by      uuid REFERENCES users(id),
  deletion_reason text,
  CONSTRAINT sections_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE UNIQUE INDEX sections_code_uq ON sections (upper(code)) WHERE record_status <> 'DELETED';
CREATE TRIGGER trg_sections_updated BEFORE UPDATE ON sections FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE unit_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  code_prefix text NOT NULL,          -- used for numbering, e.g. S -> A-S01, ST -> A-ST01
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_unit_types_updated BEFORE UPDATE ON unit_types FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE units (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id      uuid NOT NULL REFERENCES sections(id),
  unit_type_id    uuid NOT NULL REFERENCES unit_types(id),
  unit_number     text NOT NULL,                 -- e.g. S01 (editable)
  unit_code       text NOT NULL,                 -- display id, e.g. A-S01 (editable, unique)
  floor_location  text,
  area_sqft       numeric(10,2) CHECK (area_sqft IS NULL OR area_sqft >= 0),
  default_rent    numeric(14,2) NOT NULL DEFAULT 0 CHECK (default_rent >= 0),
  status          unit_status NOT NULL DEFAULT 'VACANT',
  notes           text,
  is_demo         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES users(id),
  updated_by      uuid REFERENCES users(id),
  record_status   record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at      timestamptz,
  deleted_by      uuid REFERENCES users(id),
  deletion_reason text,
  CONSTRAINT units_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE UNIQUE INDEX units_code_uq    ON units (upper(unit_code)) WHERE record_status <> 'DELETED';
CREATE UNIQUE INDEX units_section_number_uq ON units (section_id, upper(unit_number)) WHERE record_status <> 'DELETED';
CREATE INDEX units_section_idx ON units (section_id);
CREATE INDEX units_type_idx    ON units (unit_type_id);
CREATE INDEX units_status_idx  ON units (status) WHERE record_status = 'ACTIVE';
CREATE INDEX units_code_trgm   ON units USING gin (unit_code gin_trgm_ops);
CREATE TRIGGER trg_units_updated BEFORE UPDATE ON units FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- tenants ----------
CREATE TABLE tenants (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name                text NOT NULL,
  father_husband_name      text,
  cnic                     text CHECK (cnic IS NULL OR cnic ~ '^[0-9]{5}-[0-9]{7}-[0-9]$'),
  phone                    text NOT NULL,
  alt_phone                text,
  email                    citext,
  address                  text,
  business_name            text,
  business_type            text,
  emergency_contact_name   text,
  emergency_contact_phone  text,
  notes                    text,
  photo_storage_key        text,
  status                   tenant_status NOT NULL DEFAULT 'ACTIVE',
  is_demo                  boolean NOT NULL DEFAULT false,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  created_by               uuid REFERENCES users(id),
  updated_by               uuid REFERENCES users(id),
  record_status            record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at               timestamptz,
  deleted_by               uuid REFERENCES users(id),
  deletion_reason          text,
  CONSTRAINT tenants_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE UNIQUE INDEX tenants_cnic_uq ON tenants (cnic) WHERE cnic IS NOT NULL AND record_status <> 'DELETED';
CREATE INDEX tenants_phone_idx ON tenants (phone);
CREATE INDEX tenants_name_trgm ON tenants USING gin (full_name gin_trgm_ops);
CREATE INDEX tenants_business_trgm ON tenants USING gin (business_name gin_trgm_ops);
CREATE INDEX tenants_status_idx ON tenants (status) WHERE record_status = 'ACTIVE';
CREATE TRIGGER trg_tenants_updated BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- contracts ----------
CREATE TABLE contract_counters (
  year        integer PRIMARY KEY,
  last_number integer NOT NULL DEFAULT 0
);

CREATE TABLE contracts (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_no                 text NOT NULL,
  tenant_id                   uuid NOT NULL REFERENCES tenants(id),
  unit_id                     uuid NOT NULL REFERENCES units(id),
  start_date                  date NOT NULL,
  end_date                    date NOT NULL,
  monthly_rent                numeric(14,2) NOT NULL CHECK (monthly_rent >= 0),
  security_deposit            numeric(14,2) NOT NULL DEFAULT 0 CHECK (security_deposit >= 0),
  advance_amount              numeric(14,2) NOT NULL DEFAULT 0 CHECK (advance_amount >= 0),
  rent_increase_percent       numeric(5,2) NOT NULL DEFAULT 0 CHECK (rent_increase_percent >= 0 AND rent_increase_percent <= 100),
  rent_increase_interval_months integer NOT NULL DEFAULT 12 CHECK (rent_increase_interval_months > 0),
  due_day                     smallint CHECK (due_day BETWEEN 1 AND 28),  -- NULL = use settings default
  grace_days                  integer CHECK (grace_days IS NULL OR grace_days >= 0),
  late_fee                    numeric(14,2) CHECK (late_fee IS NULL OR late_fee >= 0),
  special_conditions          text,
  notes                       text,
  status                      contract_status NOT NULL DEFAULT 'ACTIVE',
  renewed_from_id             uuid REFERENCES contracts(id),
  terminated_at               date,
  termination_reason          text,
  is_demo                     boolean NOT NULL DEFAULT false,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  created_by                  uuid REFERENCES users(id),
  updated_by                  uuid REFERENCES users(id),
  record_status               record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at                  timestamptz,
  deleted_by                  uuid REFERENCES users(id),
  deletion_reason             text,
  CONSTRAINT contracts_dates_chk CHECK (end_date > start_date),
  CONSTRAINT contracts_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE UNIQUE INDEX contracts_no_uq ON contracts (upper(contract_no));
CREATE UNIQUE INDEX contracts_one_active_per_unit ON contracts (unit_id)
  WHERE status = 'ACTIVE' AND record_status <> 'DELETED';
CREATE INDEX contracts_tenant_idx ON contracts (tenant_id);
CREATE INDEX contracts_unit_idx   ON contracts (unit_id);
CREATE INDEX contracts_end_idx    ON contracts (end_date) WHERE status = 'ACTIVE';
CREATE TRIGGER trg_contracts_updated BEFORE UPDATE ON contracts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- occupancy history (tenant <-> unit) ----------
CREATE TABLE tenant_unit_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  unit_id     uuid NOT NULL REFERENCES units(id),
  contract_id uuid REFERENCES contracts(id),
  start_date  date NOT NULL,
  end_date    date,                     -- NULL = current occupant
  reason      text,
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES users(id),
  CONSTRAINT tuh_dates_chk CHECK (end_date IS NULL OR end_date >= start_date),
  -- one occupant per unit at any time
  CONSTRAINT tuh_no_overlap EXCLUDE USING gist (
    unit_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&)
);
CREATE INDEX tuh_tenant_idx ON tenant_unit_history (tenant_id);
CREATE INDEX tuh_unit_idx   ON tenant_unit_history (unit_id);

-- ---------- rent history (never overwritten) ----------
CREATE TABLE rent_history (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id        uuid NOT NULL REFERENCES units(id),
  contract_id    uuid REFERENCES contracts(id),
  monthly_rent   numeric(14,2) NOT NULL CHECK (monthly_rent >= 0),
  effective_from date NOT NULL,
  effective_to   date,                  -- NULL = still in force; the ONLY column that may change
  reason         text,
  is_demo        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     uuid REFERENCES users(id),
  CONSTRAINT rent_history_dates_chk CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT rent_history_no_overlap EXCLUDE USING gist (
    unit_id WITH =,
    daterange(effective_from, effective_to, '[]') WITH &&)
);
CREATE INDEX rent_history_unit_idx ON rent_history (unit_id, effective_from);

-- ---------- monthly rent obligations ----------
CREATE TABLE rent_records (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id       uuid NOT NULL REFERENCES units(id),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  contract_id   uuid REFERENCES contracts(id),
  period_month  date NOT NULL CHECK (extract(day FROM period_month) = 1),
  amount_due    numeric(14,2) NOT NULL CHECK (amount_due >= 0),
  late_fee      numeric(14,2) NOT NULL DEFAULT 0 CHECK (late_fee >= 0),
  amount_paid   numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  balance       numeric(14,2) GENERATED ALWAYS AS (amount_due + late_fee - amount_paid) STORED,
  due_date      date NOT NULL,
  status        rent_status NOT NULL DEFAULT 'PENDING',
  status_reason text,                    -- required for WAIVED / CANCELLED (enforced below)
  is_demo       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES users(id),
  updated_by    uuid REFERENCES users(id),
  CONSTRAINT rent_paid_not_above_due CHECK (amount_paid <= amount_due + late_fee),
  CONSTRAINT rent_reason_chk CHECK (status NOT IN ('WAIVED','CANCELLED') OR status_reason IS NOT NULL)
);
-- no duplicate monthly record per unit (a cancelled one may be regenerated)
CREATE UNIQUE INDEX rent_records_unit_period_uq ON rent_records (unit_id, period_month) WHERE status <> 'CANCELLED';
CREATE INDEX rent_records_period_status_idx ON rent_records (period_month, status);
CREATE INDEX rent_records_tenant_idx ON rent_records (tenant_id);
CREATE INDEX rent_records_due_idx ON rent_records (due_date) WHERE status IN ('PENDING','PARTIAL','OVERDUE');
CREATE TRIGGER trg_rent_records_updated BEFORE UPDATE ON rent_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- payments (immutable ledger) ----------
CREATE TABLE receipt_counters (
  year        integer PRIMARY KEY,
  last_number integer NOT NULL DEFAULT 0
);

CREATE TABLE payments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                  payment_kind NOT NULL DEFAULT 'PAYMENT',
  receipt_no            text,
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  unit_id               uuid REFERENCES units(id),
  amount                numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_date          date NOT NULL,
  method                payment_method NOT NULL,
  reference_no          text,
  received_by           uuid NOT NULL REFERENCES users(id),
  notes                 text,
  status                payment_status NOT NULL DEFAULT 'POSTED',
  voided_at             timestamptz,
  voided_by             uuid REFERENCES users(id),
  void_reason           text,
  reverses_payment_id   uuid REFERENCES payments(id),
  replaced_by_payment_id uuid REFERENCES payments(id),  -- correction: the new correct payment
  is_demo               boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid REFERENCES users(id),
  CONSTRAINT payments_kind_chk CHECK (
    (kind = 'PAYMENT'  AND reverses_payment_id IS NULL AND receipt_no IS NOT NULL) OR
    (kind = 'REVERSAL' AND reverses_payment_id IS NOT NULL)),
  CONSTRAINT payments_void_chk CHECK (
    status = 'POSTED' OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE UNIQUE INDEX payments_receipt_uq ON payments (receipt_no) WHERE receipt_no IS NOT NULL;
CREATE UNIQUE INDEX payments_reverses_uq ON payments (reverses_payment_id) WHERE reverses_payment_id IS NOT NULL;
CREATE INDEX payments_tenant_date_idx ON payments (tenant_id, payment_date DESC);
CREATE INDEX payments_date_idx ON payments (payment_date DESC);
CREATE INDEX payments_unit_idx ON payments (unit_id);
CREATE INDEX payments_method_idx ON payments (method);

CREATE TABLE payment_allocations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id     uuid NOT NULL REFERENCES payments(id),
  rent_record_id uuid NOT NULL REFERENCES rent_records(id),
  amount         numeric(14,2) NOT NULL CHECK (amount <> 0),   -- negative on reversal rows
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_allocations_payment_idx ON payment_allocations (payment_id);
CREATE INDEX payment_allocations_rent_idx    ON payment_allocations (rent_record_id);

-- ---------- documents ----------
CREATE TABLE documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type       text NOT NULL CHECK (entity_type IN ('TENANT','UNIT','CONTRACT','PAYMENT')),
  entity_id         uuid NOT NULL,
  doc_type          text NOT NULL,                -- CNIC, RENT_AGREEMENT, SECURITY_DEPOSIT_RECEIPT, BUSINESS, OTHER
  original_filename text NOT NULL,
  mime_type         text NOT NULL,
  size_bytes        bigint NOT NULL CHECK (size_bytes >= 0),
  sha256            text NOT NULL,
  storage_key       text NOT NULL UNIQUE,
  description       text,
  uploaded_by       uuid REFERENCES users(id),
  is_demo           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  record_status     record_status NOT NULL DEFAULT 'ACTIVE',
  deleted_at        timestamptz,
  deleted_by        uuid REFERENCES users(id),
  deletion_reason   text,
  CONSTRAINT documents_soft_delete_chk CHECK (
    record_status <> 'DELETED' OR (deleted_at IS NOT NULL AND deletion_reason IS NOT NULL))
);
CREATE INDEX documents_entity_idx ON documents (entity_type, entity_id) WHERE record_status <> 'DELETED';
CREATE TRIGGER trg_documents_updated BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- notifications ----------
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id),      -- NULL = visible to everyone holding role_id (or everyone if role_id NULL)
  role_id     uuid REFERENCES roles(id),
  severity    text NOT NULL CHECK (severity IN ('INFO','SUCCESS','WARNING','CRITICAL')),
  category    text NOT NULL,                  -- RENT_OVERDUE, CONTRACT_EXPIRING, BACKUP, VACANT, SYSTEM
  title       text NOT NULL,
  body        text,
  link        text,
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notifications_dedupe_uq ON notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_user_idx ON notifications (user_id, read_at);

-- ---------- audit log (append-only, hash-chained) ----------
CREATE TABLE audit_logs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  user_id      uuid,                           -- no FK on purpose: audit must outlive any user row
  username     text,
  action       text NOT NULL,
  module       text NOT NULL,
  entity_type  text,
  entity_id    text,
  entity_label text,
  old_value    jsonb,
  new_value    jsonb,
  reason       text,
  ip           text,
  user_agent   text,
  request_id   text,
  prev_hash    text,
  hash         text
);
CREATE INDEX audit_entity_idx   ON audit_logs (entity_type, entity_id, occurred_at DESC);
CREATE INDEX audit_time_idx     ON audit_logs (occurred_at DESC);
CREATE INDEX audit_user_idx     ON audit_logs (user_id, occurred_at DESC);
CREATE INDEX audit_module_idx   ON audit_logs (module, occurred_at DESC);

CREATE FUNCTION audit_hash_input(r audit_logs) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT concat_ws('|',
    r.id::text,
    to_char(r.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(r.user_id::text, ''), coalesce(r.username, ''),
    r.action, r.module, coalesce(r.entity_type, ''), coalesce(r.entity_id, ''),
    coalesce(r.old_value::text, ''), coalesce(r.new_value::text, ''),
    coalesce(r.reason, ''), coalesce(r.prev_hash, ''))
$$;

CREATE FUNCTION audit_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7355608);          -- serialise chain extension
  SELECT hash INTO last_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last_hash, 'GENESIS');
  NEW.hash := encode(digest(audit_hash_input(NEW), 'sha256'), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER trg_audit_chain BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_chain_insert();

CREATE FUNCTION audit_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% not permitted)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_audit_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();

-- Returns the first broken audit id, or NULL when the whole chain is intact.
CREATE FUNCTION verify_audit_chain() RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE r audit_logs; expected_prev text := 'GENESIS';
BEGIN
  FOR r IN SELECT * FROM audit_logs ORDER BY id LOOP
    IF r.prev_hash IS DISTINCT FROM expected_prev
       OR r.hash IS DISTINCT FROM encode(digest(audit_hash_input(r), 'sha256'), 'hex') THEN
      RETURN r.id;
    END IF;
    expected_prev := r.hash;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------- financial integrity triggers ----------
CREATE FUNCTION payments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'payments cannot be deleted; void or reverse them instead' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- UPDATE: only the void bookkeeping columns may change, and only POSTED -> VOIDED
  IF NEW.id <> OLD.id OR NEW.kind <> OLD.kind OR NEW.receipt_no IS DISTINCT FROM OLD.receipt_no
     OR NEW.tenant_id <> OLD.tenant_id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
     OR NEW.amount <> OLD.amount OR NEW.payment_date <> OLD.payment_date OR NEW.method <> OLD.method
     OR NEW.reference_no IS DISTINCT FROM OLD.reference_no OR NEW.received_by <> OLD.received_by
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.reverses_payment_id IS DISTINCT FROM OLD.reverses_payment_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'payments are immutable; only void fields may change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'VOIDED' AND (NEW.status <> 'VOIDED' OR NEW.void_reason IS DISTINCT FROM OLD.void_reason
                                OR NEW.voided_at IS DISTINCT FROM OLD.voided_at) THEN
    RAISE EXCEPTION 'a voided payment cannot be changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_payments_guard BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION payments_guard();

CREATE FUNCTION allocations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND app_allow_demo_purge()
     AND EXISTS (SELECT 1 FROM payments p WHERE p.id = OLD.payment_id AND p.is_demo) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'payment_allocations are immutable (% not permitted)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER trg_allocations_guard BEFORE UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION allocations_guard();

CREATE FUNCTION rent_records_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'rent_records cannot be deleted; cancel or waive them instead' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.unit_id <> OLD.unit_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.period_month <> OLD.period_month
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN
    RAISE EXCEPTION 'rent_records identity columns are immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_rent_records_guard BEFORE UPDATE OR DELETE ON rent_records FOR EACH ROW EXECUTE FUNCTION rent_records_guard();

CREATE FUNCTION rent_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'rent_history cannot be deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.unit_id <> OLD.unit_id OR NEW.monthly_rent <> OLD.monthly_rent OR NEW.effective_from <> OLD.effective_from
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN
    RAISE EXCEPTION 'rent_history is append-only; only effective_to may be closed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_rent_history_guard BEFORE UPDATE OR DELETE ON rent_history FOR EACH ROW EXECUTE FUNCTION rent_history_guard();

CREATE FUNCTION tuh_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF app_allow_demo_purge() AND OLD.is_demo THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'tenant_unit_history cannot be deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.unit_id <> OLD.unit_id OR NEW.start_date <> OLD.start_date THEN
    RAISE EXCEPTION 'tenant_unit_history is append-only; only end_date may be set' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_tuh_guard BEFORE UPDATE OR DELETE ON tenant_unit_history FOR EACH ROW EXECUTE FUNCTION tuh_guard();

-- ---------- backups & imports ----------
CREATE TABLE backup_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation     text NOT NULL CHECK (operation IN ('BACKUP','RESTORE','VERIFY','RETENTION')),
  backup_type   text CHECK (backup_type IN ('DAILY','WEEKLY','MONTHLY','MANUAL','PRE_RESTORE')),
  trigger_source text NOT NULL CHECK (trigger_source IN ('SCHEDULE','MANUAL')),
  status        text NOT NULL CHECK (status IN ('RUNNING','SUCCESS','FAILED')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  size_bytes    bigint,
  sha256        text,
  location      text,                 -- remote object key / path
  verified      boolean NOT NULL DEFAULT false,
  verified_at   timestamptz,
  manifest      jsonb,
  error         text,
  triggered_by  uuid REFERENCES users(id)
);
CREATE INDEX backup_logs_started_idx ON backup_logs (started_at DESC);

CREATE TABLE import_jobs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity       text NOT NULL CHECK (entity IN ('TENANTS','UNITS','CONTRACTS','PAYMENTS')),
  filename     text NOT NULL,
  status       text NOT NULL CHECK (status IN ('UPLOADED','VALIDATED','COMMITTED','ROLLED_BACK','FAILED')),
  total_rows   integer NOT NULL DEFAULT 0,
  valid_rows   integer NOT NULL DEFAULT 0,
  error_rows   integer NOT NULL DEFAULT 0,
  duplicate_rows integer NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);
CREATE TABLE import_rows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
  row_number  integer NOT NULL,
  raw         jsonb NOT NULL,
  status      text NOT NULL CHECK (status IN ('VALID','ERROR','DUPLICATE')),
  errors      jsonb,
  created_entity_id uuid
);
CREATE INDEX import_rows_job_idx ON import_rows (job_id, row_number);

-- =====================================================================
-- Reference data (NOT demo data): roles, permissions, unit types, defaults
-- =====================================================================
INSERT INTO roles (code, name, description, is_system) VALUES
  ('SUPER_ADMIN', 'Super Admin', 'Full access to every module and system setting', true),
  ('MANAGER',     'Manager',     'Manages units, tenants, contracts, rent, payments and reports', true),
  ('ACCOUNTANT',  'Accountant',  'Rent, payments, receipts and financial reports', true),
  ('STAFF',       'Staff',       'Limited day-to-day access', true);

INSERT INTO permissions (code, module, description) VALUES
  ('dashboard.view',      'dashboard',     'View dashboard (occupancy)'),
  ('dashboard.financial', 'dashboard',     'View financial dashboard figures'),
  ('sections.view',       'sections',      'View sections'),
  ('sections.manage',     'sections',      'Create, edit, archive sections'),
  ('units.view',          'units',         'View units'),
  ('units.manage',        'units',         'Create, edit, archive units'),
  ('tenants.view',        'tenants',       'View tenants'),
  ('tenants.manage',      'tenants',       'Create and edit tenants'),
  ('contracts.view',      'contracts',     'View contracts'),
  ('contracts.manage',    'contracts',     'Create, renew, terminate contracts'),
  ('rent.view',           'rent',          'View rent records'),
  ('rent.generate',       'rent',          'Generate monthly rent'),
  ('rent.adjust',         'rent',          'Change rent, waive or cancel rent records'),
  ('payments.view',       'payments',      'View payments'),
  ('payments.record',     'payments',      'Record payments'),
  ('payments.void',       'payments',      'Void or reverse payments'),
  ('receipts.view',       'payments',      'View, print and download receipts'),
  ('reports.operational', 'reports',       'Operational reports'),
  ('reports.financial',   'reports',       'Financial reports'),
  ('documents.view',      'documents',     'View documents'),
  ('documents.upload',    'documents',     'Upload documents'),
  ('documents.delete',    'documents',     'Delete documents (soft)'),
  ('recycle.view',        'recycle',       'View the recycle bin'),
  ('recycle.restore',     'recycle',       'Restore deleted records'),
  ('recycle.purge',       'recycle',       'Permanently delete non-financial records'),
  ('audit.view',          'audit',         'View audit logs'),
  ('users.manage',        'users',         'Manage users'),
  ('roles.manage',        'users',         'Manage roles and permissions'),
  ('backups.view',        'backups',       'View backup status'),
  ('backups.create',      'backups',       'Create manual backups'),
  ('backups.download',    'backups',       'Download backups'),
  ('backups.restore',     'backups',       'Restore backups'),
  ('data.import',         'data',          'Import data'),
  ('data.export',         'data',          'Export data'),
  ('settings.view',       'settings',      'View settings'),
  ('settings.manage',     'settings',      'Change settings'),
  ('notifications.view',  'notifications', 'View notifications'),
  ('notifications.manage','notifications', 'Configure notifications');

-- Super Admin: everything
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM roles r CROSS JOIN permissions p WHERE r.code = 'SUPER_ADMIN';

-- Manager
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p FROM roles r, unnest(ARRAY[
  'dashboard.view','dashboard.financial','sections.view','sections.manage','units.view','units.manage',
  'tenants.view','tenants.manage','contracts.view','contracts.manage','rent.view','rent.generate','rent.adjust',
  'payments.view','payments.record','receipts.view','reports.operational','reports.financial',
  'documents.view','documents.upload','documents.delete','backups.view','data.export',
  'settings.view','settings.manage','notifications.view','notifications.manage']) AS p
WHERE r.code = 'MANAGER';

-- Accountant
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p FROM roles r, unnest(ARRAY[
  'dashboard.view','dashboard.financial','units.view','tenants.view','contracts.view','rent.view',
  'payments.view','payments.record','payments.void','receipts.view','reports.financial',
  'documents.view','documents.upload','data.export','notifications.view']) AS p
WHERE r.code = 'ACCOUNTANT';

-- Staff
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p FROM roles r, unnest(ARRAY[
  'dashboard.view','sections.view','units.view','tenants.view','tenants.manage','contracts.view','rent.view',
  'documents.view','notifications.view']) AS p
WHERE r.code = 'STAFF';

INSERT INTO unit_types (code, name, code_prefix, sort_order) VALUES
  ('SHOP',  'Shop',  'S',  1),
  ('STALL', 'Stall', 'ST', 2),
  ('OTHER', 'Other', 'O',  3);

INSERT INTO settings (key, value) VALUES
  ('market',        '{"name":"My Market","address":"","phone":"","email":"","logo_storage_key":null}'),
  ('currency',      '{"code":"PKR","symbol":"Rs."}'),
  ('rent',          '{"due_day":5,"grace_days":5,"late_fee":0,"default_increase_percent":10,"increase_interval_months":12}'),
  ('receipt',       '{"prefix":"MR","footer":"Thank you for your payment.","show_signature_area":true}'),
  ('notifications', '{"contract_expiry_warning_days":60,"upcoming_rent_days":3,"overdue_alerts":true,"vacant_alerts":true,"backup_alerts":true}'),
  ('backup',        '{"daily_retention_days":30,"weekly_retention_weeks":12,"monthly_retention_months":12,"daily_time":"02:00","weekly_day":0,"weekly_time":"03:00","monthly_day":1,"monthly_time":"04:00"}'),
  ('security',      '{"max_failed_logins":5,"lockout_minutes":15,"min_password_length":10}');

-- Down Migration
DROP TABLE IF EXISTS import_rows, import_jobs, backup_logs, audit_logs, notifications, documents,
  payment_allocations, payments, receipt_counters, rent_records, rent_history, tenant_unit_history,
  contracts, contract_counters, tenants, units, unit_types, sections, settings, refresh_tokens, users,
  role_permissions, permissions, roles CASCADE;
DROP FUNCTION IF EXISTS verify_audit_chain(), audit_chain_insert(), audit_block_mutation(), audit_hash_input(audit_logs),
  payments_guard(), allocations_guard(), rent_records_guard(), rent_history_guard(), tuh_guard(),
  app_allow_demo_purge(), set_updated_at() CASCADE;
DROP TYPE IF EXISTS payment_kind, payment_status, payment_method, rent_status, contract_status,
  tenant_status, unit_status, record_status;
