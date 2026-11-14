const { db } = require('../db');

const taskColumns = `t.id, t.title, t.status, t.deadline, t.created_at,
  t.completed_at, t.user_id`;

function findById(taskId, userId) {
  const task = db.prepare(`
    SELECT id, title, status, deadline, created_at, completed_at, user_id
    FROM tasks WHERE id = ? AND user_id = ?
  `).get(taskId, userId);
  if (!task) {
    return null;
  }

  const tags = db.prepare(`
    SELECT tags.id, tags.name
    FROM tags
    JOIN task_tags ON task_tags.tag_id = tags.id
    WHERE task_tags.task_id = ? AND tags.user_id = ?
    ORDER BY tags.name
  `).all(taskId, userId);
  return { ...task, tags };
}

function listForUser({ userId, status, tagId, page, limit }) {
  const conditions = ['t.user_id = ?'];
  const params = [userId];
  if (status) {
    conditions.push('t.status = ?');
    params.push(status);
  }
  if (tagId) {
    conditions.push(`EXISTS (
      SELECT 1 FROM task_tags AS tt WHERE tt.task_id = t.id AND tt.tag_id = ?
    )`);
    params.push(tagId);
  }

  const whereSql = conditions.join(' AND ');
  const total = db.prepare(
    `SELECT COUNT(*) AS total FROM tasks AS t WHERE ${whereSql}`
  ).get(...params).total;

  const tasks = db.prepare(`
    SELECT ${taskColumns} FROM tasks AS t
    WHERE ${whereSql}
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, (page - 1) * limit);

  if (tasks.length === 0) {
    return { items: [], page, limit, total: Number(total) };
  }

  const taskIds = tasks.map((task) => task.id);
  const placeholders = taskIds.map(() => '?').join(',');
  const tagRows = db.prepare(`
    SELECT tt.task_id, tags.id, tags.name
    FROM task_tags AS tt
    JOIN tags ON tags.id = tt.tag_id
    WHERE tt.task_id IN (${placeholders}) AND tags.user_id = ?
    ORDER BY tags.name
  `).all(...taskIds, userId);

  const grouped = new Map(tasks.map((task) => [task.id, { ...task, tags: [] }]));
  for (const tag of tagRows) {
    grouped.get(tag.task_id).tags.push({ id: tag.id, name: tag.name });
  }

  return {
    items: tasks.map((task) => grouped.get(task.id)),
    page,
    limit,
    total: Number(total)
  };
}

module.exports = { findById, listForUser };
