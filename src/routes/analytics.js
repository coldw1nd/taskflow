const express = require('express');
const { createHmac } = require('crypto');
const { z } = require('zod');
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/async-handler');
const { db } = require('../db');
const config = require('../config');

const router = express.Router();
const eventSchema = z.object({
  event: z.enum(['app_opened', 'task_created', 'task_completed', 'tag_created', 'task_filter_used']),
  consent: z.literal(true),
  filter: z.enum(['all', 'active', 'completed', 'tag', 'search']).optional()
}).strict();

function actorHash(userId) {
  return createHmac('sha256', config.analyticsHashSecret)
    .update(String(userId))
    .digest('hex');
}

router.post('/events', auth, asyncHandler(async (req, res) => {
  const input = eventSchema.parse(req.body);
  const properties = input.event === 'task_filter_used' ? { filter: input.filter || 'all' } : null;
  db.prepare(`
    INSERT INTO product_events(event_name, actor_hash, properties_json, created_at)
    VALUES (?, ?, ?, ?)
  `).run(input.event, actorHash(req.user.id), properties ? JSON.stringify(properties) : null, new Date().toISOString());
  res.status(202).json({ accepted: true });
}));

module.exports = { router, actorHash };
