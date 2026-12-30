-- The code of an invitation is all that it takes to use a link or a key, so it is no longer the id of its row. That is an HMAC of the
-- code, which only the Worker can compute, and `sealed` has the code for its owner to copy. It is null in one from before, whose id
-- is still the code. docs/developers/architecture.md says what a copy of the database gives.
ALTER TABLE invitations ADD COLUMN sealed TEXT;
-- When one from before last went a step on to its new id, and null once it is done. A later release writes it. It is here already so
-- that that release needs no migration.
ALTER TABLE invitations ADD COLUMN stepAt INTEGER;
