const router = require('express').Router();
const { apiLimiter } = require('../middleware/rateLimit');
const env = require('../config/env');

router.use('/health', require('./health.routes'));
router.use('/status', require('./status.routes')); // public status page data
router.use('/docs', require('./docs.routes')); // OpenAPI JSON + Swagger UI
router.use('/realtime', require('./realtime.routes')); // live stream (own rate limit)
router.use('/github', require('./github.routes')); // GitHub webhooks (own rate limit)
// fake GitHub API for the laptop demo and the tests; GITHUB_MOCK is forced off in production
if (env.githubMock) router.use('/mock-github', require('../github/mock.routes'));
router.use(apiLimiter);
router.use('/auth', require('./auth.routes'));
router.use('/teams', require('./team.routes'));
router.use('/boards', require('./board.routes'));
router.use('/tasks', require('./task.routes'));
router.use('/comments', require('./comment.routes'));
router.use('/admin', require('./admin.routes'));
router.use('/notifications', require('./notification.routes'));
router.use('/demo', require('./demo.routes'));

module.exports = router;
