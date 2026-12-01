ALTER TABLE vane_follow_policy ADD COLUMN tracking_assignee TEXT;
ALTER TABLE vane_follow_items ADD COLUMN outage_json TEXT;
ALTER TABLE vane_follow_items ADD COLUMN notified_at INTEGER;
CREATE UNIQUE INDEX vane_follow_active_outage ON vane_follow_items(site_id,alert_id)
 WHERE outage_json IS NOT NULL AND state<>'resolved';
