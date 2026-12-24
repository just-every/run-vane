-- Somebody whose lost authenticator was reset sets up a new one before anything else opens. The row ends with that.
CREATE TABLE vane_second_step_resets (
 operator_id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
 reset_id TEXT NOT NULL,
 reset_at INTEGER NOT NULL,
 reset_by TEXT NOT NULL
);
-- Sessions opened by a link that `rer signin` made with the credentials that deployed this installation. An owner key and
-- an Open from the Business end in the same kind of session and are not in here.
CREATE TABLE vane_security_deployment_sessions (
 session_id TEXT PRIMARY KEY,
 opened_at INTEGER NOT NULL
);
