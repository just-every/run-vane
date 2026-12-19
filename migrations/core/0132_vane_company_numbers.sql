-- The company's numbers on its Run Edit Run Business (MAIL_PROVIDER=rer). last_hour is each site's last ended UTC hour
-- (milliseconds / 3600000) whose visits were counted; each counted hour waits in vane_number_events, keyed by the
-- idempotency key it is always resent with, until the relay records it (201) or knows it (200).
CREATE TABLE vane_number_hours(site_id TEXT PRIMARY KEY, last_hour INTEGER NOT NULL);
CREATE TABLE vane_number_events(idempotency_key TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','refused')), attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, outcome TEXT, created_at INTEGER NOT NULL);
CREATE INDEX vane_number_events_due ON vane_number_events(state,next_at);
