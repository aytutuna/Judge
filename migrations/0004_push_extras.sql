-- Push extras: the failed and accepted kinds, a push and an email switch per event, the badge switch and
-- the unseen counter. push_outbox is rebuilt because its kind check cannot be altered.

ALTER TABLE push_settings ADD COLUMN failed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN accepted INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_answered INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_verdict INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_failed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_friend_request INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_accepted INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN email_friend_case INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_settings ADD COLUMN badge INTEGER NOT NULL DEFAULT 1;

CREATE TABLE push_badge (
  user_id    TEXT PRIMARY KEY,
  unseen     INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

ALTER TABLE push_outbox RENAME TO push_outbox_old;
CREATE TABLE push_outbox (
  id           TEXT PRIMARY KEY,
  device_id    TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('answered','verdict','failed','friend_request','accepted','friend_case')),
  ref          TEXT NOT NULL,
  actor_id     TEXT,
  status       TEXT NOT NULL CHECK (status IN ('pending','sending','sent','dropped','failed')),
  reason       TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  next_at      TEXT NOT NULL,
  locked_until TEXT,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  done_at      TEXT,
  UNIQUE (device_id, kind, ref)
);
INSERT INTO push_outbox SELECT id, device_id, user_id, kind, ref, actor_id, status, reason, attempts, next_at, locked_until, expires_at, created_at, done_at FROM push_outbox_old;
DROP TABLE push_outbox_old;
CREATE INDEX push_outbox_due ON push_outbox (next_at) WHERE status IN ('pending','sending');
CREATE INDEX push_outbox_done ON push_outbox (done_at) WHERE done_at IS NOT NULL;
