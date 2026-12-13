-- Store compressed dish photos directly in D1 (5 GB free tier, no R2 billing setup needed)

CREATE TABLE IF NOT EXISTS dish_photos (
  dish_id TEXT PRIMARY KEY REFERENCES dishes(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL,
  data BLOB NOT NULL
);
