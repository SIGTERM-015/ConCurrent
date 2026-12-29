-- The hashes of the tokens that a hub was given since the one in `connections`, and has not come with. The one before is good until
-- it comes with another, so that a hub whose set-up somebody leaves in the middle still has its server.
CREATE TABLE hub_new_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connectionId TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  hash TEXT NOT NULL UNIQUE
);
CREATE INDEX hub_new_tokens_of ON hub_new_tokens(connectionId, id);
