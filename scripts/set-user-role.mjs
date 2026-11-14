import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('dotenv').config();
const { db } = require('../src/db');

try {
  const [email, role] = process.argv.slice(2);
  if (!email || !['user', 'manager', 'admin'].includes(role)) {
    throw new Error('Использование: npm run user:role -- user@example.com admin|manager|user');
  }
  const user = db.prepare('SELECT id, email, role FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!user) {
    throw new Error(`Пользователь не найден: ${email}`);
  }
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, user.id);
  db.prepare(`
    INSERT INTO audit_logs(user_id, action, entity_type, entity_id, created_at, details_json)
    VALUES (NULL, 'user.role_bootstrapped', 'user', ?, ?, ?)
  `).run(user.id, new Date().toISOString(), JSON.stringify({ email: user.email, role }));
  console.log(`Роль пользователя ${user.email} изменена: ${user.role} -> ${role}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
