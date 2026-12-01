-- Keep the sender's event time separately from the annotation receipt time.
ALTER TABLE vane_annotations ADD COLUMN occurred_at INTEGER;
CREATE INDEX vane_annotations_site_occurred ON vane_annotations(site_id,occurred_at) WHERE occurred_at IS NOT NULL;
CREATE INDEX vane_alert_log_site_sent_spikes ON vane_alert_log(site_id,sent_at) WHERE sent_at IS NOT NULL AND direction='above';
