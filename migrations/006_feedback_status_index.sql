CREATE INDEX IF NOT EXISTS idx_product_feedback_user_created
  ON product_feedback(user_id, created_at DESC);
