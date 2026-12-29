-- The widgets of the Android app say that they are. The names of those from before were written by the page.
ALTER TABLE device_keys ADD COLUMN widget INTEGER NOT NULL DEFAULT 0;
UPDATE device_keys SET widget = 1 WHERE name LIKE 'Widget · %';
-- When a widget or a notification last used its key, to the day. The ones that a phone left behind end by themselves, and those from
-- before have as long as if they had been used now.
ALTER TABLE device_keys ADD COLUMN usedAt INTEGER;
UPDATE device_keys SET usedAt = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE widget = 1 OR notice = 1;
