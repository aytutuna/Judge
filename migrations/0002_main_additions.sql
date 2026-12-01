-- Everything main gained after 0001: the Stripe, Friends, push, reports, blocks, parent consent and
-- Apple hand-off tables, the columns added to existing tables, and verdict_jobs.private_id with its backfill.
-- test/d1-schema.test.ts checks 0001 and this file together against what the ensure code makes.

CREATE TABLE apple_handoffs (
  code_hash  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  challenge  TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE case_deliveries (
    id         TEXT PRIMARY KEY,
    case_id    TEXT NOT NULL,
    from_id    TEXT NOT NULL,
    to_id      TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('pending','declined','withdrawn')),
    hidden     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    UNIQUE (case_id, to_id)
  );

CREATE TABLE friend_code_uses (
    code_id    TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (code_id, user_id)
  );

CREATE TABLE friend_codes (
    id         TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL,
    hash       TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    max_uses   INTEGER NOT NULL,
    uses       INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  );

CREATE TABLE friend_leaves (
    user_id TEXT PRIMARY KEY,
    left_at TEXT NOT NULL
  );

CREATE TABLE friend_profiles (
    user_id             TEXT PRIMARY KEY,
    username            TEXT NOT NULL,
    username_key        TEXT NOT NULL,
    key_version         INTEGER NOT NULL,
    report_key          TEXT NOT NULL,
    username_changed_at TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
  );

CREATE TABLE friend_requests (
    id         TEXT PRIMARY KEY,
    from_id    TEXT NOT NULL,
    to_id      TEXT NOT NULL,
    via        TEXT NOT NULL CHECK (via IN ('search','code')),
    status     TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled')),
    hidden     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    decided_at TEXT
  );

CREATE TABLE friend_username_holds (
    username_key TEXT PRIMARY KEY,
    user_id      TEXT,
    until        TEXT
  );

CREATE TABLE friendships (
    id         TEXT PRIMARY KEY,
    user_lo    TEXT NOT NULL,
    user_hi    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_lo, user_hi)
  );

CREATE TABLE parent_consent (
    id                TEXT PRIMARY KEY,
    user_id           TEXT NOT NULL UNIQUE,
    status            TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'revoked')),
    parent_email_hash TEXT,
    parent_email_enc  TEXT,
    token_hash        TEXT,
    withdraw_hash     TEXT,
    lang              TEXT,
    created_at        TEXT NOT NULL,
    waiting_since     TEXT,
    requested_at      TEXT,
    expires_at        TEXT,
    resend_count      INTEGER NOT NULL DEFAULT 0,
    change_count      INTEGER NOT NULL DEFAULT 0,
    decided_at        TEXT,
    policy_version    TEXT,
    wording_key       TEXT,
    country           TEXT,
    user_deleted_at   TEXT
  );

CREATE TABLE push_devices (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    platform    TEXT NOT NULL CHECK (platform IN ('ios','android')),
    apns_host   TEXT NOT NULL DEFAULT 'production' CHECK (apns_host IN ('production','sandbox')),
    token       TEXT NOT NULL,
    device_id   TEXT NOT NULL,
    session_id  TEXT,
    app_version TEXT,
    locale      TEXT NOT NULL,
    failures    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    last_ok_at  TEXT,
    UNIQUE (platform, token)
  );

CREATE TABLE push_outbox (
    id           TEXT PRIMARY KEY,
    device_id    TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('answered','verdict','friend_request','friend_case')),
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

CREATE TABLE push_settings (
    user_id        TEXT PRIMARY KEY,
    answered       INTEGER NOT NULL DEFAULT 1,
    verdict        INTEGER NOT NULL DEFAULT 1,
    friend_request INTEGER NOT NULL DEFAULT 1,
    friend_case    INTEGER NOT NULL DEFAULT 1,
    updated_at     TEXT NOT NULL
  );

CREATE TABLE push_state (
    name      TEXT PRIMARY KEY,
    value     TEXT NOT NULL,
    issued_at TEXT NOT NULL
  );

CREATE TABLE reports (
    id           TEXT PRIMARY KEY,
    reporter_id  TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('verdict','side','person')),
    verdict_id   TEXT,
    case_id      TEXT,
    party        TEXT,
    target_key   TEXT NOT NULL,
    reason       TEXT NOT NULL,
    note         TEXT,
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    resolution   TEXT,
    created_at   TEXT NOT NULL,
    emailed_at   TEXT,
    resolved_at  TEXT,
    reported_user_id TEXT,
    UNIQUE (reporter_id, target_key)
  );

CREATE TABLE stripe_customers (
    user_id      TEXT NOT NULL,
    livemode     INTEGER NOT NULL,
    customer_id  TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (user_id, livemode)
  );

CREATE TABLE stripe_events (
    event_id    TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL
  );

CREATE TABLE stripe_pending_cancels (
    customer_id  TEXT PRIMARY KEY,
    created_at   TEXT NOT NULL
  );

CREATE TABLE stripe_plan_claims (
    user_id     TEXT PRIMARY KEY,
    sub_id      TEXT NOT NULL,
    created_at  TEXT NOT NULL
  );

CREATE TABLE user_blocks (
    id          TEXT PRIMARY KEY,
    blocker_id  TEXT NOT NULL,
    blocked_id  TEXT NOT NULL,
    source      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    label       TEXT,
    friend_id   TEXT,
    UNIQUE (blocker_id, source, blocked_id)
  );

ALTER TABLE case_appeals ADD COLUMN error_reason TEXT CHECK (error_reason IN ('support'));

ALTER TABLE verdict_jobs ADD COLUMN error_reason TEXT CHECK (error_reason IN ('support'));

ALTER TABLE verdict_jobs ADD COLUMN private_id TEXT;

UPDATE verdict_jobs SET private_id = lower(hex(randomblob(16))) WHERE private_id IS NULL AND owner_user_id IS NOT NULL;

ALTER TABLE "user" ADD COLUMN "age_country" text;

ALTER TABLE "user" ADD COLUMN "age_quebec" text;

ALTER TABLE "user" ADD COLUMN "age_region_lifted_at" date;

ALTER TABLE "user" ADD COLUMN "age_parent" text;

CREATE INDEX case_deliveries_from ON case_deliveries (from_id, case_id);

CREATE INDEX case_deliveries_to ON case_deliveries (to_id, status);

CREATE UNIQUE INDEX friend_codes_hash ON friend_codes (hash);

CREATE UNIQUE INDEX friend_codes_live ON friend_codes (owner_id) WHERE revoked_at IS NULL;

CREATE INDEX friend_holds_until ON friend_username_holds (until);

CREATE UNIQUE INDEX friend_profiles_key ON friend_profiles (username_key);

CREATE INDEX friend_requests_from ON friend_requests (from_id, status);

CREATE UNIQUE INDEX friend_requests_live ON friend_requests (from_id, to_id) WHERE status IN ('pending','declined');

CREATE INDEX friend_requests_to ON friend_requests (to_id, status);

CREATE INDEX friendships_hi ON friendships (user_hi);

CREATE INDEX parent_consent_email ON parent_consent (parent_email_hash);

CREATE INDEX parent_consent_token ON parent_consent (token_hash);

CREATE INDEX parent_consent_withdraw ON parent_consent (withdraw_hash);

CREATE INDEX push_devices_session ON push_devices (session_id) WHERE session_id IS NOT NULL;

CREATE INDEX push_devices_user ON push_devices (user_id);

CREATE INDEX push_outbox_done ON push_outbox (done_at) WHERE done_at IS NOT NULL;

CREATE INDEX push_outbox_due ON push_outbox (next_at) WHERE status IN ('pending','sending');

CREATE INDEX reports_status ON reports (status, created_at);

CREATE INDEX reports_target ON reports (target_key);

CREATE INDEX user_blocks_blocked ON user_blocks (blocked_id);

CREATE INDEX user_blocks_pair ON user_blocks (blocker_id, blocked_id);

CREATE UNIQUE INDEX verdict_jobs_private ON verdict_jobs (private_id) WHERE private_id IS NOT NULL;
