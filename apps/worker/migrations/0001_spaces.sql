CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL
);
CREATE TABLE spaces (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  ownerId TEXT NOT NULL REFERENCES users(id)
);
CREATE TABLE members (
  spaceId TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES users(id),
  name TEXT,
  PRIMARY KEY (spaceId, userId)
);
CREATE TABLE devices (
  id TEXT PRIMARY KEY NOT NULL,
  spaceId TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pishock', 'openshock')),
  UNIQUE (spaceId, id)
);
CREATE TABLE grants (
  spaceId TEXT NOT NULL,
  deviceId TEXT NOT NULL,
  userId TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (json_valid(policy)),
  PRIMARY KEY (deviceId, userId),
  FOREIGN KEY (spaceId, userId) REFERENCES members(spaceId,userId) ON DELETE CASCADE,
  FOREIGN KEY (spaceId, deviceId) REFERENCES devices(spaceId,id) ON DELETE CASCADE
);
CREATE TABLE invitations (
  id TEXT PRIMARY KEY NOT NULL,
  spaceId TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  revoked INTEGER NOT NULL DEFAULT 0,
  accepted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  spaceId TEXT NOT NULL,
  deviceId TEXT NOT NULL,
  actor TEXT NOT NULL,
  command TEXT NOT NULL,
  outcome TEXT NOT NULL
);
CREATE INDEX audit_device ON audit_log(deviceId, id);
CREATE INDEX member_spaces ON members(userId, spaceId);
CREATE INDEX space_invitations ON invitations(spaceId);
