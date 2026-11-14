const jwt = require('jsonwebtoken');
const { db } = require('../db');
const config = require('../config');
const { parseCookies } = require('../utils/cookies');
const { unauthorizedError, ApiError } = require('../utils/errors');

module.exports = function auth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const authorization = req.headers.authorization || '';
  const bearerToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
  const token = bearerToken || cookies.taskflow_access;

  if (!token) {
    return next(unauthorizedError());
  }

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (error) {
    return next(unauthorizedError('Invalid or expired token'));
  }

  if (payload.type !== 'access' || !payload.jti || !payload.sub) {
    return next(unauthorizedError('Invalid or expired token'));
  }

  const session = db.prepare(`
    SELECT s.id AS session_id, u.id, u.email, u.role
    FROM auth_sessions AS s
    JOIN users AS u ON u.id = s.user_id
    WHERE s.access_jti = ? AND s.user_id = ?
      AND s.revoked_at IS NULL AND s.expires_at > ?
  `).get(payload.jti, Number(payload.sub), new Date().toISOString());

  if (!session) {
    return next(unauthorizedError('Session expired or revoked'));
  }

  const viaCookie = !bearerToken && Boolean(cookies.taskflow_access);
  if (viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const csrfCookie = cookies.taskflow_csrf;
    const csrfHeader = req.get('x-csrf-token');
    if (!csrfCookie || !csrfHeader || csrfCookie.length < 32 || csrfCookie !== csrfHeader) {
      return next(new ApiError(403, 'CSRF_VALIDATION_FAILED', 'CSRF token is missing or invalid'));
    }
  }

  req.user = {
    id: Number(session.id),
    email: session.email,
    role: session.role
  };
  req.auth = { sessionId: session.session_id, viaCookie };
  return next();
};
