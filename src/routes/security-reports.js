const express = require('express');
const { z } = require('zod');
const auth = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const requireRole = require('../middleware/require-role');
const asyncHandler = require('../utils/async-handler');
const { db } = require('../db');
const { ApiError } = require('../utils/errors');
const { writeAuditLog } = require('../utils/audit');
const { createRateLimiter } = require('../middleware/rate-limit');

const securityReportRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many security reports. Try again later.'
});

const router = express.Router();
const reportSchema = z.object({
  email: z.union([z.string().trim().email().max(255), z.literal('')]).optional(),
  description: z.string().trim().min(20).max(5000)
}).strict();

router.post('/', securityReportRateLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const input = reportSchema.parse(req.body);
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO security_reports(reporter_email, description, created_at)
    VALUES (?, ?, ?)
  `).run(input.email || null, input.description, createdAt);
  res.status(201).json({ id: Number(result.lastInsertRowid), status: 'new', created_at: createdAt });
}));

router.get('/', auth, requireRole('admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT id, reporter_email, description, status, created_at, resolved_at
    FROM security_reports ORDER BY created_at DESC LIMIT 100
  `).all());
});

router.patch('/:id/status', auth, requireRole('admin'), asyncHandler(async (req, res) => {
  const reportId = Number(req.params.id);
  const input = z.object({ status: z.enum(['new', 'reviewing', 'resolved']) }).strict().parse(req.body);
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid report id');
  }
  const resolvedAt = input.status === 'resolved' ? new Date().toISOString() : null;
  const result = db.prepare(
    'UPDATE security_reports SET status = ?, resolved_at = ? WHERE id = ?'
  ).run(input.status, resolvedAt, reportId);
  if (!result.changes) {
    throw new ApiError(404, 'REPORT_NOT_FOUND', 'Security report not found');
  }
  writeAuditLog({
    userId: req.user.id,
    action: 'security_report.status_changed',
    entityType: 'security_report',
    entityId: reportId,
    details: { status: input.status }
  });
  res.json({ id: reportId, status: input.status, resolved_at: resolvedAt });
}));

module.exports = router;
