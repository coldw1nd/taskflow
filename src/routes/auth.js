const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/async-handler');
const authService = require('../services/auth-service');
const { parseCookies, setAuthCookies, clearAuthCookies } = require('../utils/cookies');
const { requireCsrf } = require('../middleware/csrf');

const router = express.Router();

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(10).max(100)
}).strict();

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(100)
}).strict();

router.get('/csrf', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const csrfToken = cookies.taskflow_csrf && cookies.taskflow_csrf.length >= 32
    ? cookies.taskflow_csrf
    : crypto.randomBytes(32).toString('hex');
  res.cookie('taskflow_csrf', csrfToken, {
    httpOnly: false,
    secure: require('../config').cookieSecure,
    sameSite: 'strict',
    path: '/'
  });
  res.json({ csrfToken });
});

router.post('/register', asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const user = await authService.registerUser(input.email, input.password);
  res.status(201).json(user);
}));

router.post('/login', asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const tokens = await authService.authenticateUser(input.email, input.password);
  setAuthCookies(res, tokens);
  res.json({ user: tokens.user, csrfToken: tokens.csrfToken });
}));

router.post('/refresh', requireCsrf, asyncHandler(async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  try {
    const tokens = authService.refreshSession(cookies.taskflow_refresh);
    setAuthCookies(res, tokens);
    res.json({ user: tokens.user, csrfToken: tokens.csrfToken });
  } catch (error) {
    if (error.status === 401) {
      clearAuthCookies(res);
    }
    throw error;
  }
}));

router.post('/change-password', auth, requireCsrf, asyncHandler(async (req, res) => {
  const input = z.object({
    currentPassword: z.string().min(1).max(100),
    newPassword: z.string().min(10).max(100)
  }).strict().refine((value) => value.currentPassword !== value.newPassword, {
    message: 'New password must differ from the current password',
    path: ['newPassword']
  }).parse(req.body);
  await authService.changePassword(req.user.id, input.currentPassword, input.newPassword);
  clearAuthCookies(res);
  res.status(204).end();
}));

router.post('/logout', requireCsrf, (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  authService.revokeSession({ refreshToken: cookies.taskflow_refresh });
  clearAuthCookies(res);
  res.status(204).end();
});

router.get('/me', auth, asyncHandler(async (req, res) => {
  res.json(authService.getCurrentUser(req.user.id));
}));

module.exports = router;
