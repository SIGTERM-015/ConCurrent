-- The owner can pause a device for everyone else.
ALTER TABLE devices ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
