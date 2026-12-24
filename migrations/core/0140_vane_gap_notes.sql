-- COVERAGE-001: the owner's own words beside a tracking outage. Only the team's Settings show them.
ALTER TABLE vane_tracking_outages ADD COLUMN note TEXT;
-- ALERT-001: the hostnames this alert has named as silent, each with when it was held or told, until they are counted again.
ALTER TABLE vane_alerts ADD COLUMN silent_json TEXT;
