-- Friends after the Instagram-style changes: a display name and a language on the profile, and no
-- friend_code_uses (codes no longer count uses).

ALTER TABLE friend_profiles ADD COLUMN display_name TEXT;
ALTER TABLE friend_profiles ADD COLUMN lang TEXT;

DROP TABLE IF EXISTS friend_code_uses;
