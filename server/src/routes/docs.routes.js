// Interactive API docs. The OpenAPI JSON is generated from src/docs/openapi.js; the page loads
// Swagger UI from a CDN (no extra npm dependency), so this route relaxes the Content Security
// Policy for that one CDN only.
const router = require('express').Router();
const spec = require('../docs/openapi');

const CDN = 'https://cdn.jsdelivr.net';
const UI = `${CDN}/npm/swagger-ui-dist@5`;

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Syncora API docs</title>
  <link rel="stylesheet" href="${UI}/swagger-ui.css" />
</head>
<body>
  <div id="docs"></div>
  <script src="${UI}/swagger-ui-bundle.js" crossorigin></script>
  <script src="./docs/init.js"></script>
</body>
</html>`;

// external file instead of an inline <script>, so the policy never needs 'unsafe-inline' for scripts
const init = `window.ui = SwaggerUIBundle({ url: './docs/openapi.json', dom_id: '#docs', persistAuthorization: true, tryItOutEnabled: true });`;

const docsPolicy = (_req, res, next) => {
  res.set(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self' ${CDN}; style-src 'self' ${CDN} 'unsafe-inline'; img-src 'self' data: ${CDN}; connect-src 'self'; font-src 'self' data: ${CDN}`
  );
  next();
};

router.get('/openapi.json', (_req, res) => res.json(spec));
router.get('/init.js', (_req, res) => res.type('application/javascript').send(init));
router.get('/', docsPolicy, (req, res) => {
  // relative URLs above assume no trailing slash: /api/docs, not /api/docs/
  if (req.originalUrl.endsWith('/')) return res.redirect(301, req.originalUrl.replace(/\/+$/, ''));
  return res.type('html').send(page);
});

module.exports = router;
