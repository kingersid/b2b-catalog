-- Chandni Silk Mills catalog — D1 schema (apply once: wrangler d1 execute <db> --remote --file=schema.sql)
-- Replace the old Netlify Blobs store ("catalog-data").

CREATE TABLE IF NOT EXISTS visits (
  day   TEXT PRIMARY KEY,  -- "YYYY-MM-DD" (Asia/Kolkata)
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hearts (
  item_id TEXT PRIMARY KEY,
  count   INTEGER NOT NULL DEFAULT 0
);

-- Scroll-depth funnel: how deep visitors scroll through the feed.
-- One row per (day, depth); depth 1 = first product image.
-- count = number of sessions that reached AT LEAST that depth.
CREATE TABLE IF NOT EXISTS reach (
  day   TEXT NOT NULL,            -- "YYYY-MM-DD" (Asia/Kolkata)
  depth INTEGER NOT NULL,         -- 1 = first product image
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, depth)
);

-- Per-design WhatsApp CTA clicks (the main conversion signal).
CREATE TABLE IF NOT EXISTS cta (
  item_id TEXT PRIMARY KEY,
  count   INTEGER NOT NULL DEFAULT 0
);

-- Day-wise CTA events for trend analysis.
-- Each row = one CTA click on a given design on a given day (Asia/Kolkata).
CREATE TABLE IF NOT EXISTS cta_events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  day     TEXT NOT NULL,           -- "YYYY-MM-DD" (Asia/Kolkata)
  item_id TEXT NOT NULL,           -- design id or special label like "landing"
  ts      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cta_events_day ON cta_events(day);
CREATE INDEX IF NOT EXISTS idx_cta_events_item_day ON cta_events(item_id, day);

-- Visit traffic sources (utm/src param > referrer > "direct"), so day-to-day
-- swings in visits are explainable. One row per (day, source).
CREATE TABLE IF NOT EXISTS sources (
  day    TEXT NOT NULL,           -- "YYYY-MM-DD" (Asia/Kolkata)
  source TEXT NOT NULL,           -- e.g. "instagram", "web.whatsapp.com", "direct"
  count  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);

-- Per-design prices (₹). Used by the price catalog and admin pages.
CREATE TABLE IF NOT EXISTS prices (
  item_id TEXT PRIMARY KEY,
  price   INTEGER NOT NULL         -- price in whole rupees
);

-- Catalog design list — rows instead of hard-coded FILES arrays in index.html/media.js.
-- R2 holds the images; D1 holds the metadata + display order.
CREATE TABLE IF NOT EXISTS designs (
  design_id   TEXT PRIMARY KEY,          -- filename stem, e.g. "img_8327" or uuid
  name        TEXT NOT NULL DEFAULT '',  -- display label; falls back to design_id
  sort_order  INTEGER NOT NULL DEFAULT 0,-- grid order (highest first)
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  active      INTEGER NOT NULL DEFAULT 1, -- 0 = hidden (soft delete)
  is_upcoming INTEGER NOT NULL DEFAULT 0, -- 1 = upcoming designs, 0 = ready designs (status quo)
  is_gotapati INTEGER NOT NULL DEFAULT 0  -- 1 = Gota Pati sub-catalog only, 0 = not in Gota Pati
);

-- Human-verified sales facts. Prices remain in the separate prices table.
CREATE TABLE IF NOT EXISTS design_metadata (
  design_id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  fabric_type TEXT NOT NULL DEFAULT '',
  pattern TEXT NOT NULL DEFAULT '',
  colors TEXT NOT NULL DEFAULT '',
  use_cases TEXT NOT NULL DEFAULT '',
  composition TEXT NOT NULL DEFAULT '',
  width_cm REAL,
  moq_meters REAL,
  availability TEXT NOT NULL DEFAULT 'unknown'
    CHECK (availability IN ('unknown', 'available', 'low_stock', 'sold_out')),
  keywords TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Video calls created by the Business OS calendar endpoint. The code links a
-- customer-initiated WhatsApp message to the form phone without exposing it.
CREATE TABLE IF NOT EXISTS video_call_bookings (
  code TEXT PRIMARY KEY,
  wa_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
