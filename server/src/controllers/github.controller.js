const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/ApiResponse');
const github = require('../services/github.service');

// POST /api/github/webhook/:teamId (no login: the HMAC signature is the authentication)
exports.webhook = asyncHandler(async (req, res) => {
  const result = await github.handleWebhook({ teamId: req.params.teamId, headers: req.headers, rawBody: req.rawBody, body: req.body });
  ok(res, result);
});

exports.status = asyncHandler(async (req, res) => ok(res, { github: github.publicView(req.membership.team, req) }));

exports.connect = asyncHandler(async (req, res) => {
  const { repo, requireVerification, rotateSecret } = req.body;
  ok(res, await github.connect(req.membership.team, req.user, { repo, requireVerification, rotateSecret }, req));
});

exports.disconnect = asyncHandler(async (req, res) => ok(res, await github.disconnect(req.membership.team, req.user)));

exports.contributors = asyncHandler(async (req, res) => {
  const { items, repo } = await github.contributors(req.membership.team);
  ok(res, items, { repo });
});

exports.verify = asyncHandler(async (req, res) => ok(res, await github.verifyFromUi(req.task, req.membership.team, req.user)));
