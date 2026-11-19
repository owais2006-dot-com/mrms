-- Up Migration
-- Free-text payment search (receipt no / reference) must stay fast with years of history (100k+ payments).
CREATE INDEX payments_receipt_trgm ON payments USING gin (receipt_no gin_trgm_ops);
CREATE INDEX payments_reference_trgm ON payments USING gin (reference_no gin_trgm_ops) WHERE reference_no IS NOT NULL;
CREATE INDEX contracts_no_trgm ON contracts USING gin (contract_no gin_trgm_ops);
-- Down Migration
DROP INDEX IF EXISTS payments_receipt_trgm, payments_reference_trgm, contracts_no_trgm;
