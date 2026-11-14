import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { db } = require('../src/db');
const { writeAuditLog } = require('../src/utils/audit');
const email = (process.argv[2] || '').trim().toLowerCase();

try {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Использование: npm run user:reset-password -- user@example.com');
  }
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(email);
  if (!user) {
    throw new Error('Пользователь с таким email не найден.');
  }

  const temporaryPassword = `${crypto.randomBytes(12).toString('base64url')}A9!`;
  const passwordHash = await bcrypt.hash(temporaryPassword, 12);
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, user.id);
    db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, user.id);
    writeAuditLog({
      userId: user.id,
      action: 'auth.password_reset_by_operator',
      entityType: 'user',
      entityId: user.id
    });
  })();

  console.log(`Для ${user.email} создан временный пароль: ${temporaryPassword}`);
  console.log('Передайте его владельцу по защищённому каналу. Все прежние сеансы отозваны. После входа пользователь должен сменить пароль.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
