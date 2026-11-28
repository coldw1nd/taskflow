const express = require('express');
const { z } = require('zod');
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/async-handler');
const { db } = require('../db');
const { createRateLimiter } = require('../middleware/rate-limit');

const router = express.Router();
const feedbackRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many feedback messages. Try again later.'
});
const feedbackSchema = z.object({
  category: z.enum(['feature_request', 'improvement', 'complaint', 'support']),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  message: z.string().trim().min(10).max(2000)
}).strict();

router.post('/', auth, feedbackRateLimiter, asyncHandler(async (req, res) => {
  const input = feedbackSchema.parse(req.body);
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO product_feedback(user_id, category, rating, message, status, created_at)
    VALUES (?, ?, ?, ?, 'new', ?)
  `).run(req.user.id, input.category, input.rating ?? null, input.message, createdAt);
  res.status(201).json({ id: Number(result.lastInsertRowid), status: 'new', created_at: createdAt });
}));

module.exports = router;
