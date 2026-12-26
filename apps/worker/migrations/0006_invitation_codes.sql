-- The id of an invitation is now a code that people can type, XXXX-XXXX-XXXX. Older links no longer open.
DELETE FROM invitations WHERE id NOT GLOB '????-????-????';
