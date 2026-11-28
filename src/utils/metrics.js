const requestCounts = new Map();
const requestDurations = new Map();
const durationBuckets = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
let activeRequests = 0;

function labelValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function keyFor(method, route, status) {
  return `${method}|${route}|${status}`;
}

function recordRequest({ method, route, status, durationSeconds }) {
  const key = keyFor(method, route, status);
  requestCounts.set(key, (requestCounts.get(key) || 0) + 1);

  const current = requestDurations.get(key) || {
    count: 0,
    sum: 0,
    buckets: durationBuckets.map(() => 0)
  };
  current.count += 1;
  current.sum += durationSeconds;
  durationBuckets.forEach((bucket, index) => {
    if (durationSeconds <= bucket) {
      current.buckets[index] += 1;
    }
  });
  requestDurations.set(key, current);
}

function requestMetrics(req, res, next) {
  activeRequests += 1;
  const startedAt = process.hrtime.bigint();
  res.once('finish', () => {
    activeRequests = Math.max(0, activeRequests - 1);
    const route = req.route?.path
      ? `${req.baseUrl || ''}${req.route.path}`
      : (req.path === '/metrics' ? '/metrics' : 'unmatched');
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    recordRequest({
      method: req.method,
      route,
      status: res.statusCode,
      durationSeconds
    });
  });
  next();
}

function renderMetrics() {
  const lines = [
    '# HELP taskflow_http_requests_total Total number of completed HTTP requests.',
    '# TYPE taskflow_http_requests_total counter'
  ];

  for (const [key, count] of requestCounts.entries()) {
    const [method, route, status] = key.split('|');
    lines.push(`taskflow_http_requests_total{method="${labelValue(method)}",route="${labelValue(route)}",status="${labelValue(status)}"} ${count}`);
  }

  lines.push(
    '# HELP taskflow_http_request_duration_seconds HTTP request duration in seconds.',
    '# TYPE taskflow_http_request_duration_seconds histogram'
  );

  for (const [key, metric] of requestDurations.entries()) {
    const [method, route, status] = key.split('|');
    durationBuckets.forEach((bucket, index) => {
      lines.push(`taskflow_http_request_duration_seconds_bucket{method="${labelValue(method)}",route="${labelValue(route)}",status="${labelValue(status)}",le="${bucket}"} ${metric.buckets[index]}`);
    });
    lines.push(`taskflow_http_request_duration_seconds_bucket{method="${labelValue(method)}",route="${labelValue(route)}",status="${labelValue(status)}",le="+Inf"} ${metric.count}`);
    lines.push(`taskflow_http_request_duration_seconds_sum{method="${labelValue(method)}",route="${labelValue(route)}",status="${labelValue(status)}"} ${metric.sum}`);
    lines.push(`taskflow_http_request_duration_seconds_count{method="${labelValue(method)}",route="${labelValue(route)}",status="${labelValue(status)}"} ${metric.count}`);
  }

  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();
  lines.push(
    '# HELP taskflow_process_resident_memory_bytes Resident memory size in bytes.',
    '# TYPE taskflow_process_resident_memory_bytes gauge',
    `taskflow_process_resident_memory_bytes ${memory.rss}`,
    '# HELP taskflow_process_heap_used_bytes V8 heap used in bytes.',
    '# TYPE taskflow_process_heap_used_bytes gauge',
    `taskflow_process_heap_used_bytes ${memory.heapUsed}`,
    '# HELP taskflow_process_uptime_seconds Process uptime in seconds.',
    '# TYPE taskflow_process_uptime_seconds gauge',
    `taskflow_process_uptime_seconds ${process.uptime()}`,
    '# HELP taskflow_process_cpu_user_seconds_total CPU user time in seconds.',
    '# TYPE taskflow_process_cpu_user_seconds_total counter',
    `taskflow_process_cpu_user_seconds_total ${cpu.user / 1e6}`,
    '# HELP taskflow_process_cpu_system_seconds_total CPU system time in seconds.',
    '# TYPE taskflow_process_cpu_system_seconds_total counter',
    `taskflow_process_cpu_system_seconds_total ${cpu.system / 1e6}`,
    '# HELP taskflow_http_active_requests Current number of active HTTP requests.',
    '# TYPE taskflow_http_active_requests gauge',
    `taskflow_http_active_requests ${activeRequests}`
  );
  return `${lines.join('\n')}\n`;
}

module.exports = { requestMetrics, renderMetrics, recordRequest };
