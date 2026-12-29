-- Whether a program asked for the MCP server when a person authorised it. Nobody knows it of the ones from before, which say so when they ask again.
ALTER TABLE oauth_authorizations ADD COLUMN mcp INTEGER NOT NULL DEFAULT 0;
