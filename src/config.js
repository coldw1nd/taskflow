const isProduction = process.env.NODE_ENV === 'production';
const jwtSecret = process.env.JWT_SECRET;

if (isProduction && (!jwtSecret || jwtSecret.length < 32)) {
  throw new Error('JWT_SECRET must contain at least 32 characters in production');
}

module.exports = {
  isProduction,
  cookieSecure: process.env.COOKIE_SECURE === undefined ? isProduction : process.env.COOKIE_SECURE === 'true',
  jwtSecret: jwtSecret || 'taskflow-local-development-secret-not-for-production',
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtl: process.env.REFRESH_TOKEN_TTL || '7d',
  port: Number(process.env.PORT || 3000),
  corsOrigin: process.env.CORS_ORIGIN || '',
  taskCacheTtlMs: Number(process.env.TASK_CACHE_TTL_MS || 15000),
  securityContactEmail: process.env.SECURITY_CONTACT_EMAIL || '',
  analyticsHashSecret: process.env.ANALYTICS_HASH_SECRET || jwtSecret || 'taskflow-local-analytics-secret'
};
