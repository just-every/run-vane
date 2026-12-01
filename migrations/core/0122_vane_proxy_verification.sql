-- Verification evidence stays with the connection and out of visitor records and exports.
ALTER TABLE vane_proxy_connections ADD COLUMN verification_started_at INTEGER;
ALTER TABLE vane_proxy_connections ADD COLUMN last_pageview_at INTEGER;
