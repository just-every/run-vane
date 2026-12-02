-- Publication on this installation's Lobby is separate from portable site history.
CREATE TABLE vane_first_run_lobby (
  site_id TEXT PRIMARY KEY NOT NULL REFERENCES vane_sites(id) ON DELETE CASCADE,
  website TEXT NOT NULL
);
