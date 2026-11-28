const { recordRequest, renderMetrics } = require('../src/utils/metrics');

describe('Prometheus metrics exporter', () => {
  test('records request counters and cumulative response-time buckets', () => {
    recordRequest({
      method: 'GET',
      route: '/unit-metrics',
      status: 200,
      durationSeconds: 0.08
    });

    const output = renderMetrics();
    expect(output).toContain('taskflow_http_requests_total{method="GET",route="/unit-metrics",status="200"} 1');
    expect(output).toContain('taskflow_http_request_duration_seconds_bucket{method="GET",route="/unit-metrics",status="200",le="0.1"} 1');
    expect(output).toContain('taskflow_http_request_duration_seconds_count{method="GET",route="/unit-metrics",status="200"} 1');
    expect(output).toContain('taskflow_process_resident_memory_bytes');
  });
});
