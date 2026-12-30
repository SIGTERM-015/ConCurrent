-- When a token that no hub came with ends. Those that are waiting now have a day more. It is null in one that the Worker of before
-- writes after this, which is good until the first daily clean-up of the new one gives it a day too.
-- Old Worker: it never reads this column nor needs it to write, so to it a token that waits has no end, as until now.
ALTER TABLE hub_new_tokens ADD COLUMN expiresAt INTEGER;
UPDATE hub_new_tokens SET expiresAt = (CAST(strftime('%s', 'now') AS INTEGER) + 86400) * 1000;
