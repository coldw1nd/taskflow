const { parseCookies } = require('../utils/cookies');
const { ApiError } = require('../utils/errors');

function requireCsrf(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies.taskflow_csrf;
  const headerToken = req.get('x-csrf-token');

  if (!cookieToken || !headerToken || cookieToken.length < 32 || cookieToken !== headerToken) {
    return next(new ApiError(403, 'CSRF_VALIDATION_FAILED', 'CSRF token is missing or invalid'));
  }
  return next();
}

module.exports = { requireCsrf };
