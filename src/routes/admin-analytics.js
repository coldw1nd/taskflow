const express = require('express');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/require-role');
const { db } = require('../db');

const router = express.Router();

router.get('/analytics', auth, requireRole('manager', 'admin'), (req, res) => {
  const now = Date.now();
  const since24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const since30d = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const uniqueActors = (since) => Number(db.prepare(
    'SELECT COUNT(DISTINCT actor_hash) AS total FROM product_events WHERE created_at >= ?'
  ).get(since).total);
  const events = db.prepare(`
    SELECT event_name, COUNT(*) AS total
    FROM product_events WHERE created_at >= ?
    GROUP BY event_name ORDER BY event_name
  `).all(since30d);
  const funnel = db.prepare(`
    SELECT event_name, COUNT(DISTINCT actor_hash) AS users
    FROM product_events
    WHERE created_at >= ? AND event_name IN ('app_opened', 'task_created', 'task_completed')
    GROUP BY event_name
  `).all(since30d);
  const feedback = db.prepare(`
    SELECT category, COUNT(*) AS total
    FROM product_feedback WHERE created_at >= ?
    GROUP BY category ORDER BY category
  `).all(since30d);
  res.json({
    period_days: 30,
    dau: uniqueActors(since24h),
    wau: uniqueActors(since7d),
    mau: uniqueActors(since30d),
    events,
    funnel,
    feedback
  });
});

router.get('/feedback', auth, requireRole('manager', 'admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT f.id, f.category, f.rating, f.message, f.status, f.created_at
    FROM product_feedback AS f
    ORDER BY CASE f.status WHEN 'new' THEN 0 WHEN 'reviewing' THEN 1 ELSE 2 END, f.created_at DESC
    LIMIT 100
  `).all();
  res.json(rows);
});

module.exports = router;
