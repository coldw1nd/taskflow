const API_BASE = '/api';

let csrfToken = '';
let currentStatusFilter = '';
let taskLoadSequence = 0;
let tagLoadSequence = 0;
let refreshPromise = null;
let activeUserId = null;
let tagCacheUserId = null;
let tagCacheData = null;
let tagCacheExpiresAt = 0;
let analyticsConsent = false;
const analyticsConsentKey = 'taskflow-analytics-consent';

function $(id) {
  return document.getElementById(id);
}

class ApiClientError extends Error {
  constructor(message, status, code, requestId) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function showError(element, message) {
  element.textContent = message;
  element.classList.remove('hidden');
}

function clearError(element) {
  element.textContent = '';
  element.classList.add('hidden');
}

function explainError(error) {
  if (error.status === 401) {
    return 'Сеанс завершён. Войдите в систему повторно.';
  }
  if (error.status === 403) {
    return 'Недостаточно прав для выполнения этой операции.';
  }
  if (error.status === 404) {
    return 'Запрошенный объект не найден или недоступен.';
  }
  if (error.status === 408) {
    return 'Сервер не ответил вовремя. Проверьте подключение и повторите запрос.';
  }
  if (error.status === 429) {
    return 'Слишком много запросов. Подождите и повторите попытку.';
  }
  if (error.status >= 500) {
    return `Ошибка сервера. Повторите попытку позже. Код запроса: ${error.requestId || 'не указан'}.`;
  }
  return error.message || 'Не удалось выполнить запрос.';
}

async function rawApi(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (isMutation && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  let response;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12000);
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new ApiClientError('Истекло время ожидания ответа сервера.', 408, 'REQUEST_TIMEOUT');
    }
    throw new ApiClientError('Не удалось связаться с сервером. Проверьте подключение и повторите попытку.', 0, 'NETWORK_ERROR');
  } finally {
    window.clearTimeout(timeoutId);
  }

  if (response.status === 204) {
    return null;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiClientError(
      data?.error?.message || `Ошибка HTTP ${response.status}`,
      response.status,
      data?.error?.code,
      data?.error?.requestId || response.headers.get('X-Request-Id')
    );
  }
  return data;
}

async function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = rawApi('/auth/refresh', { method: 'POST' })
      .then((data) => {
        csrfToken = data.csrfToken;
        return data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function api(path, options = {}) {
  try {
    return await rawApi(path, options);
  } catch (error) {
    const method = (options.method || 'GET').toUpperCase();
    const authRoute = ['/auth/login', '/auth/register', '/auth/csrf', '/auth/refresh', '/auth/logout'].includes(path);
    if (error.status === 401 && !authRoute) {
      try {
        await refreshSession();
        return await rawApi(path, options);
      } catch (refreshError) {
        if (refreshError.status === 401 || refreshError.status === 403) {
          csrfToken = '';
          showAuthView();
        }
        throw refreshError;
      }
    }
    if (error.status >= 500 && error.status <= 599 && ['GET', 'HEAD'].includes(method) && !authRoute) {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      return rawApi(path, options);
    }
    throw error;
  }
}

function showAuthView() {
  $('auth-view').classList.remove('hidden');
  $('app-view').classList.add('hidden');
}

function showAppView() {
  $('auth-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
}

function setAnalyticsConsent(granted) {
  if (!activeUserId) {
    $('analytics-consent-status').textContent = 'Войдите в приложение, чтобы настроить сбор событий.';
    return;
  }
  analyticsConsent = granted;
  try {
    localStorage.setItem(`${analyticsConsentKey}:${activeUserId}`, granted ? 'granted' : 'denied');
  } catch (error) {
    analyticsConsent = false;
  }
  $('analytics-consent-banner').classList.add('hidden');
  $('analytics-consent-status').textContent = analyticsConsent
    ? 'Сбор разрешён. Можно отозвать согласие в настройках конфиденциальности.'
    : 'Сбор пользовательских событий отключён.';
  if (analyticsConsent) {
    trackEvent('app_opened');
  }
}

function showAnalyticsSettings() {
  if (!activeUserId) {
    $('analytics-consent-status').textContent = 'Войдите в приложение, чтобы настроить сбор событий.';
    $('analytics-consent-banner').classList.remove('hidden');
    return;
  }
  $('analytics-consent-banner').classList.toggle('hidden');
}

function initializeAnalyticsConsent(userId) {
  const storedConsent = (() => {
    try {
      return localStorage.getItem(`${analyticsConsentKey}:${userId}`);
    } catch (error) {
      return null;
    }
  })();
  analyticsConsent = storedConsent === 'granted';
  $('analytics-consent-status').textContent = analyticsConsent
    ? 'Сбор разрешён. Можно отозвать согласие в настройках конфиденциальности.'
    : (storedConsent === 'denied' ? 'Сбор пользовательских событий отключён.' : 'Разрешение на сбор событий не предоставлено.');
  $('analytics-consent-banner').classList.toggle('hidden', storedConsent !== null);
}

function trackEvent(event, filter) {
  if (!analyticsConsent || !activeUserId) {
    return;
  }
  const payload = { event, consent: true };
  if (filter) {
    payload.filter = filter;
  }
  api('/analytics/events', { method: 'POST', body: payload }).catch(() => {});
}

function roleLabel(role) {
  return ({ user: 'Пользователь', manager: 'Менеджер', admin: 'Администратор' })[role] || 'Пользователь';
}

async function enterApp(user) {
  if (activeUserId !== user.id) {
    tagCacheUserId = null;
    tagCacheData = null;
    tagCacheExpiresAt = 0;
  }
  activeUserId = user.id;
  initializeAnalyticsConsent(user.id);
  $('user-email').textContent = user.email;
  $('user-role').textContent = roleLabel(user.role);
  window.currentUserRole = user.role;
  showAppView();
  const canSeeSummary = ['manager', 'admin'].includes(user.role);
  $('admin-summary-card').classList.toggle('hidden', !canSeeSummary);
  $('security-report-admin-card').classList.toggle('hidden', user.role !== 'admin');
  $('product-analytics-card').classList.toggle('hidden', !canSeeSummary);
  $('product-feedback-admin-card').classList.toggle('hidden', !canSeeSummary);
  trackEvent('app_opened');
  await loadAll();
  if (canSeeSummary) {
    await Promise.all([loadAdminSummary(), loadProductAnalytics(), loadProductFeedback()]);
  }
  if (user.role === 'admin') {
    await loadSecurityReports();
  }
}

async function initializeAuth() {
  try {
    const csrf = await rawApi('/auth/csrf');
    csrfToken = csrf.csrfToken;
  } catch (error) {
    showAuthView();
    showError($('auth-message'), explainError(error));
    return;
  }
  try {
    const user = await rawApi('/auth/me');
    await enterApp(user);
    return;
  } catch (error) {
    if (error.status !== 401) {
      showAuthView();
      if (error.status !== 0) {
        showError($('auth-message'), explainError(error));
      }
      return;
    }
  }

  try {
    const refreshed = await refreshSession();
    const user = await rawApi('/auth/me');
    await enterApp(user || refreshed.user);
  } catch (error) {
    showAuthView();
  }
}

async function loadAll() {
  await Promise.all([loadTags(true), loadTasks()]);
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

function renderTask(task) {
  const li = document.createElement('li');
  li.className = 'task-item';

  const main = document.createElement('div');
  main.className = 'task-main';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = task.status === 'completed';
  checkbox.setAttribute('aria-label', `Статус задачи: ${task.title}`);
  checkbox.addEventListener('change', async () => {
    checkbox.disabled = true;
    try {
      await api(`/tasks/${task.id}`, {
        method: 'PATCH',
        body: { status: checkbox.checked ? 'completed' : 'active' }
      });
      if (checkbox.checked) {
        trackEvent('task_completed');
      }
      await loadTasks();
    } catch (error) {
      showError($('global-message'), explainError(error));
      checkbox.checked = !checkbox.checked;
    } finally {
      checkbox.disabled = false;
    }
  });

  const content = document.createElement('div');
  content.className = 'task-content';
  const title = document.createElement('span');
  title.textContent = task.title;
  title.className = `task-title ${task.status === 'completed' ? 'completed' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  const created = document.createElement('div');
  created.textContent = `Создана: ${formatDate(task.created_at)}`;
  meta.appendChild(created);

  if (task.deadline) {
    const deadline = document.createElement('div');
    deadline.textContent = `Дедлайн: ${formatDate(task.deadline)}`;
    if (task.status === 'active' && new Date(task.deadline).getTime() < Date.now()) {
      deadline.classList.add('overdue');
    }
    meta.appendChild(deadline);
  }

  if (task.completed_at) {
    const completedAt = document.createElement('div');
    completedAt.textContent = `Выполнена: ${formatDate(task.completed_at)}`;
    meta.appendChild(completedAt);
  }

  if (task.tags?.length) {
    const tags = document.createElement('div');
    tags.textContent = `Теги: ${task.tags.map((tag) => tag.name).join(', ')}`;
    meta.appendChild(tags);
  }

  content.append(title, meta);
  main.append(checkbox, content);

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.textContent = 'Удалить';
  deleteButton.className = 'task-delete-btn';
  deleteButton.addEventListener('click', async () => {
    if (!window.confirm('Удалить задачу?')) {
      return;
    }
    deleteButton.disabled = true;
    try {
      await api(`/tasks/${task.id}`, { method: 'DELETE' });
      await loadTasks();
    } catch (error) {
      showError($('global-message'), explainError(error));
    } finally {
      deleteButton.disabled = false;
    }
  });

  li.append(main, deleteButton);
  $('task-list').appendChild(li);
}

async function loadTasks() {
  const sequence = ++taskLoadSequence;
  const list = $('task-list');
  const loading = $('tasks-loading');
  const empty = $('tasks-empty');
  const errorElement = $('tasks-error');
  list.replaceChildren();
  clearError(errorElement);
  empty.classList.add('hidden');
  loading.classList.remove('hidden');

  try {
    const query = new URLSearchParams();
    if (currentStatusFilter) {
      query.set('status', currentStatusFilter);
    }
    query.set('limit', '100');
    const data = await api(`/tasks?${query.toString()}`);
    if (sequence !== taskLoadSequence) {
      return;
    }
    if (!data.items.length) {
      empty.classList.remove('hidden');
      return;
    }
    data.items.forEach(renderTask);
  } catch (error) {
    if (sequence === taskLoadSequence) {
      showError(errorElement, explainError(error));
    }
  } finally {
    if (sequence === taskLoadSequence) {
      loading.classList.add('hidden');
    }
  }
}

function renderTagCheckboxes(tags) {
  const container = $('tag-checkboxes');
  container.replaceChildren();
  if (!tags.length) {
    container.textContent = 'Тегов пока нет. Создайте тег ниже.';
    return;
  }
  container.className = 'tag-checkboxes';
  tags.forEach((tag) => {
    const label = document.createElement('label');
    label.className = 'tag-checkbox';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = tag.id;
    const text = document.createElement('span');
    text.textContent = tag.name;
    label.append(checkbox, text);
    container.appendChild(label);
  });
}

function renderTagList(tags) {
  const list = $('tag-list');
  list.replaceChildren();
  if (!tags.length) {
    const li = document.createElement('li');
    li.textContent = 'Тегов пока нет.';
    list.appendChild(li);
    return;
  }
  tags.forEach((tag) => {
    const li = document.createElement('li');
    li.className = 'tag-item';
    const name = document.createElement('span');
    name.textContent = tag.name;
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.textContent = 'Удалить';
    deleteButton.className = 'tag-delete-btn';
    deleteButton.addEventListener('click', async () => {
      if (!window.confirm(`Удалить тег "${tag.name}"?`)) {
        return;
      }
      try {
        await api(`/tags/${tag.id}`, { method: 'DELETE' });
        await Promise.all([loadTags(true), loadTasks()]);
      } catch (error) {
        showError($('global-message'), explainError(error));
      }
    });
    li.append(name, deleteButton);
    list.appendChild(li);
  });
}

async function loadTags(forceRefresh = false) {
  const sequence = ++tagLoadSequence;
  if (!forceRefresh && tagCacheUserId === activeUserId && tagCacheData && Date.now() < tagCacheExpiresAt) {
    renderTagList(tagCacheData);
    renderTagCheckboxes(tagCacheData);
    return;
  }
  try {
    const tags = await api('/tags');
    if (sequence !== tagLoadSequence) {
      return;
    }
    tagCacheUserId = activeUserId;
    tagCacheData = tags;
    tagCacheExpiresAt = Date.now() + 60000;
    renderTagList(tags);
    renderTagCheckboxes(tags);
  } catch (error) {
    if (sequence === tagLoadSequence) {
      showError($('global-message'), explainError(error));
    }
  }
}

async function loadAdminSummary() {
  try {
    const summary = await api('/admin/summary');
    $('summary-users').textContent = summary.users_count;
    $('summary-tasks').textContent = summary.tasks_count;
    $('summary-active-tasks').textContent = summary.active_tasks_count;
    $('summary-security-reports').textContent = summary.new_security_reports_count;
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function loadSecurityReports() {
  try {
    const reports = await api('/security-reports');
    const list = $('security-report-list');
    list.replaceChildren();
    if (!reports.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Новых сообщений нет.';
      list.appendChild(empty);
      return;
    }
    reports.forEach((report) => {
      const item = document.createElement('li');
      item.className = 'report-item';
      const description = document.createElement('p');
      description.textContent = report.description;
      const meta = document.createElement('small');
      meta.textContent = `${report.reporter_email || 'Без email'} · ${report.status} · ${formatDate(report.created_at)}`;
      item.append(meta, description);
      const status = document.createElement('select');
      ['new', 'reviewing', 'resolved'].forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        option.selected = report.status === value;
        status.appendChild(option);
      });
      status.addEventListener('change', async () => {
        try {
          await api(`/security-reports/${report.id}/status`, { method: 'PATCH', body: { status: status.value } });
          await loadSecurityReports();
          await loadAdminSummary();
        } catch (error) {
          showError($('global-message'), explainError(error));
        }
      });
      item.appendChild(status);
      list.appendChild(item);
    });
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function handleLogin(event) {
  event.preventDefault();
  clearError($('auth-message'));
  try {
    const data = await rawApi('/auth/login', {
      method: 'POST',
      body: { email: $('login-email').value.trim(), password: $('login-password').value }
    });
    csrfToken = data.csrfToken;
    $('login-password').value = '';
    await enterApp(data.user);
  } catch (error) {
    showError($('auth-message'), explainError(error));
  }
}

async function handleRegister(event) {
  event.preventDefault();
  clearError($('auth-message'));
  const email = $('register-email').value.trim();
  const password = $('register-password').value;
  try {
    await rawApi('/auth/register', { method: 'POST', body: { email, password } });
    const data = await rawApi('/auth/login', { method: 'POST', body: { email, password } });
    csrfToken = data.csrfToken;
    $('register-password').value = '';
    await enterApp(data.user);
  } catch (error) {
    showError($('auth-message'), explainError(error));
  }
}

async function handleCreateTask(event) {
  event.preventDefault();
  clearError($('global-message'));
  const title = $('task-title').value.trim();
  const deadline = $('task-deadline').value || null;
  const tagIds = Array.from(document.querySelectorAll('#tag-checkboxes input:checked'))
    .map((input) => Number(input.value));
  if (!title) {
    showError($('global-message'), 'Введите название задачи.');
    return;
  }
  try {
    await api('/tasks', { method: 'POST', body: { title, deadline, tagIds } });
    trackEvent('task_created');
    $('task-form').reset();
    await loadTasks();
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function handleCreateTag(event) {
  event.preventDefault();
  clearError($('global-message'));
  const name = $('tag-name').value.trim();
  if (!name) {
    showError($('global-message'), 'Введите название тега.');
    return;
  }
  try {
    await api('/tags', { method: 'POST', body: { name } });
    trackEvent('tag_created');
    $('tag-form').reset();
    await loadTags(true);
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function loadProductAnalytics() {
  try {
    const data = await api('/admin/analytics');
    $('analytics-dau').textContent = data.dau;
    $('analytics-wau').textContent = data.wau;
    $('analytics-mau').textContent = data.mau;
    const events = $('analytics-events');
    events.replaceChildren();
    data.events.forEach((entry) => {
      const item = document.createElement('li');
      item.textContent = `${entry.event_name}: ${entry.total}`;
      events.appendChild(item);
    });
    const funnel = $('analytics-funnel');
    funnel.replaceChildren();
    ['app_opened', 'task_created', 'task_completed'].forEach((name) => {
      const entry = data.funnel.find((item) => item.event_name === name);
      const item = document.createElement('li');
      item.textContent = `${name}: ${entry ? entry.users : 0} пользователей`;
      funnel.appendChild(item);
    });
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function loadProductFeedback() {
  try {
    const feedback = await api('/admin/feedback');
    const list = $('product-feedback-list');
    list.replaceChildren();
    if (!feedback.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Пока нет сообщений.';
      list.appendChild(empty);
      return;
    }
    feedback.forEach((entry) => {
      const item = document.createElement('li');
      item.className = 'report-item';
      const meta = document.createElement('small');
      meta.textContent = `${entry.category} · оценка: ${entry.rating ?? 'не указана'} · ${entry.status} · ${formatDate(entry.created_at)}`;
      const message = document.createElement('p');
      message.textContent = entry.message;
      item.append(meta, message);
      list.appendChild(item);
    });
  } catch (error) {
    showError($('global-message'), explainError(error));
  }
}

async function handleProductFeedback(event) {
  event.preventDefault();
  const status = $('product-feedback-status');
  clearError(status);
  try {
    const ratingValue = $('feedback-rating').value;
    await api('/feedback', {
      method: 'POST',
      body: {
        category: $('feedback-category').value,
        rating: ratingValue ? Number(ratingValue) : null,
        message: $('feedback-message').value.trim()
      }
    });
    $('product-feedback-form').reset();
    status.classList.remove('error', 'hidden');
    status.classList.add('success-message');
    status.textContent = 'Отзыв сохранён. Спасибо за обратную связь.';
    if (['manager', 'admin'].includes(window.currentUserRole)) {
      await loadProductFeedback();
    }
  } catch (error) {
    showError(status, explainError(error));
  }
}

async function handleSecurityReport(event) {
  event.preventDefault();
  const status = $('security-report-status');
  clearError(status);
  try {
    await api('/security-reports', {
      method: 'POST',
      body: {
        email: $('reporter-email').value.trim(),
        description: $('report-description').value.trim()
      }
    });
    $('security-report-form').reset();
    status.classList.remove('error', 'hidden');
    status.classList.add('success-message');
    status.textContent = 'Сообщение отправлено. Спасибо за обратную связь.';
  } catch (error) {
    showError(status, explainError(error));
  }
}

async function handlePasswordChange(event) {
  event.preventDefault();
  const status = $('password-change-status');
  clearError(status);
  try {
    await api('/auth/change-password', {
      method: 'POST',
      body: {
        currentPassword: $('current-password').value,
        newPassword: $('new-password').value
      }
    });
    $('password-change-form').reset();
    activeUserId = null;
    tagCacheUserId = null;
    tagCacheData = null;
    tagCacheExpiresAt = 0;
    csrfToken = '';
    showAuthView();
    const csrf = await rawApi('/auth/csrf');
    csrfToken = csrf.csrfToken;
    showError($('auth-message'), 'Пароль изменён. Все активные сеансы завершены. Войдите с новым паролем.');
  } catch (error) {
    showError(status, explainError(error));
  }
}

async function handleLogout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch (error) {
    // The browser session may already be expired; the local view still closes.
  }
  csrfToken = '';
  activeUserId = null;
  analyticsConsent = false;
  $('analytics-consent-banner').classList.add('hidden');
  tagCacheUserId = null;
  tagCacheData = null;
  tagCacheExpiresAt = 0;
  try {
    const csrf = await rawApi('/auth/csrf');
    csrfToken = csrf.csrfToken;
  } catch (error) {
    // Public security feedback stays available when the server is reachable again.
  }
  showAuthView();
}

function bindEvents() {
  $('show-login').addEventListener('click', () => {
    $('login-form').classList.remove('hidden');
    $('register-form').classList.add('hidden');
    clearError($('auth-message'));
  });
  $('show-register').addEventListener('click', () => {
    $('register-form').classList.remove('hidden');
    $('login-form').classList.add('hidden');
    clearError($('auth-message'));
  });
  $('login-form').addEventListener('submit', handleLogin);
  $('register-form').addEventListener('submit', handleRegister);
  $('logout-btn').addEventListener('click', handleLogout);
  $('task-form').addEventListener('submit', handleCreateTask);
  $('tag-form').addEventListener('submit', handleCreateTag);
  $('password-change-form').addEventListener('submit', handlePasswordChange);
  $('security-report-form').addEventListener('submit', handleSecurityReport);
  $('product-feedback-form').addEventListener('submit', handleProductFeedback);
  $('analytics-accept').addEventListener('click', () => setAnalyticsConsent(true));
  $('analytics-decline').addEventListener('click', () => setAnalyticsConsent(false));
  $('analytics-settings-btn').addEventListener('click', showAnalyticsSettings);
  $('status-filter').addEventListener('change', (event) => {
    currentStatusFilter = event.target.value;
    trackEvent('task_filter_used', currentStatusFilter || 'all');
    loadTasks();
  });
  $('refresh-tasks').addEventListener('click', loadTasks);
}

document.addEventListener('DOMContentLoaded', async () => {
  bindEvents();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }
  await initializeAuth();
});
