-- CONV-003: retain only the referring hostname for a marked 404 page.
ALTER TABLE vane_auto_events ADD COLUMN referrer_host TEXT;
