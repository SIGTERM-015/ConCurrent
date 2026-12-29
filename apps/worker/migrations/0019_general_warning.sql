-- The vibration that a person wants before the shocks of everyone else, on all of their devices. Null is none.
ALTER TABLE users ADD COLUMN warn INTEGER;
-- 0 for a device that follows the one of its owner: its `warn` is a copy, written together with it. Those that had one keep it.
ALTER TABLE devices ADD COLUMN ownWarn INTEGER NOT NULL DEFAULT 0;
UPDATE devices SET ownWarn = 1 WHERE warn IS NOT NULL;
