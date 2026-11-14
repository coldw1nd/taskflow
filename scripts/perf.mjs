import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outputFile = path.resolve(process.env.PERF_OUTPUT || path.join(scriptDir, '..', 'docs', 'performance-results.json'));
const TASK_COUNT = Math.max(100, Number(process.env.TASK_COUNT || 5000));
const RUNS = Math.max(10, Number(process.env.RUNS || 100));
const PAGE_SIZE = Math.min(100, Math.max(10, Number(process.env.PAGE_SIZE || 50)));
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-perf-'));
const databaseFile = path.join(temporaryDirectory, 'benchmark.sqlite');
const benchmarkDb = new Database(databaseFile);

function percentile(sortedValues, percent) {
  const index = Math.ceil((percent / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, index)];
}

function calculateStats(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    averageMs: Number((total / sorted.length).toFixed(3)),
    p50Ms: Number(percentile(sorted, 50).toFixed(3)),
    p95Ms: Number(percentile(sorted, 95).toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3))
  };
}

function measure(statement, userId) {
  const values = [];
  let resultSize = 0;
  for (let run = 0; run < RUNS + 10; run += 1) {
    const started = performance.now();
    const rows = statement.all(userId, PAGE_SIZE, 0);
    const elapsed = performance.now() - started;
    if (run >= 10) {
      values.push(elapsed);
    }
    resultSize = Buffer.byteLength(JSON.stringify(rows), 'utf8');
  }
  return { ...calculateStats(values), responseBytes: resultSize, measuredRuns: RUNS };
}

function main() {
  benchmarkDb.exec('PRAGMA journal_mode = OFF');
  benchmarkDb.exec(`
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      user_id INTEGER NOT NULL
    );
  `);

  const insert = benchmarkDb.prepare(
    'INSERT INTO tasks(title, status, created_at, user_id) VALUES (?, ?, ?, ?)'
  );
  benchmarkDb.exec('BEGIN');
  try {
    for (let index = 1; index <= TASK_COUNT; index += 1) {
      insert.run(`Task ${index}`, index % 3 === 0 ? 'completed' : 'active',
        new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(), index % 5 === 0 ? 2 : 1);
    }
    benchmarkDb.exec('COMMIT');
  } catch (error) {
    benchmarkDb.exec('ROLLBACK');
    throw error;
  }

  const baselineSql = `
    SELECT id, title, status, created_at
    FROM tasks NOT INDEXED
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `;
  const optimizedSql = `
    SELECT id, title, status, created_at
    FROM tasks
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `;
  const baselineStatement = benchmarkDb.prepare(baselineSql);
  const baselinePlan = benchmarkDb.prepare(`EXPLAIN QUERY PLAN ${baselineSql}`).all(1, PAGE_SIZE, 0);

  benchmarkDb.exec('CREATE INDEX idx_tasks_user_created_id ON tasks(user_id, created_at DESC, id DESC)');
  benchmarkDb.exec('ANALYZE');
  const optimizedStatement = benchmarkDb.prepare(optimizedSql);
  const optimizedPlan = benchmarkDb.prepare(`EXPLAIN QUERY PLAN ${optimizedSql}`).all(1, PAGE_SIZE, 0);

  const baseline = measure(baselineStatement, 1);
  const optimized = measure(optimizedStatement, 1);
  const improvementPercent = optimized.p95Ms > 0
    ? Number(((baseline.p95Ms - optimized.p95Ms) / baseline.p95Ms * 100).toFixed(2))
    : 0;

  const output = {
    applicationVersion: '1.2.1',
    driver: 'better-sqlite3',
    generatedAt: new Date().toISOString(),
    environment: { node: process.version, platform: process.platform, arch: process.arch },
    dataset: { totalTasks: TASK_COUNT, userTasks: benchmarkDb.prepare('SELECT COUNT(*) AS total FROM tasks WHERE user_id = 1').get().total, pageSize: PAGE_SIZE, runs: RUNS },
    comparison: {
      baseline: { name: 'До оптимизации: table scan без индекса', ...baseline, queryPlan: baselinePlan },
      optimized: { name: 'После оптимизации: составной индекс', ...optimized, queryPlan: optimizedPlan },
      p95ImprovementPercent: improvementPercent
    },
    note: 'Контролируемый локальный benchmark SQLite с тем же драйвером better-sqlite3, который используется приложением. Значения зависят от оборудования и не являются обещанием производительности production-сервера.'
  };

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, `${JSON.stringify(output, null, 2)}\n`);
  console.log('Сравнение производительности SQLite:');
  console.table([
    { Этап: 'До: без индекса', 'Среднее, мс': baseline.averageMs, P50: baseline.p50Ms, P95: baseline.p95Ms, 'Ответ, байт': baseline.responseBytes },
    { Этап: 'После: с индексом', 'Среднее, мс': optimized.averageMs, P50: optimized.p50Ms, P95: optimized.p95Ms, 'Ответ, байт': optimized.responseBytes }
  ]);
  console.log(`Улучшение P95: ${improvementPercent}%`);
  console.log(`План до: ${baselinePlan.map((row) => row.detail).join(' | ')}`);
  console.log(`План после: ${optimizedPlan.map((row) => row.detail).join(' | ')}`);
  console.log(`Результаты сохранены: ${outputFile}`);
}

try {
  main();
} catch (error) {
  console.error('Benchmark завершился с ошибкой:', error.message);
  process.exitCode = 1;
} finally {
  benchmarkDb.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}
