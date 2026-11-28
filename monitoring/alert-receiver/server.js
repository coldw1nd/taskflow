const http = require('http');

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  if (req.method !== 'POST' || req.url !== '/alerts') {
    res.writeHead(404);
    res.end();
    return;
  }

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1024 * 1024) {
      res.writeHead(413);
      res.end();
      req.destroy();
    }
  });
  req.on('end', () => {
    try {
      const payload = JSON.parse(body);
      const alerts = (payload.alerts || []).map((alert) => ({
        status: alert.status,
        alertname: alert.labels?.alertname,
        severity: alert.labels?.severity,
        summary: alert.annotations?.summary,
        startsAt: alert.startsAt,
        endsAt: alert.endsAt
      }));
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(),
        event: 'prometheus_alert_notification',
        receiver: payload.receiver,
        status: payload.status,
        alerts
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: alerts.length }));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
    }
  });
});

server.listen(8080, '0.0.0.0');
