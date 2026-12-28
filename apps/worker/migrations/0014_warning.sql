-- The vibration the owner wants before the shocks of everyone else, at most once every this many seconds. 0 is before
-- every shock, and null is none. What they want of one person is in the grant of that person.
ALTER TABLE devices ADD COLUMN warn INTEGER;
