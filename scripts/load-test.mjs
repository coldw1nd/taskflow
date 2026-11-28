import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = (process.env.LOAD_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const durationSeconds = Math.min(60, Math.max(5, Number(process.env.LOAD_DURATION_SECONDS || 10)));
const concurrencyLevels = [5, 10, 20];

function percentile(values, fraction) {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)].toFixed(2));
}

async function readProcessMetrics() {
  try {
    const response = await fetch(`${baseUrl}/metrics`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) {
      return null;
    }
    const body = await response.text();
    const read = (name) => {
      const match = body.match(new RegExp(`^${name}\\s+([0-9.]+)$`, 'm'));
      return match ? Number(match[1]) : null;
    };
    return {
      rss_bytes: read('taskflow_process_resident_memory_bytes'),
      heap_used_bytes: read('taskflow_process_heap_used_bytes'),
      cpu_user_seconds: read('taskflow_process_cpu_user_seconds_total'),
      cpu_system_seconds: read('taskflow_process_cpu_system_seconds_total')
    };
  } catch (error) {
    return null;
  }
}

async function runStage(concurrency) {
  const durations = [];
  let requests = 0;
  let failures = 0;
  const beforeMetrics = await readProcessMetrics();
  const stageStarted = performance.now();
  const deadline = Date.now() + durationSeconds * 1000;

  async function worker() {
    while (Date.now() < deadline) {
      const started = performance.now();
      try {
        const response = await fetch(`${baseUrl}/api/health`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5000)
        });
        const elapsed = performance.now() - started;
        durations.push(elapsed);
        requests += 1;
        if (!response.ok) {
          failures += 1;
        }
        await response.arrayBuffer();
      } catch (error) {
        durations.push(performance.now() - started);
        requests += 1;
        failures += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSeconds = (performance.now() - stageStarted) / 1000;
  const afterMetrics = await readProcessMetrics();
  const errorRate = requests ? failures / requests : 1;
  const cpuDelta = beforeMetrics && afterMetrics
    ? (afterMetrics.cpu_user_seconds + afterMetrics.cpu_system_seconds)
      - (beforeMetrics.cpu_user_seconds + beforeMetrics.cpu_system_seconds)
    : null;
  return {
    concurrency,
    duration_seconds: Number(elapsedSeconds.toFixed(2)),
    requests,
    failures,
    error_rate_percent: Number((errorRate * 100).toFixed(2)),
    requests_per_second: Number((requests / elapsedSeconds).toFixed(2)),
    process_metrics: afterMetrics ? {
      resident_memory_mb: afterMetrics.rss_bytes === null ? null : Number((afterMetrics.rss_bytes / 1048576).toFixed(2)),
      heap_used_mb: afterMetrics.heap_used_bytes === null ? null : Number((afterMetrics.heap_used_bytes / 1048576).toFixed(2)),
      cpu_percent_of_one_core: cpuDelta === null ? null : Number((Math.max(0, cpuDelta) / elapsedSeconds * 100).toFixed(2))
    } : null,
    response_ms: {
      p50: percentile(durations, 0.50),
      p95: percentile(durations, 0.95),
      max: durations.length ? Number(durations.reduce((max, value) => Math.max(max, value), 0).toFixed(2)) : null
    }
  };
}

const results = [];
console.log(`Load test target: ${baseUrl}/api/health`);
console.log(`Each stage: ${durationSeconds}s; concurrency: ${concurrencyLevels.join(', ')}`);

for (const concurrency of concurrencyLevels) {
  const result = await runStage(concurrency);
  results.push(result);
  const processMetrics = result.process_metrics
    ? ` RSS=${result.process_metrics.resident_memory_mb}MB CPU=${result.process_metrics.cpu_percent_of_one_core}%`
    : '';
  console.log(`concurrency=${result.concurrency} requests=${result.requests} RPS=${result.requests_per_second} p50=${result.response_ms.p50}ms p95=${result.response_ms.p95}ms errors=${result.error_rate_percent}%${processMetrics}`);
}

const report = {
  generated_at: new Date().toISOString(),
  target: `${baseUrl}/api/health`,
  scenario: 'GET /api/health with a SQLite SELECT 1 health check',
  note: 'Local benchmark of the development or Docker host; application process CPU and memory are sampled from /metrics. Results depend on the machine and must not be presented as production capacity.',
  stages: results
};
const outputPath = path.resolve('docs/load-test-results.json');
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
if (results.some((result) => result.error_rate_percent > 2)) {
  console.error(`Load test has an error rate above 2%. Results saved to ${outputPath}`);
  process.exitCode = 1;
} else {
  console.log(`Results saved to ${outputPath}`);
}
