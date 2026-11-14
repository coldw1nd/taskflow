const express = require('express');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/require-role');
const { db } = require('../db');

const router = express.Router();

router.get('/summary', auth, requireRole('manager', 'admin'), (req, res) => {
  const summary = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users_count,
      (SELECT COUNT(*) FROM tasks) AS tasks_count,
      (SELECT COUNT(*) FROM tasks WHERE status = 'active') AS active_tasks_count,
      (SELECT COUNT(*) FROM security_reports WHERE status = 'new') AS new_security_reports_count
  `).get();
  res.json(summary);
});

module.exports = router;
