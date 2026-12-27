-- A key for the notification that a phone shows while the device is worn, and where to tell that phone of changes.
ALTER TABLE device_keys ADD COLUMN notice INTEGER NOT NULL DEFAULT 0;
ALTER TABLE device_keys ADD COLUMN push TEXT;
-- The key pair this server signs its pushes with. It is made on first use, and the private half is sealed.
CREATE TABLE push_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  publicKey TEXT NOT NULL,
  privateKey TEXT NOT NULL
);
