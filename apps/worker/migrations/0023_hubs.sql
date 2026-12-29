-- A hub with OpenShock that has this server as its own. It is a connection without an account: there is nothing in `ciphertext`,
-- and the hub brings a token, of which only the hash is kept.
ALTER TABLE connections ADD COLUMN tokenHash TEXT;
CREATE UNIQUE INDEX hub_tokens ON connections(tokenHash) WHERE tokenHash IS NOT NULL;
