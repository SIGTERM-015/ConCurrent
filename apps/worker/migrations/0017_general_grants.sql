-- What a person may do in a space on every device that has no permission of its own. Null while the owner gave none.
ALTER TABLE members ADD COLUMN policy TEXT CHECK (policy IS NULL OR json_valid(policy));
-- 0 for a grant that follows the general one: its `policy` is a copy, written together with it. Those from before are their own.
ALTER TABLE grants ADD COLUMN own INTEGER NOT NULL DEFAULT 1;
-- For one that follows: whether the owner holds them back on this device alone. One of its own says so in its `policy`.
ALTER TABLE grants ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
