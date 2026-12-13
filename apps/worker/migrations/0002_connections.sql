CREATE TABLE connections (
  id TEXT PRIMARY KEY NOT NULL,
  spaceId TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pishock', 'openshock')),
  label TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  UNIQUE (spaceId, kind, id)
);
CREATE UNIQUE INDEX device_kind ON devices(spaceId, kind, id);
CREATE TABLE device_connections (
  deviceId TEXT PRIMARY KEY NOT NULL,
  connectionId TEXT NOT NULL,
  spaceId TEXT NOT NULL,
  kind TEXT NOT NULL,
  remoteCiphertext TEXT NOT NULL,
  FOREIGN KEY (spaceId, kind, deviceId) REFERENCES devices(spaceId, kind, id) ON DELETE CASCADE,
  FOREIGN KEY (spaceId, kind, connectionId) REFERENCES connections(spaceId, kind, id) ON DELETE CASCADE
);
CREATE INDEX linked_devices ON device_connections(connectionId);
