-- Up Migration
-- Per-user read state for shared notifications
CREATE TABLE notification_reads (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id),
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

-- Demo-data tagging: any row inserted while the session has app.is_demo = 'on' is flagged as demo.
CREATE FUNCTION app_is_demo() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.is_demo', true), '') = 'on'
$$;
ALTER TABLE sections            ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE units               ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE tenants             ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE contracts           ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE tenant_unit_history ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE rent_history        ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE rent_records        ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE payments            ALTER COLUMN is_demo SET DEFAULT app_is_demo();
ALTER TABLE documents           ALTER COLUMN is_demo SET DEFAULT app_is_demo();

CREATE INDEX contracts_status_idx ON contracts (status, record_status);
CREATE INDEX payments_status_idx ON payments (status, kind);

-- Down Migration
DROP TABLE IF EXISTS notification_reads;
ALTER TABLE sections ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE units ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE tenants ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE contracts ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE tenant_unit_history ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE rent_history ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE rent_records ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE payments ALTER COLUMN is_demo SET DEFAULT false;
ALTER TABLE documents ALTER COLUMN is_demo SET DEFAULT false;
DROP FUNCTION IF EXISTS app_is_demo();
DROP INDEX IF EXISTS contracts_status_idx, payments_status_idx;
