-- Whether the owner is wearing the device. While they are not, nobody can send anything, not even them.
ALTER TABLE devices ADD COLUMN worn INTEGER NOT NULL DEFAULT 1;
-- When a pause ends by itself, in epoch milliseconds. Null is until the owner ends it.
ALTER TABLE devices ADD COLUMN pausedUntil INTEGER;
