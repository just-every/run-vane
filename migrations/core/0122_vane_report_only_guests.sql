-- Plausible guest viewers can read the site dashboard. Preserve that permission
-- when an owner imports their active accounts into Vane's native team.
ALTER TABLE vane_grants ADD COLUMN report_only INTEGER NOT NULL DEFAULT 0 CHECK(report_only IN (0,1));
