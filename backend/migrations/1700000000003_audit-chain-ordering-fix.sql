-- Up Migration
-- BUG FIX: audit entry ids were assigned BEFORE the chain lock was taken, so under concurrent writes an entry could
-- be linked after a higher-numbered one and verification (which walks in id order) could report a false break.
-- Fix: ids are now assigned INSIDE the lock, so id order == chain order, always.
-- Existing entries: only the link metadata (prev_hash/hash) is recomputed in id order; no entry content is changed.

DO $$
DECLARE start_at bigint;
BEGIN
  SELECT coalesce(max(id), 0) + 1 INTO start_at FROM audit_logs;
  ALTER TABLE audit_logs ALTER COLUMN id DROP IDENTITY IF EXISTS;
  EXECUTE format('CREATE SEQUENCE audit_logs_id_seq START WITH %s', start_at);
END $$;

CREATE OR REPLACE FUNCTION audit_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7355608);            -- serialise chain extension (held until commit)
  NEW.id := nextval('audit_logs_id_seq');            -- number assigned under the lock => id order == chain order
  SELECT hash INTO last_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last_hash, 'GENESIS');
  NEW.hash := encode(digest(audit_hash_input(NEW), 'sha256'), 'hex');
  RETURN NEW;
END $$;

-- Re-link existing entries in id order (repairs chains written before this fix).
DO $$
DECLARE r audit_logs; prev text := 'GENESIS'; h text; fixed int := 0;
BEGIN
  ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_no_update;
  FOR r IN SELECT * FROM audit_logs ORDER BY id LOOP
    r.prev_hash := prev; h := encode(digest(audit_hash_input(r), 'sha256'), 'hex');
    IF r.hash IS DISTINCT FROM h THEN UPDATE audit_logs SET prev_hash = prev, hash = h WHERE id = r.id; fixed := fixed + 1;
    ELSIF (SELECT prev_hash FROM audit_logs WHERE id = r.id) IS DISTINCT FROM prev THEN UPDATE audit_logs SET prev_hash = prev WHERE id = r.id; fixed := fixed + 1; END IF;
    prev := h;
  END LOOP;
  ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_no_update;
  IF fixed > 0 THEN
    INSERT INTO audit_logs (username, action, module, entity_type, entity_label, new_value, reason)
    VALUES ('system', 'AUDIT_CHAIN_RELINKED', 'audit', 'audit_log', 'migration 1700000000003', jsonb_build_object('entriesRelinked', fixed), 'Repaired chain ordering metadata after bug fix; entry contents unchanged');
  END IF;
END $$;

-- Down Migration
CREATE OR REPLACE FUNCTION audit_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7355608);
  SELECT hash INTO last_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last_hash, 'GENESIS');
  NEW.hash := encode(digest(audit_hash_input(NEW), 'sha256'), 'hex');
  RETURN NEW;
END $$;
DROP SEQUENCE IF EXISTS audit_logs_id_seq;
