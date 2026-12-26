-- An invitation for a member is a link that the first person to accept it keeps. It used to name a Clerk user
-- ID, which nobody can know beforehand.
DELETE FROM invitations WHERE json_extract(payload, '$.kind') = 'identified';
ALTER TABLE invitations ADD COLUMN acceptedBy TEXT;
