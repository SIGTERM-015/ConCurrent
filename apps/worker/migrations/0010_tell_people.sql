-- Whom the owner tells when they put a device on.
ALTER TABLE grants ADD COLUMN told INTEGER NOT NULL DEFAULT 0;
-- The browsers and phones where a person takes notifications, with what encrypts a message for each.
CREATE TABLE pushes (
  endpoint TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('es', 'en'))
);
CREATE INDEX pushes_user ON pushes(userId);
