-- A new sent alert gets its own item even if an earlier outage still needs review.
DROP INDEX vane_follow_active_outage;
CREATE UNIQUE INDEX vane_follow_outage_day ON vane_follow_items(site_id,alert_id,json_extract(outage_json,'$.day'))
 WHERE outage_json IS NOT NULL;
