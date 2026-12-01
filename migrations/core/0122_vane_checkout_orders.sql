-- CONV-008: linked browser purchases carry only a site-scoped digest of the checkout order ID.
ALTER TABLE vane_custom_events ADD COLUMN order_key TEXT;
CREATE INDEX vane_custom_events_order ON vane_custom_events(site_id,order_key,day,at) WHERE order_key IS NOT NULL;

CREATE TABLE vane_checkout_keys (
 site_id TEXT PRIMARY KEY REFERENCES vane_sites(id) ON DELETE CASCADE,
 sealed_key TEXT NOT NULL
);

-- One row per order. A cumulative refund can arrive before payment confirmation.
CREATE TABLE vane_checkout_orders (
 site_id TEXT NOT NULL REFERENCES vane_sites(id) ON DELETE CASCADE,
 order_key TEXT NOT NULL,
 day TEXT NOT NULL,
 currency TEXT NOT NULL,
 gross_minor INTEGER CHECK(gross_minor >= 0),
 refunded_minor INTEGER NOT NULL CHECK(refunded_minor >= 0 AND (gross_minor IS NULL OR refunded_minor <= gross_minor)),
 PRIMARY KEY(site_id,order_key)
);
CREATE INDEX vane_checkout_orders_site_day ON vane_checkout_orders(site_id,day);
