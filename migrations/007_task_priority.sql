ALTER TABLE tasks
ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium'
CHECK(priority IN ('low', 'medium', 'high'));

CREATE INDEX IF NOT EXISTS idx_tasks_user_priority_created
ON tasks(
  user_id,
  CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
  created_at DESC,
  id DESC
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_deadline
ON tasks(
  user_id,
  CASE WHEN deadline IS NULL THEN 1 ELSE 0 END,
  deadline,
  created_at DESC,
  id DESC
);
