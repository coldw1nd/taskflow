class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function notFoundError() {
  return new ApiError(404, 'NOT_FOUND', 'Resource not found');
}

function unauthorizedError(message = 'Authentication required') {
  return new ApiError(401, 'UNAUTHORIZED', message);
}

function errorHandler(err, req, res, next) {
  let status = err.status || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = status >= 500 ? 'Internal server error' : (err.message || 'Request failed');
  let details;

  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body must be valid JSON';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large';
  } else if (err.name === 'ZodError') {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    const validationIssues = Array.isArray(err.issues)
      ? err.issues
      : (Array.isArray(err.errors) ? err.errors : []);
    details = validationIssues.map((item) => ({
      path: item.path.join('.'),
      message: item.message
    }));
  } else if (err.code === 'SQLITE_BUSY' || err.code === 'SQLITE_LOCKED') {
    status = 503;
    code = 'DATABASE_BUSY';
    message = 'Database is temporarily unavailable';
  }

  const body = {
    error: {
      code,
      message,
      requestId: req.id
    }
  };
  if (details) {
    body.error.details = details;
  }
  else if (err.details && status < 500) {
    body.error.details = err.details;
  }
  if (status >= 500) {
    console.error(JSON.stringify({ requestId: req.id, name: err.name, message: err.message }));
  }
  return res.status(status).json(body);
}

module.exports = { ApiError, notFoundError, unauthorizedError, errorHandler };
