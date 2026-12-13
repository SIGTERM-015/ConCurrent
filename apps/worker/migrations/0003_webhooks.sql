-- An inbound webhook drives one device. It acts as a member of the space named `webhook:<id>`, so its grant lives
-- in `grants` like anyone else's and every command passes the same check. The signing secret is derived from the
-- `salt` and a Worker secret, so the database alone never holds it.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY NOT NULL,
  spaceId TEXT NOT NULL,
  deviceId TEXT NOT NULL,
  name TEXT NOT NULL,
  rules TEXT NOT NULL CHECK (json_valid(rules)),
  salt TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  FOREIGN KEY (spaceId, deviceId) REFERENCES devices(spaceId,id) ON DELETE CASCADE
);
CREATE INDEX device_webhooks ON webhooks(deviceId);
CREATE TABLE webhook_nonces (
  webhookId TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  expiresAt INTEGER NOT NULL,
  PRIMARY KEY (webhookId, nonce)
);
CREATE INDEX webhook_nonce_expiry ON webhook_nonces(expiresAt);
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window)
);
CREATE INDEX rate_limit_windows ON rate_limits(window);
CREATE TRIGGER webhook_member_cleanup AFTER DELETE ON webhooks
BEGIN
  DELETE FROM members WHERE spaceId = old.spaceId AND userId = 'webhook:' || old.id;
  DELETE FROM users WHERE id = 'webhook:' || old.id;
END;
