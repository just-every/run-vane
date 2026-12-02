-- AGENT-002: an owner-recorded launch post matches a collected source or UTM campaign.
ALTER TABLE vane_annotations ADD COLUMN launch_dimension TEXT CHECK(launch_dimension IN ('source','campaign'));
ALTER TABLE vane_annotations ADD COLUMN launch_value TEXT;
