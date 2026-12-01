-- COVERAGE-001: owner-reported tracking gaps, stored as half-open UTC intervals.
CREATE TABLE vane_tracking_outages (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES vane_sites(id) ON DELETE CASCADE,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL CHECK (end_at > start_at),
  UNIQUE (site_id, start_at, end_at)
);
