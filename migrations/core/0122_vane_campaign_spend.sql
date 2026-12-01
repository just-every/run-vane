CREATE TABLE vane_campaign_spend (
 site_id TEXT NOT NULL REFERENCES vane_sites(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 campaign TEXT NOT NULL,
 usd_cents INTEGER NOT NULL CHECK(typeof(usd_cents) = 'integer' AND usd_cents BETWEEN 0 AND 99999999999),
 PRIMARY KEY(site_id,day,campaign)
);
