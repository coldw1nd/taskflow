CREATE TABLE IF NOT EXISTS product_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_name TEXT NOT NULL CHECK(event_name IN (
    'app_opened', 'task_created', 'task_completed', 'tag_created', 'task_filter_used'
  )),
  actor_hash TEXT NOT NULL CHECK(length(actor_hash) = 64),
  properties_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_product_events_created
  ON product_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_events_actor_created
  ON product_events(actor_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_events_name_created
  ON product_events(event_name, created_at DESC);

CREATE TABLE IF NOT EXISTS product_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('feature_request', 'improvement', 'complaint', 'support')),
  rating INTEGER CHECK(rating IS NULL OR rating BETWEEN 1 AND 5),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 10 AND 2000),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'reviewing', 'resolved')),
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_product_feedback_status_created
  ON product_feedback(status, created_at DESC);
