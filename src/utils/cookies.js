const config = require('../config');

function durationToMs(value, fallback) {
  const match = /^(\d+)(s|m|h|d)$/.exec(value || '');
  if (!match) {
    return fallback;
  }
  const amount = Number(match[1]);
  const unitMs = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2]];
  return amount * unitMs;
}

function parseCookies(header = '') {
  return header.split(';').reduce((cookies, part) => {
    const separator = part.indexOf('=');
    if (separator < 0) {
      return cookies;
    }
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!key) {
      return cookies;
    }
    try {
      cookies[key] = decodeURIComponent(value);
    } catch (error) {
      cookies[key] = value;
    }
    return cookies;
  }, {});
}

function cookieOptions({ httpOnly = true, maxAge, path = '/' } = {}) {
  return {
    httpOnly,
    secure: config.isProduction,
    sameSite: 'strict',
    path,
    ...(maxAge ? { maxAge } : {})
  };
}

function setAuthCookies(res, tokens) {
  const accessMaxAge = durationToMs(config.accessTokenTtl, 15 * 60 * 1000);
  const refreshMaxAge = durationToMs(config.refreshTokenTtl, 7 * 24 * 60 * 60 * 1000);
  res.cookie('taskflow_access', tokens.accessToken, cookieOptions({ maxAge: accessMaxAge }));
  res.cookie('taskflow_refresh', tokens.refreshToken, cookieOptions({ maxAge: refreshMaxAge, path: '/api/auth' }));
  res.cookie('taskflow_csrf', tokens.csrfToken, cookieOptions({ httpOnly: false, maxAge: refreshMaxAge }));
}

function clearAuthCookies(res) {
  res.clearCookie('taskflow_access', cookieOptions());
  res.clearCookie('taskflow_refresh', cookieOptions({ path: '/api/auth' }));
  res.clearCookie('taskflow_csrf', cookieOptions({ httpOnly: false }));
}

module.exports = { parseCookies, cookieOptions, setAuthCookies, clearAuthCookies };
