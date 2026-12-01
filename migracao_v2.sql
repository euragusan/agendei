-- Agendei: atualização da versão 1 para a 2.
-- Use SOMENTE se você já criou o banco com o schema da versão 1.
-- Cole no Console do D1 e clique em "Execute" (uma vez só).

ALTER TABLE businesses ADD COLUMN pix_key TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN pix_key_type TEXT NOT NULL DEFAULT 'telefone';
ALTER TABLE businesses ADD COLUMN pix_name TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN pix_city TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN deposit_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE businesses ADD COLUMN deposit_value INTEGER NOT NULL DEFAULT 0;
ALTER TABLE businesses ADD COLUMN deposit_hold_min INTEGER NOT NULL DEFAULT 30;
ALTER TABLE businesses ADD COLUMN wa_provider TEXT NOT NULL DEFAULT 'none';
ALTER TABLE businesses ADD COLUMN wa_url TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN wa_instance TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN wa_token TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN wa_client_token TEXT NOT NULL DEFAULT '';
ALTER TABLE businesses ADD COLUMN reminder_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE businesses ADD COLUMN reminder_text TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS professionals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  hours_json  TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pros_business ON professionals(business_id);
INSERT INTO professionals (business_id, name, hours_json, sort)
  SELECT id, name, hours_json, 1 FROM businesses;

ALTER TABLE bookings ADD COLUMN professional_id INTEGER;
ALTER TABLE bookings ADD COLUMN deposit_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN deposit_paid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN reminded_at TEXT;
UPDATE bookings SET professional_id =
  (SELECT p.id FROM professionals p WHERE p.business_id = bookings.business_id ORDER BY p.id LIMIT 1);
CREATE INDEX IF NOT EXISTS idx_bookings_pro ON bookings(professional_id, date);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  TEXT PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);
