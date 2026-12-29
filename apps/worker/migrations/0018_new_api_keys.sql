-- API keys begin with cc_sk_ now. The code after it is the one that they had with cg_, so all of them end here and new ones are made.
UPDATE invitations SET revoked = 1 WHERE json_extract(payload, '$.kind') = 'key';
