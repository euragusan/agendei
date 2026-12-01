-- Agendei v2 — banco de dados completo (Cloudflare D1 / SQLite)
-- INSTALAÇÃO NOVA: cole tudo isto no Console do D1 e clique em "Execute".
-- (Se você já rodou a versão 1, use o arquivo migracao_v2.sql no lugar deste.)

CREATE TABLE IF NOT EXISTS businesses (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE,
  whatsapp        TEXT NOT NULL DEFAULT '',
  address         TEXT NOT NULL DEFAULT '',
  password_hash   TEXT NOT NULL,
  hours_json      TEXT NOT NULL DEFAULT '{"0":[],"1":[["09:00","12:00"],["13:00","19:00"]],"2":[["09:00","12:00"],["13:00","19:00"]],"3":[["09:00","12:00"],["13:00","19:00"]],"4":[["09:00","12:00"],["13:00","19:00"]],"5":[["09:00","12:00"],["13:00","19:00"]],"6":[["09:00","14:00"]]}',
  slot_step       INTEGER NOT NULL DEFAULT 15,
  days_ahead      INTEGER NOT NULL DEFAULT 30,
  -- Sinal via Pix
  pix_key         TEXT NOT NULL DEFAULT '',
  pix_key_type    TEXT NOT NULL DEFAULT 'telefone',  -- cpf | cnpj | email | telefone | aleatoria
  pix_name        TEXT NOT NULL DEFAULT '',
  pix_city        TEXT NOT NULL DEFAULT '',
  deposit_type    TEXT NOT NULL DEFAULT 'none',      -- none | fixed | percent
  deposit_value   INTEGER NOT NULL DEFAULT 0,        -- centavos (fixed) ou % (percent)
  deposit_hold_min INTEGER NOT NULL DEFAULT 30,      -- libera o horário se não pagar em X min (0 = nunca)
  -- WhatsApp automático (Z-API ou Evolution API)
  wa_provider     TEXT NOT NULL DEFAULT 'none',      -- none | zapi | evolution
  wa_url          TEXT NOT NULL DEFAULT '',
  wa_instance     TEXT NOT NULL DEFAULT '',
  wa_token        TEXT NOT NULL DEFAULT '',
  wa_client_token TEXT NOT NULL DEFAULT '',
  reminder_hours  INTEGER NOT NULL DEFAULT 24,       -- 0 = não enviar lembrete
  reminder_text   TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS professionals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  hours_json  TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pros_business ON professionals(business_id);

CREATE TABLE IF NOT EXISTS services (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  price_cents  INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  sort         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_services_business ON services(business_id);

CREATE TABLE IF NOT EXISTS bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id     INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  professional_id INTEGER,
  date            TEXT NOT NULL,
  start_min       INTEGER NOT NULL,
  end_min         INTEGER NOT NULL,
  client_name     TEXT NOT NULL,
  client_phone    TEXT NOT NULL,
  services_text   TEXT NOT NULL,
  total_cents     INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'pendente',
  deposit_cents   INTEGER NOT NULL DEFAULT 0,
  deposit_paid    INTEGER NOT NULL DEFAULT 0,
  reminded_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_day ON bookings(business_id, date);
CREATE INDEX IF NOT EXISTS idx_bookings_pro ON bookings(professional_id, date);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  TEXT PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);
