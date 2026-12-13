-- Allow unrated dishes (e.g., photo-only notes imported from Apple Notes)
PRAGMA foreign_keys = OFF;

CREATE TABLE dishes_new (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rating INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
  notes TEXT,
  photo_key TEXT,
  photo_mime TEXT,
  logged_by TEXT,
  eaten_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO dishes_new (
  id, restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, eaten_at, created_at, updated_at
)
SELECT
  id, restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, eaten_at, created_at, updated_at
FROM dishes;

DROP TABLE dishes;
ALTER TABLE dishes_new RENAME TO dishes;

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant_id ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_rating ON dishes(rating DESC);
CREATE INDEX IF NOT EXISTS idx_dishes_eaten_at ON dishes(eaten_at DESC);

PRAGMA foreign_keys = ON;
