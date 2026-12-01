-- Keep superseded engagement signals for the real-time dashboard. The newest
-- signal remains on the page load for visit duration and current visitor counts.
CREATE TABLE vane_raw_engagement_history (
 raw_id INTEGER NOT NULL REFERENCES vane_raw_occurrences(raw_id) ON DELETE CASCADE,
 at INTEGER NOT NULL,
 PRIMARY KEY (raw_id, at)
) WITHOUT ROWID;

-- Portable archives carry logical page-load IDs. Physical keys are assigned
-- afresh at the destination, just like the event rows this view refers to.
CREATE VIEW vane_engagement_history AS
 SELECT e.site_id, e.id AS event_id, h.at
 FROM vane_raw_engagement_history h JOIN vane_events e ON e._raw_id=h.raw_id;
