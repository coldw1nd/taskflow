# Проверки TaskFlow

## Состав набора

| Уровень | Сценарии | Реализация |
|---|---|---|
| API и интеграция | 36 сценариев: регистрация/вход, cookie flags, CSRF, refresh rotation, logout/revocation, CRUD, BOLA, SQL-подобный ввод, пагинация, кэш и инвалидация, теги, RBAC, security reports, HTTP cache headers, OpenAPI | `tests/api.test.js` |
| База данных | 10 сценариев: миграции, индексы, роли и CHECK/UNIQUE/FK, дедлайны, каскадное удаление, integrity check | `tests/database.test.js` |
| Криптография резервных копий | 2 сценария: AES-256-GCM round-trip, отказ при изменении ciphertext или неверном ключе | `tests/backup-crypto.test.js` |
| Наблюдаемость и аналитика | Формат метрик Prometheus, согласие на сбор событий, псевдонимизация, сохранение обратной связи и агрегаты | `tests/api.test.js`, `tests/database.test.js` |
| Статический анализ | ESLint: неиспользуемые переменные, строгое сравнение, `const`, фигурные скобки; предупреждения также завершают проверку ошибкой | `eslint.config.mjs`, `npm run lint` |
| Целостность и планы SQL | `integrity_check`, `foreign_key_check`, история миграций, индексы и `EXPLAIN QUERY PLAN` | `scripts/db-check.mjs`, `npm run db:check` |
| Производительность | Контролируемое сравнение одинакового запроса без индекса и с составным индексом | `scripts/perf.mjs`, `npm run perf` |

Состав и число тестов определяются текущим набором `tests/`; точное число выводится Jest при запуске `npm test`. Дополнительно предусмотрен ступенчатый нагрузочный сценарий `npm run load-test`.

## Одна команда для комплексной проверки

После `npm install` и настройки `.env` из корня `taskflow` выполните:

```powershell
npm run verify
```

Команда последовательно запускает ESLint без допуска предупреждений, Jest, проверку SQLite и performance benchmark. Проверка Swagger отдельно подтверждает HTML-ссылки на внешний `swagger-ui-bundle.js`, отдачу локального `/swagger-init.js` и использование им `window.SwaggerUIBundle` и `/openapi.yaml`. Отдельные команды:

```powershell
npm run lint
npm test
npm run db:check
npm run perf
```

## Важные ограничения проверки

- `npm run perf` работает на отдельной временной БД и не изменяет `taskflow.sqlite`.
- `npm run security:audit` проверяет только production-зависимости; `npm run security:audit:full` проверяет весь граф, включая инструменты разработки и тестирования. Оба обращения требуют доступа к npm registry.
- Внешний CDN, production HTTPS, уведомления по email и распределённый Redis cache не активированы: они требуют внешней инфраструктуры.
