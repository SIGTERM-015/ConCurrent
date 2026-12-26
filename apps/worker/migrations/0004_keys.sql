-- Revocable per-device keys for home-screen widgets. A key can read its device's state, stop it, and
-- optionally send one fixed one-shot bound at creation time. It stops working as soon as its creator
-- loses access to the device. Only a SHA-256 hash of the secret is stored.
CREATE TABLE device_keys (
  id TEXT PRIMARY KEY NOT NULL,
  spaceId TEXT NOT NULL,
  deviceId TEXT NOT NULL,
  userId TEXT NOT NULL,
  name TEXT NOT NULL,
  shot TEXT CHECK (shot IS NULL OR json_valid(shot)),
  secretHash TEXT NOT NULL UNIQUE,
  createdAt INTEGER NOT NULL,
  FOREIGN KEY (spaceId, deviceId) REFERENCES devices(spaceId, id) ON DELETE CASCADE,
  FOREIGN KEY (spaceId, userId) REFERENCES members(spaceId, userId) ON DELETE CASCADE
);
CREATE INDEX device_keys_device ON device_keys(deviceId);
CREATE INDEX device_keys_creator ON device_keys(deviceId, userId);
