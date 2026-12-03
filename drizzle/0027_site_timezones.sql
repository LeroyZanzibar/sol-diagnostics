-- Additive derived-location cache only. Original datasets and saved results are immutable.
CREATE TABLE site_timezones (
  site_id TEXT PRIMARY KEY NOT NULL REFERENCES site_settings(id),
  location_binding TEXT NOT NULL,
  resolution_json TEXT NOT NULL
);
