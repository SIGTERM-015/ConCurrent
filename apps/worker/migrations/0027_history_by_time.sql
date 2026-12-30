-- For the daily clean-up, which looks for what is older than a month.
CREATE INDEX audit_at ON audit_log(at);
