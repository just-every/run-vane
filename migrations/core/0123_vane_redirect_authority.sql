-- A withdrawal of redirect authority is permanent.
UPDATE vane_redirect_rules
SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000
WHERE revoked_at IS NULL AND NOT EXISTS (
  SELECT 1 FROM oa_operators o, vane_sites s
  WHERE o.id=vane_redirect_rules.approved_by AND o.role='owner' AND o.status='active'
    AND s.id=vane_redirect_rules.site_id AND s.origin=vane_redirect_rules.site_origin
);

CREATE TRIGGER vane_redirect_revoke_on_owner_loss
AFTER UPDATE OF role,status ON oa_operators
WHEN OLD.role='owner' AND OLD.status='active' AND (NEW.role<>'owner' OR NEW.status<>'active')
BEGIN
  UPDATE vane_redirect_rules SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000
  WHERE approved_by=OLD.id AND revoked_at IS NULL;
END;

CREATE TRIGGER vane_redirect_revoke_on_origin_change
AFTER UPDATE OF origin ON vane_sites
WHEN OLD.origin<>NEW.origin
BEGIN
  UPDATE vane_redirect_rules SET revoked_at=CAST(strftime('%s','now') AS INTEGER)*1000
  WHERE site_id=OLD.id AND revoked_at IS NULL;
END;
