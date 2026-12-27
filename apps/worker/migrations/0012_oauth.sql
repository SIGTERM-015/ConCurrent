-- Programs that registered themselves to ask people for access. Those that publish their own metadata are not here.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  redirectUris TEXT NOT NULL CHECK (json_valid(redirectUris)),
  -- Null for one that cannot keep a secret.
  secretHash TEXT,
  -- Whether anybody ever authorised it. The rest are forgotten after a while.
  used INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL
);
-- What a person authorised, once per program. `modes` is what it asked for, which its grants never go beyond.
CREATE TABLE oauth_authorizations (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clientId TEXT NOT NULL,
  name TEXT NOT NULL,
  returnsTo TEXT NOT NULL,
  modes TEXT NOT NULL CHECK (json_valid(modes)),
  createdAt INTEGER NOT NULL,
  UNIQUE (userId, clientId),
  UNIQUE (id, userId)
);
CREATE TABLE oauth_grants (
  authorizationId TEXT NOT NULL,
  userId TEXT NOT NULL,
  spaceId TEXT NOT NULL,
  deviceId TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (json_valid(policy)),
  PRIMARY KEY (authorizationId, deviceId),
  FOREIGN KEY (authorizationId, userId) REFERENCES oauth_authorizations(id, userId) ON DELETE CASCADE,
  FOREIGN KEY (spaceId, userId) REFERENCES members(spaceId, userId) ON DELETE CASCADE,
  FOREIGN KEY (spaceId, deviceId) REFERENCES devices(spaceId, id) ON DELETE CASCADE
);
CREATE INDEX oauth_grants_device ON oauth_grants(spaceId, deviceId);
CREATE INDEX oauth_grants_member ON oauth_grants(spaceId, userId);
CREATE TABLE oauth_codes (
  hash TEXT PRIMARY KEY NOT NULL,
  authorizationId TEXT NOT NULL REFERENCES oauth_authorizations(id) ON DELETE CASCADE,
  redirectUri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX oauth_codes_authorization ON oauth_codes(authorizationId);
-- One row per place the program is connected from, with the hashes of its two current tokens. Its id is the hash of
-- the part that every refresh token of the row shares, so an old one is recognised without keeping them all.
CREATE TABLE oauth_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  authorizationId TEXT NOT NULL REFERENCES oauth_authorizations(id) ON DELETE CASCADE,
  accessHash TEXT NOT NULL UNIQUE,
  accessExpiresAt INTEGER NOT NULL,
  refreshHash TEXT NOT NULL,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX oauth_tokens_authorization ON oauth_tokens(authorizationId);
