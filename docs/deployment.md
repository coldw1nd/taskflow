# Развертывание TaskFlow в Docker Compose

## Требования

- Docker Desktop с поддержкой Docker Compose v2.
- Node.js 22.16.0 или новее и npm для команд `npm run deploy` и `npm run rollback`.
- Свободные локальные порты 3000, 3001, 9090 и 9093.

## Первый запуск

1. Скопировать `.env.docker.example` в `.env`.
2. Заменить `JWT_SECRET`, `ANALYTICS_HASH_SECRET`, `BACKUP_ENCRYPTION_KEY` и `GRAFANA_ADMIN_PASSWORD` на собственные значения. Первые два секрета должны отличаться друг от друга; `BACKUP_ENCRYPTION_KEY` должен содержать 64 шестнадцатеричных символа.
3. В каталоге проекта выполнить `docker compose config`, чтобы проверить конфигурацию.
4. Выполнить `docker compose up -d --build`.
5. Проверить состояние командой `docker compose ps`.
6. Открыть `http://localhost:3000/`, зарегистрировать пользователя и выполнить вход.
7. Проверить API командой `curl http://localhost:3000/api/health` или открытием адреса в браузере.

SQLite создаётся в именованном томе `taskflow-data`. При первом запуске миграции применяются автоматически. Остановка контейнеров не удаляет данные.

## Адреса сервисов

| Сервис | Адрес | Назначение |
|---|---|---|
| TaskFlow | http://localhost:3000 | Веб-приложение и REST API |
| Prometheus | http://localhost:9090 | Метрики, цели сбора и правила оповещений |
| Grafana | http://localhost:3001 | Дашборд приложения; логин `admin`, пароль из `GRAFANA_ADMIN_PASSWORD` |
| Alertmanager | http://localhost:9093 | Состояние групп оповещений |
| Приёмник оповещений | Внутренняя сеть Compose | Принимает webhook Alertmanager и пишет событие в журнал контейнера |

Все опубликованные порты привязаны к `127.0.0.1`. Не меняйте привязку на `0.0.0.0`, если не планируете отдельно настраивать firewall и внешний доступ.

## Обновление и откат

Для сборки нового образа, запуска контейнера и проверки доступности:

```bash
npm run deploy
```

Команда сохраняет предыдущий образ под тегом `taskflow:previous`. При неудачной проверке доступности она возвращает предыдущий образ автоматически.

Для ручного возврата к предыдущему образу:

```bash
npm run rollback
```

После обновления проверьте `docker compose ps`, `http://localhost:3000/api/health` и журналы `docker compose logs --tail=100 app`.

## Резервное копирование и проверка восстановления

Выполнить зашифрованное резервное копирование базы данных внутри контейнера:

```bash
docker compose exec app node scripts/backup.mjs
docker compose exec app ls -lh /app/backups
```

Скопировать файл на компьютер, подставив его фактическое имя:

```bash
docker compose cp app:/app/backups/taskflow-YYYY-MM-DDTHH-MM-SS-sssZ.sqlite.enc ./taskflow-backup.sqlite.enc
```

Проверить расшифровку и целостность копии (команда создаёт проверочную БД в томе резервных копий, не заменяя рабочую):

```bash
docker compose exec app node scripts/restore-backup.mjs backups/taskflow-YYYY-MM-DDTHH-MM-SS-sssZ.sqlite.enc
```

Резервные копии хранятся в отдельном томе `taskflow-backups`. Для защиты от потери компьютера экспортируйте копию на другой физический носитель. Не удаляйте том резервных копий до проверки экспортированного файла.

## Остановка и удаление

Остановить контейнеры, сохранив базу и историю Prometheus/Grafana:

```bash
docker compose down
```

Полностью удалить данные мониторинга и базу TaskFlow:

```bash
docker compose down -v
```

Последняя команда необратимо удаляет именованные тома. Перед её выполнением сделайте резервную копию базы.

## Безопасность локального стенда

Контейнер приложения работает под пользователем `node`. Приложение не публикует SQLite-файл и не предоставляет SSH. Секреты находятся в `.env`; файл не добавляется в Git. Для локального запуска по HTTP отключён флаг Secure у cookies, поскольку адрес ограничен loopback. При внешнем развертывании требуется включить HTTPS, установить `COOKIE_SECURE=true`, настроить reverse proxy, firewall, SSH по ключу и резервное копирование вне сервера.

## Проверка работоспособности

```bash
docker compose ps
docker compose logs --tail=100 app
docker compose logs --tail=50 alert-receiver
curl http://localhost:3000/api/health
curl http://localhost:3000/metrics
```

Ожидаемый ответ health endpoint содержит `status: ok` и `requestId`. `/metrics` возвращает текстовые метрики Prometheus. `X-Request-Id` в HTTP-ответе совпадает с `request_id` в JSON-журнале приложения.
