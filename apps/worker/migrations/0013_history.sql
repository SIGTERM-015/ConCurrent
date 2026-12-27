-- Who sent each command, as the owner knew them at that moment: whether it was the owner, a member, a public link
-- (guest) or an API key, their name, and the integration it came through. Null in what was written before this.
ALTER TABLE audit_log ADD COLUMN who TEXT;
ALTER TABLE audit_log ADD COLUMN name TEXT;
ALTER TABLE audit_log ADD COLUMN app TEXT;
-- What reached the device, which is what its owner sees as its history.
CREATE INDEX audit_uses ON audit_log(deviceId, id) WHERE who IS NOT NULL AND outcome IN ('sent', 'simulated');
