# Мониторинг и журналирование TaskFlow

## Компоненты

- Приложение публикует `/metrics` в формате Prometheus.
- Prometheus собирает метрики каждые 15 секунд и проверяет правила из `monitoring/prometheus/rules/taskflow.yml`.
- Alertmanager получает сработавшие правила и отправляет webhook в локальный контейнер `alert-receiver`; тот пишет событие в JSON в свой stdout.
- Grafana использует автоматически настроенный источник Prometheus и дашборд TaskFlow.
- Журналы приложения выводятся в JSON в stdout. Docker хранит их с ротацией: не более трёх файлов по 10 МБ.

## Метрики

| Метрика | Назначение |
|---|---|
| `taskflow_http_requests_total` | Количество запросов с разбиением по HTTP-методу, маршруту и статусу |
| `taskflow_http_request_duration_seconds` | Гистограмма времени ответа |
| `taskflow_http_active_requests` | Число незавершённых запросов |
| `taskflow_process_resident_memory_bytes` | RSS процесса Node.js |
| `taskflow_process_heap_used_bytes` | Используемая память V8 heap |
| `taskflow_process_cpu_user_seconds_total` | CPU user time процесса |
| `taskflow_process_cpu_system_seconds_total` | CPU system time процесса |
| `taskflow_process_uptime_seconds` | Время работы процесса |

Метрики CPU, памяти и диска контейнеров дополнительно доступны в Docker Desktop на вкладке Containers. В текущем составе Prometheus собирает метрики приложения, а не полные показатели физического компьютера. Метрики приложения не следует публиковать в открытый интернет без сетевого ограничения.

## Оповещения

| Оповещение | Условие | Действие |
|---|---|---|
| `TaskFlowUnavailable` | Цель приложения недоступна 30 секунд | Проверить контейнер, healthcheck и журнал приложения |
| `TaskFlowHighErrorRate` | Доля 5xx выше 5% в течение 2 минут | Найти запрос по `request_id`, проверить БД и недавний релиз |
| `TaskFlowHighP95Latency` | p95 выше 1 секунды в течение 3 минут | Проверить нагрузку, медленные запросы и память процесса |

Правила отображаются в Prometheus в разделе Alerts. В локальном стенде проверяется полный маршрут «правило Prometheus → Alertmanager → webhook → JSON-журнал alert-receiver». Внешняя почта или мессенджер не подключены; для командного использования URL webhook можно заменить на корпоративный канал уведомлений.

## Формат журналов

Одна запись завершённого запроса содержит `timestamp`, `request_id`, `method`, `route`, `status` и `duration_ms`. Пароли, access/refresh-токены, содержимое задач и текст пользовательских отзывов в HTTP-журнал не записываются. Уровни и структура JSON едины для локального Docker-окружения.

## Проверка инцидента

1. Открыть Prometheus Targets и убедиться, что `taskflow` имеет состояние UP.
2. Выполнить `docker compose stop app` и подождать не менее 30 секунд.
3. В Prometheus открыть Alerts и убедиться, что `TaskFlowUnavailable` перешёл в состояние FIRING.
4. Выполнить `docker compose start app`.
5. После восстановления доступности убедиться, что цель снова UP, а предупреждение перешло в RESOLVED.
6. В Grafana проверить график доступности и запросов.
7. Выполнить `docker compose logs --tail=50 alert-receiver` и убедиться, что получено событие `TaskFlowUnavailable`.

Это тестовое действие останавливает приложение, но не удаляет данные в томе SQLite.
