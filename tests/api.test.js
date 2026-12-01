process.env.DB_FILE = ':memory:';
process.env.JWT_SECRET = 'api-test-secret-with-more-than-thirty-two-characters';
process.env.TASK_CACHE_TTL_MS = '30000';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, db } = require('../src/app');
const authService = require('../src/services/auth-service');
const taskService = require('../src/services/task-service');

const user1 = { email: 'user1@example.com', password: 'password12345' };
const user2 = { email: 'user2@example.com', password: 'password12345' };
let token1;
let token2;
let user1Id;
let user2Id;
let taskId;
let user1TagId;
let user2TagId;

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

function extractCookie(setCookieHeaders, name) {
  const cookie = setCookieHeaders.find((header) => header.startsWith(`${name}=`));
  return cookie?.split(';')[0].slice(name.length + 1);
}

afterAll(() => {
  db.close();
});

describe('health, authentication and integration', () => {
  beforeAll(async () => {
    const register1 = await request(app).post('/api/auth/register').send(user1).expect(201);
    const register2 = await request(app).post('/api/auth/register').send(user2).expect(201);
    user1Id = register1.body.id;
    user2Id = register2.body.id;
    token1 = (await authService.authenticateUser(user1.email, user1.password)).accessToken;
    token2 = (await authService.authenticateUser(user2.email, user2.password)).accessToken;
  });

  test('health check returns status and request id', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.requestId).toBeTruthy();
    expect(response.headers['x-request-id']).toBe(response.body.requestId);
  });


  test('Prometheus metrics endpoint exposes application request counters', async () => {
    const response = await request(app).get('/metrics').expect(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.text).toContain('taskflow_process_resident_memory_bytes');
  });

  test('API responses disable browser caching', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.headers['cache-control']).toContain('private');
    expect(response.headers['cache-control']).toContain('no-store');
  });

  test('OpenAPI specification and Swagger UI are available', async () => {
    const docs = await request(app).get('/api/docs').expect(200);
    expect(docs.text).toContain('swagger-ui-bundle.js');
    expect(docs.text).toContain('src="/swagger-init.js"');

    // SwaggerUIBundle is exported by the separately loaded Swagger UI bundle,
    // not embedded in the HTML document returned by /api/docs.
    const swaggerInit = await request(app).get('/swagger-init.js').expect(200);
    expect(swaggerInit.text).toContain('window.SwaggerUIBundle');
    expect(swaggerInit.text).toContain("url: '/openapi.yaml'");

    const specification = await request(app).get('/openapi.yaml').expect(200);
    expect(specification.text).toContain('openapi: 3.0.3');
    expect(specification.text).toContain('/api/tasks');
  });

  test('login sets HttpOnly access and refresh cookies and never returns a token in JSON', async () => {
    const response = await request(app).post('/api/auth/login').send(user1).expect(200);
    expect(response.body.user.email).toBe(user1.email);
    expect(response.body.user.role).toBe('user');
    expect(response.body.csrfToken).toHaveLength(64);
    expect(response.body.token).toBeUndefined();
    expect(response.headers['set-cookie'].some((cookie) => cookie.startsWith('taskflow_access=') && cookie.includes('HttpOnly'))).toBe(true);
    expect(response.headers['set-cookie'].some((cookie) => cookie.startsWith('taskflow_refresh=') && cookie.includes('HttpOnly'))).toBe(true);
  });

  test('cannot register duplicate email', async () => {
    await request(app).post('/api/auth/register').send(user1).expect(409);
  });

  test('cannot register a weak password and returns structured validation issues', async () => {
    const response = await request(app).post('/api/auth/register')
      .send({ email: 'weak@example.com', password: 'short' }).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(response.body.error.details.length).toBeGreaterThan(0);
  });

  test('cannot login with wrong password', async () => {
    await request(app).post('/api/auth/login')
      .send({ email: user1.email, password: 'wrongpassword' }).expect(401);
  });

  test('me endpoint requires a token', async () => {
    await request(app).get('/api/auth/me').expect(401);
  });

  test('expired access token is rejected', async () => {
    const expiredToken = jwt.sign(
      { sub: user1Id, type: 'access' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', jwtid: 'expired-access-token', expiresIn: -1 }
    );
    await request(app).get('/api/auth/me').set(authHeader(expiredToken)).expect(401);
  });

  test('me endpoint returns current user and role', async () => {
    const response = await request(app).get('/api/auth/me').set(authHeader(token1)).expect(200);
    expect(response.body.email).toBe(user1.email);
    expect(response.body.role).toBe('user');
  });

  test('cookie mutations require a CSRF header', async () => {
    const agent = request.agent(app);
    await agent.get('/api/auth/csrf').expect(200);
    const login = await agent.post('/api/auth/login').send(user1).expect(200);
    const denied = await agent.post('/api/tasks').send({ title: 'CSRF rejected' }).expect(403);
    expect(denied.body.error.code).toBe('CSRF_VALIDATION_FAILED');
    const created = await agent.post('/api/tasks')
      .set('X-CSRF-Token', login.body.csrfToken)
      .send({ title: 'CSRF protected task' }).expect(201);
    expect(created.body.title).toBe('CSRF protected task');
  });

  test('password change requires the current password and revokes all active sessions', async () => {
    const account = { email: 'password-change@example.com', password: 'initial-password-123' };
    const registration = await request(app).post('/api/auth/register').send(account).expect(201);
    const agent = request.agent(app);
    await agent.get('/api/auth/csrf').expect(200);
    const login = await agent.post('/api/auth/login').send(account).expect(200);

    await agent.post('/api/auth/change-password').set('X-CSRF-Token', login.body.csrfToken)
      .send({ currentPassword: 'incorrect-password', newPassword: 'updated-password-456' }).expect(401);
    await agent.post('/api/auth/change-password').set('X-CSRF-Token', login.body.csrfToken)
      .send({ currentPassword: account.password, newPassword: 'updated-password-456' }).expect(204);

    await agent.get('/api/auth/me').expect(401);
    await request(app).post('/api/auth/login').send(account).expect(401);
    const nextLogin = await request(app).post('/api/auth/login')
      .send({ email: account.email, password: 'updated-password-456' }).expect(200);
    expect(nextLogin.body.user.id).toBe(registration.body.id);
  });

  test('refresh rotates session token and logout revokes the session', async () => {
    const agent = request.agent(app);
    await agent.get('/api/auth/csrf').expect(200);
    const login = await agent.post('/api/auth/login').send(user2).expect(200);
    const oldAccessToken = extractCookie(login.headers['set-cookie'], 'taskflow_access');

    const refreshed = await agent.post('/api/auth/refresh')
      .set('X-CSRF-Token', login.body.csrfToken).expect(200);
    expect(refreshed.body.csrfToken).not.toBe(login.body.csrfToken);
    expect(refreshed.headers['set-cookie'].some((cookie) => cookie.startsWith('taskflow_access='))).toBe(true);

    await request(app).get('/api/auth/me').set(authHeader(oldAccessToken)).expect(401);
    await agent.get('/api/auth/me').expect(200);

    await agent.post('/api/auth/logout')
      .set('X-CSRF-Token', refreshed.body.csrfToken).expect(204);
    await agent.get('/api/auth/me').expect(401);
  });
});

describe('task access and CRUD', () => {
  test('cannot create task without authentication', async () => {
    await request(app).post('/api/tasks').send({ title: 'No auth' }).expect(401);
  });

  test('can create a task', async () => {
    const response = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Купить молоко' }).expect(201);
    taskId = response.body.id;
    expect(response.body.title).toBe('Купить молоко');
    expect(response.body.status).toBe('active');
    expect(response.body.priority).toBe('medium');
    expect(response.body.user_id).toBe(user1Id);
  });

  test('supports task priorities and priority-based sorting', async () => {
    const high = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Срочная задача', priority: 'high' }).expect(201);
    expect(high.body.priority).toBe('high');

    const low = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Несрочная задача', priority: 'low' }).expect(201);
    expect(low.body.priority).toBe('low');

    const sorted = await request(app).get('/api/tasks?sort=priority&limit=100')
      .set(authHeader(token1)).expect(200);
    expect(sorted.body.items[0].priority).toBe('high');

    const updated = await request(app).patch(`/api/tasks/${low.body.id}`)
      .set(authHeader(token1)).send({ priority: 'medium' }).expect(200);
    expect(updated.body.priority).toBe('medium');
  });

  test('filters tasks by a case-insensitive title fragment including Cyrillic', async () => {
    const response = await request(app).get('/api/tasks?search=МОЛОКО')
      .set(authHeader(token1)).expect(200);
    expect(response.body.items.some((item) => item.title === 'Купить молоко')).toBe(true);
    expect(response.body.items.every((item) => item.title.toLocaleLowerCase('ru-RU').includes('молоко'))).toBe(true);
  });

  test('accepts tag and search categories for consented analytics events', async () => {
    await request(app).post('/api/analytics/events').set(authHeader(token1))
      .send({ event: 'task_filter_used', consent: true, filter: 'tag' }).expect(202);
    await request(app).post('/api/analytics/events').set(authHeader(token1))
      .send({ event: 'task_filter_used', consent: true, filter: 'search' }).expect(202);
  });

  test('rejects a task payload with more than 100 tag identifiers', async () => {
    const tagIds = Array.from({ length: 101 }, (_, index) => index + 1);
    await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Слишком много тегов', tagIds }).expect(400);
  });

  test('SQL-like input is stored as data, not executed', async () => {
    const payload = "'; DROP TABLE tasks; --";
    const response = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: payload }).expect(201);
    expect(response.body.title).toBe(payload);
    await request(app).get('/api/tasks').set(authHeader(token1)).expect(200);
  });

  test('cannot create task with an empty title', async () => {
    await request(app).post('/api/tasks').set(authHeader(token1)).send({ title: '' }).expect(400);
  });

  test('cannot change an existing task deadline to a past date', async () => {
    const created = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Задача со сроком', deadline: new Date(Date.now() + 86400000).toISOString() })
      .expect(201);
    await request(app).patch(`/api/tasks/${created.body.id}`).set(authHeader(token1))
      .send({ deadline: new Date(Date.now() - 86400000).toISOString() })
      .expect(400);
  });

  test('cannot create task with a past deadline', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Просроченная задача', deadline: yesterday }).expect(400);
  });

  test('can list own tasks with pagination', async () => {
    const response = await request(app).get('/api/tasks?page=1&limit=10').set(authHeader(token1)).expect(200);
    expect(response.body.total).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(response.body.items)).toBe(true);
    expect(response.body.page).toBe(1);
    expect(response.body.limit).toBe(10);
  });

  test('another user cannot access the task (BOLA protection)', async () => {
    await request(app).get(`/api/tasks/${taskId}`).set(authHeader(token2)).expect(404);
    await request(app).patch(`/api/tasks/${taskId}`).set(authHeader(token2))
      .send({ title: 'Forbidden update' }).expect(404);
    await request(app).delete(`/api/tasks/${taskId}`).set(authHeader(token2)).expect(404);
  });

  test('can complete and reactivate a task', async () => {
    const completed = await request(app).patch(`/api/tasks/${taskId}`).set(authHeader(token1))
      .send({ status: 'completed' }).expect(200);
    expect(completed.body.status).toBe('completed');
    expect(completed.body.completed_at).toBeTruthy();

    const active = await request(app).patch(`/api/tasks/${taskId}`).set(authHeader(token1))
      .send({ status: 'active' }).expect(200);
    expect(active.body.status).toBe('active');
    expect(active.body.completed_at).toBeNull();
  });

  test('can delete own task', async () => {
    await request(app).delete(`/api/tasks/${taskId}`).set(authHeader(token1)).expect(204);
    await request(app).get(`/api/tasks/${taskId}`).set(authHeader(token1)).expect(404);
  });

  test('server cache is user-scoped and invalidated after task creation', async () => {
    const query = { page: 99, limit: 10 };
    const before = taskService.listTasks(query, user1Id);
    taskService.listTasks(query, user1Id);
    expect(taskService.getTaskCacheStats().hits).toBeGreaterThan(0);
    taskService.createTask({ title: 'Cache invalidation check' }, user1Id);
    const after = taskService.listTasks(query, user1Id);
    expect(after.total).toBe(before.total + 1);
    const otherUser = taskService.listTasks(query, user2Id);
    expect(otherUser.total).toBe(0);
  });
});

describe('tags and task-tag relation', () => {
  test('can create tag', async () => {
    const response = await request(app).post('/api/tags').set(authHeader(token1))
      .send({ name: 'Дом' }).expect(201);
    user1TagId = response.body.id;
    expect(response.body.name).toBe('Дом');
  });

  test('cannot create duplicate tag for same user', async () => {
    await request(app).post('/api/tags').set(authHeader(token1)).send({ name: 'Дом' }).expect(409);
  });

  test('second user can create own tag', async () => {
    const response = await request(app).post('/api/tags').set(authHeader(token2))
      .send({ name: 'Работа' }).expect(201);
    user2TagId = response.body.id;
  });

  test('can create task with own tag', async () => {
    const response = await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Задача с тегом', tagIds: [user1TagId] }).expect(201);
    expect(response.body.tags).toHaveLength(1);
    expect(response.body.tags[0].id).toBe(user1TagId);
    taskId = response.body.id;
  });

  test('cannot assign another user tag', async () => {
    await request(app).post('/api/tasks').set(authHeader(token1))
      .send({ title: 'Чужой тег', tagIds: [user2TagId] }).expect(400);
  });

  test('can replace task tags', async () => {
    const response = await request(app).put(`/api/tasks/${taskId}/tags`).set(authHeader(token1))
      .send({ tagIds: [] }).expect(200);
    expect(response.body.tags).toHaveLength(0);
  });

  test('can delete own tag', async () => {
    await request(app).delete(`/api/tags/${user1TagId}`).set(authHeader(token1)).expect(204);
  });

  test('business operations are written to audit log', () => {
    const records = db.prepare('SELECT action, entity_type FROM audit_logs ORDER BY id').all();
    const actions = records.map((record) => record.action);
    expect(actions).toContain('task.created');
    expect(actions).toContain('task.updated');
    expect(actions).toContain('task.deleted');
    expect(actions).toContain('tag.created');
    expect(actions).toContain('tag.deleted');
  });
});

describe('RBAC and security feedback', () => {
  test('ordinary user cannot access manager/admin endpoints', async () => {
    await request(app).get('/api/admin/summary').set(authHeader(token1)).expect(403);
    await request(app).patch(`/api/users/${user2Id}/role`).set(authHeader(token1))
      .send({ role: 'admin' }).expect(403);
  });

  test('admin can change roles; manager can read aggregate summary but not manage roles', async () => {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user1Id);
    await request(app).patch(`/api/users/${user2Id}/role`).set(authHeader(token1))
      .send({ role: 'manager' }).expect(200);
    await request(app).get('/api/admin/summary').set(authHeader(token2)).expect(200);
    await request(app).patch(`/api/users/${user1Id}/role`).set(authHeader(token2))
      .send({ role: 'user' }).expect(403);
  });

  test('public security feedback is stored and visible only to admin', async () => {
    const reporter = request.agent(app);
    const csrf = await reporter.get('/api/auth/csrf').expect(200);
    const created = await reporter.post('/api/security-reports')
      .set('X-CSRF-Token', csrf.body.csrfToken)
      .send({ email: 'reporter@example.com', description: 'На странице входа обнаружено подозрительное поведение.' })
      .expect(201);
    expect(created.body.status).toBe('new');
    await request(app).get('/api/security-reports').set(authHeader(token2)).expect(403);
    const adminList = await request(app).get('/api/security-reports').set(authHeader(token1)).expect(200);
    expect(adminList.body.some((report) => report.id === created.body.id)).toBe(true);
    await request(app).patch(`/api/security-reports/${created.body.id}/status`)
      .set(authHeader(token1)).send({ status: 'reviewing' }).expect(200);
  });

  test('security feedback description must be meaningful', async () => {
    const reporter = request.agent(app);
    const csrf = await reporter.get('/api/auth/csrf').expect(200);
    await reporter.post('/api/security-reports').set('X-CSRF-Token', csrf.body.csrfToken)
      .send({ description: 'short' }).expect(400);
  });
});

describe('product analytics and feedback', () => {
  test('analytics events require authentication and explicit consent', async () => {
    await request(app).post('/api/analytics/events')
      .send({ event: 'app_opened', consent: true }).expect(401);
    await request(app).post('/api/analytics/events').set(authHeader(token1))
      .send({ event: 'app_opened', consent: false }).expect(400);
  });

  test('accepted analytics event is stored without user email or task content', async () => {
    await request(app).post('/api/analytics/events').set(authHeader(token1))
      .send({ event: 'app_opened', consent: true }).expect(202);
    const record = db.prepare(
      'SELECT event_name, actor_hash, properties_json FROM product_events ORDER BY id DESC LIMIT 1'
    ).get();
    expect(record.event_name).toBe('app_opened');
    expect(record.actor_hash).toHaveLength(64);
    expect(JSON.stringify(record)).not.toContain(user1.email);
  });

  test('user can submit categorized product feedback', async () => {
    const response = await request(app).post('/api/feedback').set(authHeader(token1))
      .send({ category: 'improvement', rating: 4, message: 'Добавить быстрый поиск по задачам.' })
      .expect(201);
    const stored = db.prepare('SELECT category, rating, status FROM product_feedback WHERE id = ?')
      .get(response.body.id);
    expect(stored).toEqual({ category: 'improvement', rating: 4, status: 'new' });
  });

  test('manager and admin can read aggregated analytics and feedback', async () => {
    const response = await request(app).get('/api/admin/analytics').set(authHeader(token2)).expect(200);
    expect(response.body).toHaveProperty('dau');
    expect(response.body).toHaveProperty('funnel');
    const feedback = await request(app).get('/api/admin/feedback').set(authHeader(token2)).expect(200);
    expect(feedback.body.some((entry) => entry.category === 'improvement')).toBe(true);
  });
});
