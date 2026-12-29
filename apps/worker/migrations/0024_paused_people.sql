-- Whether the owner holds this person back on every device. Their permissions stay as they are, with the pauses of single devices.
ALTER TABLE members ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
