const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const path = require('path');

const { db } = require('./db');
const config = require('./config');
const authRoutes = require('./routes/auth');
const taskRoutes = require('./routes/tasks');
const tagRoutes = require('./routes/tags');
const userRoutes = require('./routes/users');
const adminRoutes = require('./routes/admin');
const securityReportRoutes = require('./routes/security-reports');
const { notFoundError, errorHandler } = require('./utils/errors');
const { createRateLimiter } = require('./middleware/rate-limit');
const requestLogger = require('./middleware/request-logger');
const requestId = require('./middleware/request-id');
const requestMetrics = require('./middleware/metrics');
const { renderMetrics } = require('./utils/metrics');
const analyticsRoutes = require('./routes/analytics').router;
const feedbackRoutes = require('./routes/feedback');
const adminAnalyticsRoutes = require('./routes/admin-analytics');

const app = express();

app.disable('x-powered-by');
if (config.isProduction) {
  app.set('trust proxy', 1);
}
app.use(requestId);
app.use(requestMetrics);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://unpkg.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(cors({
  origin: config.corsOrigin || false,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token']
}));
app.use(compression());
app.use(express.json({ limit: '32kb', strict: true }));
app.use(requestLogger);

const apiRateLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 300 });
const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many authentication attempts. Try again later.'
});

app.use(express.static(path.join(__dirname, '..', 'public'), {
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith('service-worker.js') || filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.webmanifest')) {
      res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
    }
  }
}));

app.get('/api/docs', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '..', 'public', 'api-docs.html'));
});

app.get('/openapi.yaml', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/yaml').sendFile(path.join(__dirname, '..', 'openapi.yaml'));
});

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
});

app.get('/metrics', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderMetrics());
});

app.get('/api/health', (req, res, next) => {
  try {
    db.prepare('SELECT 1 AS result').get();
    res.json({ status: 'ok', requestId: req.id });
  } catch (error) {
    next(error);
  }
});

app.use('/api', apiRateLimiter);
app.use('/api/auth', authRateLimiter, authRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/tags', tagRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/users', userRoutes);
app.use('/api/security-reports', securityReportRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/admin', adminAnalyticsRoutes);

app.use('/api', (req, res, next) => next(notFoundError()));
app.use(errorHandler);

module.exports = { app, db };
