CREATE TABLE vane_redirect_rules (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES vane_sites(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES vane_proxy_connections(id) ON DELETE CASCADE,
  site_origin TEXT NOT NULL,
  source TEXT NOT NULL,
  destination TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  verified_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX vane_redirect_rules_active ON vane_redirect_rules(site_id, connection_id) WHERE revoked_at IS NULL;
