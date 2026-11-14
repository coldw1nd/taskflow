const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { db } = require('../db');
const config = require('../config');
const { ApiError } = require('../utils/errors');
const { writeAuditLog } = require('../utils/audit');

const dummyPasswordHash = bcrypt.hash('taskflow-invalid-password-placeholder', 12);

function toPublicUser(user) {
  return {
    id: Number(user.id),
    email: user.email,
    role: user.role || 'user',
    created_at: user.created_at
  };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signToken(user, type, jti, expiresIn) {
  return jwt.sign(
    { sub: Number(user.id), email: user.email, role: user.role, type },
    config.jwtSecret,
    { algorithm: 'HS256', jwtid: jti, expiresIn }
  );
}

function issueSession(user, sessionId = crypto.randomUUID(), expectedRefreshHash = null) {
  const accessJti = crypto.randomUUID();
  const refreshJti = crypto.randomUUID();
  const accessToken = signToken(user, 'access', accessJti, config.accessTokenTtl);
  const refreshToken = signToken(user, 'refresh', refreshJti, config.refreshTokenTtl);
  const refreshPayload = jwt.decode(refreshToken);
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  const expiresAt = new Date(refreshPayload.exp * 1000).toISOString();

  if (sessionId) {
    const existing = db.prepare('SELECT id FROM auth_sessions WHERE id = ?').get(sessionId);
    if (existing) {
      const update = expectedRefreshHash
        ? db.prepare(`
          UPDATE auth_sessions
          SET access_jti = ?, refresh_token_hash = ?, expires_at = ?, last_used_at = ?, revoked_at = NULL
          WHERE id = ? AND refresh_token_hash = ? AND revoked_at IS NULL
        `).run(accessJti, hashToken(refreshToken), expiresAt, now, sessionId, expectedRefreshHash)
        : db.prepare(`
          UPDATE auth_sessions
          SET access_jti = ?, refresh_token_hash = ?, expires_at = ?, last_used_at = ?, revoked_at = NULL
          WHERE id = ?
        `).run(accessJti, hashToken(refreshToken), expiresAt, now, sessionId);
      if (expectedRefreshHash && update.changes !== 1) {
        throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session was already rotated');
      }
    } else {
      db.prepare(`
        INSERT INTO auth_sessions(id, user_id, access_jti, refresh_token_hash, expires_at, created_at, last_used_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(sessionId, user.id, accessJti, hashToken(refreshToken), expiresAt, now, now);
    }
  }

  return { accessToken, refreshToken, csrfToken, user: toPublicUser(user), sessionId };
}

async function registerUser(email, password) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    throw new ApiError(409, 'EMAIL_EXISTS', 'User with this email already exists');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const createdAt = new Date().toISOString();
  try {
    const info = db.prepare(
      'INSERT INTO users(email, password_hash, created_at, role) VALUES (?, ?, ?, \'user\')'
    ).run(normalizedEmail, passwordHash, createdAt);

    writeAuditLog({
      userId: Number(info.lastInsertRowid), action: 'auth.registered',
      entityType: 'user', entityId: Number(info.lastInsertRowid)
    });

    return { id: Number(info.lastInsertRowid), email: normalizedEmail, role: 'user', created_at: createdAt };
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new ApiError(409, 'EMAIL_EXISTS', 'User with this email already exists');
    }
    throw error;
  }
}

async function authenticateUser(email, password) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = db.prepare('SELECT id, email, password_hash, role, created_at FROM users WHERE email = ?')
    .get(normalizedEmail);

  const passwordHash = user ? user.password_hash : await dummyPasswordHash;
  const passwordMatches = await bcrypt.compare(password, passwordHash);
  if (!user || !passwordMatches) {
    writeAuditLog({ action: 'auth.login_failed', entityType: 'auth', details: { email: normalizedEmail } });
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const tokens = issueSession(user);
  writeAuditLog({ userId: user.id, action: 'auth.login_succeeded', entityType: 'auth' });
  return tokens;
}

function refreshSession(refreshToken) {
  if (!refreshToken) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Refresh session is missing');
  }

  let payload;
  try {
    payload = jwt.verify(refreshToken, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (error) {
    throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session is invalid or expired');
  }

  if (payload.type !== 'refresh' || !payload.jti) {
    throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session is invalid or expired');
  }

  const session = db.prepare(`
    SELECT s.id AS session_id, s.user_id, u.id, u.email, u.role, u.created_at
    FROM auth_sessions AS s
    JOIN users AS u ON u.id = s.user_id
    WHERE s.refresh_token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
  `).get(hashToken(refreshToken), new Date().toISOString());

  if (!session || Number(session.user_id) !== Number(payload.sub)) {
    throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session was revoked or already rotated');
  }

  const tokens = issueSession(session, session.session_id, hashToken(refreshToken));
  writeAuditLog({ userId: session.user_id, action: 'auth.refresh_rotated', entityType: 'auth' });
  return tokens;
}

function revokeSession({ refreshToken, accessJti, userId }) {
  const now = new Date().toISOString();
  let result;
  if (refreshToken) {
    result = db.prepare(`
      UPDATE auth_sessions SET revoked_at = ?
      WHERE refresh_token_hash = ? AND revoked_at IS NULL
    `).run(now, hashToken(refreshToken));
  } else if (accessJti) {
    result = db.prepare(`
      UPDATE auth_sessions SET revoked_at = ?
      WHERE access_jti = ? AND user_id = ? AND revoked_at IS NULL
    `).run(now, accessJti, userId);
  }
  if (result?.changes) {
    writeAuditLog({ userId, action: 'auth.logout', entityType: 'auth' });
  }
  return Boolean(result?.changes);
}

async function changePassword(userId, currentPassword, newPassword) {
  const user = db.prepare('SELECT id, email, password_hash FROM users WHERE id = ?').get(userId);
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  }

  const matches = await bcrypt.compare(currentPassword, user.password_hash);
  if (!matches) {
    throw new ApiError(401, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
    db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, userId);
    writeAuditLog({ userId, action: 'auth.password_changed', entityType: 'user', entityId: userId });
  })();
}

function getCurrentUser(userId) {
  const user = db.prepare(
    'SELECT id, email, role, created_at FROM users WHERE id = ?'
  ).get(userId);
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  }
  return user;
}

module.exports = { registerUser, authenticateUser, refreshSession, revokeSession, changePassword, getCurrentUser, hashToken };
