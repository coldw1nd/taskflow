const API_BASE = '/api';

let csrfToken = '';
let currentStatusFilter = '';
let currentTagFilter = '';
let currentSortMode = 'newest';
let currentSearch = '';
let searchTimeout = null;
let taskLoadSequence = 0;
let tagLoadSequence = 0;
let refreshPromise = null;
let activeUserId = null;
let tagCacheUserId = null;
let tagCacheData = null;
let tagCacheExpiresAt = 0;
let analyticsConsent = false;
const analyticsConsentKey = 'taskflow-analytics-consent';


const iconPaths = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  flag: '<path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>',
  pencil: '<path d="m15 5 4 4M4 20l4.3-.9L20 7.4 16.6 4 5 15.7 4 20Z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 14h12l1-14M9 7V4h6v3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>'
};

function iconMarkup(name, className = '') {
  const path = iconPaths[name];
  if (!path) {
    return '';
  }
  return `<svg class="ui-icon ${className}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${path}</svg>`;
}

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
    return 'Не удалось подтвердить сеанс. Войдите в систему повторно.';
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
  $('analytics-dialog-status').textContent = analyticsConsent
    ? 'Сбор событий разрешён. Его можно отключить в любой момент.'
    : 'Сбор событий отключён. Без вашего согласия аналитические события не отправляются.';
  $('analytics-settings-enable').classList.toggle('hidden', analyticsConsent);
  $('analytics-settings-disable').classList.toggle('hidden', !analyticsConsent);
  if (analyticsConsent) {
    trackEvent('app_opened');
  }
}

function showAnalyticsSettings() {
  if (!activeUserId) {
    return;
  }
  const dialog = $('analytics-settings-dialog');
  $('analytics-dialog-status').textContent = analyticsConsent
    ? 'Сбор событий разрешён. Его можно отключить в любой момент.'
    : 'Сбор событий отключён. Без вашего согласия аналитические события не отправляются.';
  $('analytics-settings-enable').classList.toggle('hidden', analyticsConsent);
  $('analytics-settings-disable').classList.toggle('hidden', !analyticsConsent);
  if (!dialog.open) {
    dialog.showModal();
  }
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
  $('sidebar-user-email').textContent = user.email;
  $('sidebar-user-role').textContent = roleLabel(user.role);
  const userInitial = (user.email || 'T').trim().charAt(0).toUpperCase();
  $('sidebar-user-mark').textContent = userInitial;
  $('topbar-avatar').textContent = userInitial;
  $('today-label').textContent = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  $('footer-year').textContent = String(new Date().getFullYear());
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

function priorityLabel(priority) {
  return ({ high: 'Высокий', medium: 'Обычный', low: 'Низкий' })[priority] || 'Обычный';
}

function toLocalDateTimeInput(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function renderTask(task) {
  const item = document.createElement('li');
  const isOverdue = task.status === 'active' && task.deadline && new Date(task.deadline).getTime() < Date.now();
  item.className = `task-item${isOverdue ? ' task-overdue' : ''}`;

  const main = document.createElement('div');
  main.className = 'task-main';

  const checkWrap = document.createElement('div');
  checkWrap.className = 'task-check-wrap';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'task-check';
  checkbox.checked = task.status === 'completed';
  checkbox.setAttribute('aria-label', task.status === 'completed'
    ? `Вернуть задачу в работу: ${task.title}`
    : `Отметить выполненной: ${task.title}`);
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
  checkWrap.appendChild(checkbox);

  const content = document.createElement('div');
  content.className = 'task-content';
  const title = document.createElement('span');
  title.textContent = task.title;
  title.className = `task-title ${task.status === 'completed' ? 'completed' : ''}`;

  const priority = document.createElement('span');
  priority.className = `task-priority priority-${task.priority || 'medium'}`;
  priority.innerHTML = `${iconMarkup('flag')}<span>${priorityLabel(task.priority)}</span>`;

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  const created = document.createElement('span');
  created.textContent = `Добавлена ${formatDate(task.created_at)}`;
  meta.appendChild(created);

  if (task.deadline) {
    const deadline = document.createElement('span');
    deadline.innerHTML = `${iconMarkup('clock')}<span>${isOverdue ? `Просрочено · ${formatDate(task.deadline)}` : formatDate(task.deadline)}</span>`;
    if (isOverdue) {
      deadline.classList.add('overdue');
    }
    meta.appendChild(deadline);
  }

  if (task.completed_at) {
    const completedAt = document.createElement('span');
    completedAt.className = 'completed-at';
    completedAt.textContent = `✓ Выполнена ${formatDate(task.completed_at)}`;
    meta.appendChild(completedAt);
  }

  content.append(title, priority, meta);
  if (task.tags?.length) {
    const tags = document.createElement('div');
    tags.className = 'task-tags';
    task.tags.forEach((tag) => {
      const tagElement = document.createElement('span');
      tagElement.className = 'task-tag-pill';
      tagElement.textContent = tag.name;
      tags.appendChild(tagElement);
    });
    content.appendChild(tags);
  }

  main.append(checkWrap, content);

  const actions = document.createElement('div');
  actions.className = 'task-actions';
  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.className = 'task-action';
  editButton.innerHTML = iconMarkup('pencil');
  editButton.setAttribute('aria-label', `Редактировать задачу: ${task.title}`);
  editButton.title = 'Редактировать';
  editButton.addEventListener('click', () => openEditTask(task));

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.innerHTML = iconMarkup('trash');
  deleteButton.className = 'task-action task-action-delete';
  deleteButton.setAttribute('aria-label', `Удалить задачу: ${task.title}`);
  deleteButton.title = 'Удалить';
  deleteButton.addEventListener('click', async () => {
    if (!window.confirm(`Удалить задачу «${task.title}» безвозвратно?`)) {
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

  actions.append(editButton, deleteButton);
  item.append(main, actions);
  $('task-list').appendChild(item);
}

function updateTaskStats(tasks, total) {
  const active = tasks.filter((task) => task.status === 'active');
  const completed = tasks.filter((task) => task.status === 'completed');
  const overdue = active.filter((task) => task.deadline && new Date(task.deadline).getTime() < Date.now());
  $('user-total').textContent = String(total);
  $('user-active').textContent = String(active.length);
  $('user-completed').textContent = String(completed.length);
  $('user-overdue').textContent = String(overdue.length);
  $('task-count-badge').textContent = String(total);
}

function renderEditTagCheckboxes(tags, selectedIds) {
  const container = $('edit-tag-checkboxes');
  container.replaceChildren();
  if (!tags.length) {
    container.textContent = 'Сначала создайте тег в разделе «Ваши теги».';
    return;
  }
  tags.forEach((tag) => {
    const label = document.createElement('label');
    label.className = 'tag-checkbox';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = tag.id;
    checkbox.checked = selectedIds.includes(Number(tag.id));
    const text = document.createElement('span');
    text.textContent = tag.name;
    label.append(checkbox, text);
    container.appendChild(label);
  });
}

function openEditTask(task) {
  $('edit-task-id').value = String(task.id);
  $('edit-task-title').value = task.title;
  $('edit-task-deadline').value = toLocalDateTimeInput(task.deadline);
  const deadlineIsOverdue = task.deadline && new Date(task.deadline).getTime() < Date.now();
  $('edit-task-deadline').min = deadlineIsOverdue ? '' : new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('edit-task-priority').value = task.priority || 'medium';
  renderEditTagCheckboxes(tagCacheData || [], (task.tags || []).map((tag) => Number(tag.id)));
  clearError($('edit-task-error'));
  const dialog = $('task-edit-dialog');
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  $('edit-task-title').focus();
}

function closeEditTask() {
  const dialog = $('task-edit-dialog');
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}

async function handleUpdateTask(event) {
  event.preventDefault();
  clearError($('edit-task-error'));
  const taskId = Number($('edit-task-id').value);
  const title = $('edit-task-title').value.trim();
  const deadline = $('edit-task-deadline').value || null;
  const priority = $('edit-task-priority').value;
  const tagIds = Array.from(document.querySelectorAll('#edit-tag-checkboxes input:checked'))
    .map((input) => Number(input.value));
  if (!title) {
    showError($('edit-task-error'), 'Введите название задачи.');
    return;
  }
  try {
    await api(`/tasks/${taskId}`, {
      method: 'PATCH',
      body: { title, deadline, priority, tagIds }
    });
    closeEditTask();
    await Promise.all([loadTasks(), loadTags(true)]);
  } catch (error) {
    showError($('edit-task-error'), explainError(error));
  }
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
    if (currentTagFilter) {
      query.set('tag_id', currentTagFilter);
    }
    if (currentSearch) {
      query.set('search', currentSearch);
    }
    query.set('sort', currentSortMode);
    query.set('limit', '100');
    const data = await api(`/tasks?${query.toString()}`);
    if (sequence !== taskLoadSequence) {
      return;
    }
    updateTaskStats(data.items, data.total);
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
function updateTagFilter(tags) {
  const select = $('tag-filter');
  const selected = currentTagFilter;
  select.replaceChildren();
  const allOption = document.createElement('option');
  allOption.value = '';
  allOption.textContent = 'Все теги';
  select.appendChild(allOption);
  tags.forEach((tag) => {
    const option = document.createElement('option');
    option.value = String(tag.id);
    option.textContent = tag.name;
    select.appendChild(option);
  });
  select.value = tags.some((tag) => String(tag.id) === selected) ? selected : '';
  currentTagFilter = select.value;
}

function renderTagCheckboxes(tags) {
  const container = $('tag-checkboxes');
  container.replaceChildren();
  if (!tags.length) {
    container.textContent = 'Тегов пока нет. Создайте первый тег справа.';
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
    const empty = document.createElement('li');
    empty.className = 'tag-item';
    empty.textContent = 'Пока нет тегов';
    list.appendChild(empty);
    return;
  }
  tags.forEach((tag) => {
    const item = document.createElement('li');
    item.className = 'tag-item';
    const name = document.createElement('span');
    name.textContent = tag.name;
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.innerHTML = iconMarkup('trash');
    deleteButton.className = 'tag-delete-btn';
    deleteButton.setAttribute('aria-label', `Удалить тег ${tag.name}`);
    deleteButton.addEventListener('click', async () => {
      if (!window.confirm(`Удалить тег «${tag.name}»?`)) {
        return;
      }
      try {
        await api(`/tags/${tag.id}`, { method: 'DELETE' });
        await Promise.all([loadTags(true), loadTasks()]);
      } catch (error) {
        showError($('global-message'), explainError(error));
      }
    });
    item.append(name, deleteButton);
    list.appendChild(item);
  });
}
async function loadTags(forceRefresh = false) {
  const sequence = ++tagLoadSequence;
  if (!forceRefresh && tagCacheUserId === activeUserId && tagCacheData && Date.now() < tagCacheExpiresAt) {
    renderTagList(tagCacheData);
    renderTagCheckboxes(tagCacheData);
    updateTagFilter(tagCacheData);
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
    updateTagFilter(tags);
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
      empty.className = 'admin-empty-state';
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
    showError($('auth-message'), 'Ошибка авторизации. Проверьте введённые данные и попробуйте ещё раз.');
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
  const priority = $('task-priority').value;
  const tagIds = Array.from(document.querySelectorAll('#tag-checkboxes input:checked'))
    .map((input) => Number(input.value));
  if (!title) {
    showError($('global-message'), 'Введите название задачи.');
    return;
  }
  try {
    await api('/tasks', { method: 'POST', body: { title, deadline, priority, tagIds } });
    trackEvent('task_created');
    $('task-form').reset();
    $('task-priority').value = 'medium';
    await loadTasks();
    $('task-title').focus();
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
    events.classList.toggle('is-empty', data.events.length === 0);
    if (!data.events.length) {
      const empty = document.createElement('li');
      empty.className = 'admin-empty-state';
      empty.textContent = 'Пока нет событий. Они появятся после включения аналитики и использования приложения.';
      events.appendChild(empty);
    } else {
      data.events.forEach((entry) => {
        const item = document.createElement('li');
        item.textContent = `${entry.event_name}: ${entry.total}`;
        events.appendChild(item);
      });
    }

    const funnel = $('analytics-funnel');
    funnel.replaceChildren();
    funnel.classList.toggle('is-empty', data.funnel.length === 0);
    if (!data.funnel.length) {
      const empty = document.createElement('li');
      empty.className = 'admin-empty-state';
      empty.textContent = 'Воронка появится после первых событий аналитики.';
      funnel.appendChild(empty);
    } else {
      ['app_opened', 'task_created', 'task_completed'].forEach((name) => {
        const entry = data.funnel.find((item) => item.event_name === name);
        if (!entry) {
          return;
        }
        const item = document.createElement('li');
        item.textContent = `${name}: ${entry.users} пользователей`;
        funnel.appendChild(item);
      });
    }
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
      empty.className = 'admin-empty-state';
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
  const sidebarToggle = $('sidebar-toggle');
  const appView = $('app-view');
  const initiallyCompact = window.matchMedia('(max-width: 980px)').matches;
  if (initiallyCompact) {
    sidebarToggle.setAttribute('aria-expanded', 'false');
    sidebarToggle.setAttribute('aria-label', 'Развернуть боковую панель');
    sidebarToggle.title = 'Развернуть боковую панель';
    sidebarToggle.querySelector('span').textContent = '›';
  }
  sidebarToggle.addEventListener('click', () => {
    const compactViewport = window.matchMedia('(max-width: 980px)').matches;
    if (compactViewport) {
      const expanded = appView.classList.toggle('sidebar-expanded');
      sidebarToggle.setAttribute('aria-expanded', String(expanded));
      sidebarToggle.setAttribute('aria-label', expanded ? 'Свернуть боковую панель' : 'Развернуть боковую панель');
      sidebarToggle.title = expanded ? 'Свернуть боковую панель' : 'Развернуть боковую панель';
      sidebarToggle.querySelector('span').textContent = expanded ? '‹' : '›';
      return;
    }

    const collapsed = appView.classList.toggle('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    sidebarToggle.setAttribute('aria-label', collapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель');
    sidebarToggle.title = collapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель';
    sidebarToggle.querySelector('span').textContent = collapsed ? '›' : '‹';
  });

  $('show-login').addEventListener('click', () => {
    $('login-form').classList.remove('hidden');
    $('register-form').classList.add('hidden');
    $('show-login').classList.add('active');
    $('show-register').classList.remove('active');
    clearError($('auth-message'));
  });
  $('show-register').addEventListener('click', () => {
    $('register-form').classList.remove('hidden');
    $('login-form').classList.add('hidden');
    $('show-register').classList.add('active');
    $('show-login').classList.remove('active');
    clearError($('auth-message'));
  });
  $('login-form').addEventListener('submit', handleLogin);
  $('register-form').addEventListener('submit', handleRegister);
  $('logout-btn').addEventListener('click', handleLogout);
  $('task-form').addEventListener('submit', handleCreateTask);
  $('task-edit-form').addEventListener('submit', handleUpdateTask);
  $('edit-dialog-close').addEventListener('click', closeEditTask);
  $('edit-dialog-cancel').addEventListener('click', closeEditTask);
  $('task-edit-dialog').addEventListener('click', (event) => {
    if (event.target === $('task-edit-dialog')) {
      closeEditTask();
    }
  });
  $('tag-form').addEventListener('submit', handleCreateTag);
  $('password-change-form').addEventListener('submit', handlePasswordChange);
  $('security-report-form').addEventListener('submit', handleSecurityReport);
  $('product-feedback-form').addEventListener('submit', handleProductFeedback);
  $('analytics-accept').addEventListener('click', () => setAnalyticsConsent(true));
  $('analytics-decline').addEventListener('click', () => setAnalyticsConsent(false));
  $('analytics-settings-btn').addEventListener('click', showAnalyticsSettings);
  $('analytics-settings-close').addEventListener('click', () => $('analytics-settings-dialog').close());
  $('analytics-settings-dialog').addEventListener('click', (event) => {
    if (event.target === $('analytics-settings-dialog')) {
      $('analytics-settings-dialog').close();
    }
  });
  $('analytics-settings-enable').addEventListener('click', () => {
    setAnalyticsConsent(true);
    $('analytics-settings-dialog').close();
  });
  $('analytics-settings-disable').addEventListener('click', () => {
    setAnalyticsConsent(false);
    $('analytics-settings-dialog').close();
  });
  $('status-filter').addEventListener('change', (event) => {
    currentStatusFilter = event.target.value;
    trackEvent('task_filter_used', currentStatusFilter || 'all');
    loadTasks();
  });
  $('tag-filter').addEventListener('change', (event) => {
    currentTagFilter = event.target.value;
    trackEvent('task_filter_used', currentTagFilter ? 'tag' : 'all');
    loadTasks();
  });
  $('sort-filter').addEventListener('change', (event) => {
    currentSortMode = event.target.value;
    loadTasks();
  });
  $('task-search').addEventListener('input', (event) => {
    currentSearch = event.target.value.trim();
    window.clearTimeout(searchTimeout);
    searchTimeout = window.setTimeout(() => {
      trackEvent('task_filter_used', currentSearch ? 'search' : 'all');
      loadTasks();
    }, 250);
  });
  $('refresh-tasks').addEventListener('click', loadTasks);
  document.querySelectorAll('.nav-link').forEach((link) => {
    link.addEventListener('click', () => {
      document.querySelectorAll('.nav-link').forEach((item) => item.classList.remove('active'));
      link.classList.add('active');
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  bindEvents();
  const minimumDate = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('task-deadline').min = minimumDate;
  $('edit-task-deadline').min = minimumDate;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }
  await initializeAuth();
});
