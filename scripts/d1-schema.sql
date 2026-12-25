-- LikeGirl content store: one row per section, value is the raw JSON for that section.
CREATE TABLE IF NOT EXISTS content (
  section TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Seed the 13 canonical sections with empty structures. Old test data is intentionally NOT migrated.
INSERT OR IGNORE INTO content (section, value, updated_at) VALUES
  ('site', '{}', datetime('now')),
  ('location', '{}', datetime('now')),
  ('status', '[]', datetime('now')),
  ('moments', '[]', datetime('now')),
  ('albums', '[]', datetime('now')),
  ('photos', '[]', datetime('now')),
  ('messages', '[]', datetime('now')),
  ('events', '[]', datetime('now')),
  ('milestones', '[]', datetime('now')),
  ('commentSettings', '{}', datetime('now')),
  ('chat', '{}', datetime('now')),
  ('timeline', '[]', datetime('now')),
  ('articles', '[]', datetime('now')),
  ('loveDays', '[]', datetime('now'));

INSERT OR IGNORE INTO content_meta (key, value) VALUES ('index', '{"version":1}');
