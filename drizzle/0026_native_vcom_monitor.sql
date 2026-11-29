-- Application-owned monitor; additive only. No import of external binary status.
CREATE TABLE vcom_monitor_state (
  system_key TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL
);
CREATE TABLE vcom_monitor_inventory (
  source_site_id TEXT PRIMARY KEY NOT NULL REFERENCES site_settings(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  next_refresh INTEGER NOT NULL,
  available INTEGER NOT NULL DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE vcom_monitor_links (
  site_id TEXT PRIMARY KEY NOT NULL REFERENCES site_settings(id) ON DELETE CASCADE,
  link TEXT NOT NULL
);
CREATE TABLE vcom_monitor_slots (
  system_key TEXT NOT NULL,
  slot TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY(system_key, slot)
);
CREATE TABLE vcom_monitor_control (
  id INTEGER PRIMARY KEY NOT NULL CHECK(id=1),
  owner TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  available INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
INSERT INTO vcom_monitor_control(id) VALUES(1);
