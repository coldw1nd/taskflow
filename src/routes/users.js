const express = require('express');
const { z } = require('zod');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/require-role');
const asyncHandler = require('../utils/async-handler');
const { ApiError } = require('../utils/errors');
const { db } = require('../db');
const { writeAuditLog } = require('../utils/audit');

const router = express.Router();
const roleSchema = z.object({ role: z.enum(['user', 'manager', 'admin']) }).strict();

router.patch('/:id/role', auth, requireRole('admin'), asyncHandler(async (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid user id');
  }
  const { role } = roleSchema.parse(req.body);
  const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(userId);
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  }

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
  writeAuditLog({
    userId: req.user.id,
    action: 'user.role_changed',
    entityType: 'user',
    entityId: userId,
    details: { previousRole: user.role, newRole: role }
  });
  res.json({ id: userId, email: user.email, role });
}));

module.exports = router;
