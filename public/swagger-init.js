window.addEventListener('DOMContentLoaded', () => {
  const swaggerFactory = window.SwaggerUIBundle;
  if (typeof swaggerFactory !== 'function') {
    return;
  }
  window.ui = swaggerFactory({
    url: '/openapi.yaml',
    dom_id: '#swagger-ui',
    deepLinking: true,
    displayRequestDuration: true
  });
});
