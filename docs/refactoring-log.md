# Протокол рефакторинга

| Модуль | Изменение | Зачем | Подтверждение |
|---|---|---|---|
| `services/task-service.js` + `repositories/task-repository.js` | SQL-чтение списка и одной задачи перенесено в Repository; сервис оставляет бизнес-операции и транзакции | Разделить бизнес-логику и доступ к данным | API/database tests; `EXPLAIN QUERY PLAN` в db:check и perf benchmark |
| `middleware/auth.js`, `services/auth-service.js`, `routes/auth.js` | Короткоживущий access JWT, refresh rotation, серверная сессия, logout/revocation, HttpOnly cookies | Управляемый жизненный цикл учётного сеанса | Тесты login, refresh rotation, CSRF и logout |
| `routes/users.js`, `routes/admin.js`, `middleware/require-role.js` | RBAC-политики вынесены в middleware | Единая серверная проверка ролей | Тест 403 для user и разрешённый доступ manager/admin |
| `src/utils/ttl-cache.js` + `services/task-service.js` | Cache-aside для списка задач с TTL, user-scoped keys и очисткой после записей | Снизить повторное чтение часто запрашиваемых списков без утечки между пользователями | Тест кэш-хита и инвалидации; тест запрета browser cache для API |
| `public/app.js` | API client централизует cookies/CSRF/refresh/error mapping; счётчик запросов не допускает перезаписи устаревшим ответом | Убрать разрозненную обработку ошибок и race condition | Сквозной сценарий UI; статические проверки; API tests |
| `app.js` / static delivery + `service-worker.js` | ETag, Cache-Control и кеширование только app shell | Ускорить повторную загрузку UI без хранения приватных API-данных | Проверка заголовков и Service Worker; API исключён из SW |

Рефакторинг выполняется малыми шагами. После каждого изменения запускаются lint и тесты. Внешнее поведение REST API (коды успеха/ошибок и формат данных) фиксируется контрактными тестами и OpenAPI.

## Измеримые показатели

- Функциональная корректность: количество успешных тестов и негативных проверок авторизации.
- Производительность SQLite: p50/p95 и `EXPLAIN QUERY PLAN` для сканирования таблицы без индекса и запроса с составным индексом — файл `docs/performance-results.json`, создаваемый `npm run perf`.
- Статический анализ: ESLint без предупреждений/ошибок в CI.
- Дублирование SQL-чтения задач сокращено переносом в репозиторий; визуальные значения цикломатической сложности до/после требуют выбранного анализатора (например, SonarQube) и не заявляются без его запуска.
