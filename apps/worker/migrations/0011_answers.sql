-- What each person answered when the owner chose to tell them: 1 yes, 0 no, null nothing yet.
ALTER TABLE grants ADD COLUMN takes INTEGER;
-- Whoever already takes notifications had said yes.
UPDATE grants SET takes=1 WHERE told=1 AND userId IN (SELECT userId FROM pushes);
