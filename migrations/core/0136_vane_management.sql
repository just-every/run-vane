-- Installation authority stays outside history archives (vane_security_*).
-- No existing grant opts in. An agent manages at most one site at a time.
CREATE TABLE vane_security_management (
  agent TEXT PRIMARY KEY, sponsor TEXT NOT NULL, owner TEXT NOT NULL,
  site_id TEXT NOT NULL, revision TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
  goals INTEGER NOT NULL CHECK(goals IN (0,1)), funnels INTEGER NOT NULL CHECK(funnels IN (0,1)),
  CHECK(goals OR funnels)
);

-- Keep a disabled revision so a stale Team form cannot recreate authority.
-- These fences also operate during a retained Worker rollback.
CREATE TRIGGER vane_management_regrant AFTER UPDATE ON vane_grants BEGIN
  UPDATE vane_security_management SET active=0 WHERE sponsor=OLD.operator_id;
END;
CREATE TRIGGER vane_management_remove AFTER DELETE ON vane_grants BEGIN
  UPDATE vane_security_management SET active=0 WHERE sponsor=OLD.operator_id;
END;
CREATE TRIGGER vane_management_client AFTER INSERT ON vane_agency_members BEGIN
  UPDATE vane_security_management SET active=0 WHERE sponsor=NEW.operator_id;
END;
CREATE TRIGGER vane_management_operator AFTER UPDATE OF status,role ON oa_operators
WHEN OLD.status<>NEW.status OR OLD.role<>NEW.role BEGIN
  UPDATE vane_security_management SET active=0 WHERE sponsor=OLD.id OR owner=OLD.id;
END;
CREATE TRIGGER vane_management_origin AFTER UPDATE OF origin ON vane_sites WHEN OLD.origin<>NEW.origin BEGIN
  UPDATE vane_security_management SET active=0 WHERE site_id=OLD.id;
END;
CREATE TRIGGER vane_management_erasure AFTER INSERT ON vane_deletions
WHEN NEW.reason IN ('owner-erasure','site-deletion') BEGIN
  UPDATE vane_security_management SET active=0 WHERE site_id=NEW.site_id;
END;
CREATE TRIGGER vane_management_agent AFTER UPDATE OF revoked,sponsor ON agent_door_agents
WHEN NEW.revoked=1 OR OLD.sponsor<>NEW.sponsor BEGIN
  DELETE FROM vane_security_management WHERE agent=OLD.id;
END;
CREATE TRIGGER vane_management_stop AFTER UPDATE OF stopped ON bs_settings WHEN NEW.stopped=1 BEGIN
  UPDATE vane_security_management SET active=0;
END;
-- Business replaces the roster as a unit, including inactive bindings for
-- teammates who left. Rejoining must not restore the former delegation.
CREATE TRIGGER vane_management_roster AFTER INSERT ON bs_team WHEN NEW.state<>'active' BEGIN
  UPDATE vane_security_management SET active=0 WHERE sponsor=NEW.operator_id;
END;
