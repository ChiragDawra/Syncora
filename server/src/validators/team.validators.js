const { body, param } = require('express-validator');
const { paginationRules } = require('./common.validators');

const createTeamRules = [
  body('name').isString().withMessage('Team name is required').bail().trim().isLength({ min: 2, max: 60 }).withMessage('Team name must be 2 to 60 characters'),
  body('description').optional().isString().trim().isLength({ max: 500 }).withMessage('Description can be at most 500 characters'),
];

const updateTeamRules = [
  body('name').optional().isString().trim().isLength({ min: 2, max: 60 }).withMessage('Team name must be 2 to 60 characters'),
  body('description').optional().isString().trim().isLength({ max: 500 }).withMessage('Description can be at most 500 characters'),
];

const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;
const asLogin = (v) => String(v).trim().replace(/^@/, '').toLowerCase();

// either an email, or a GitHub username (a pending invite if they have no account yet)
const addMemberRules = [
  body('githubLogin').optional().isString().withMessage('githubLogin must be text').bail().customSanitizer(asLogin).matches(GITHUB_LOGIN).withMessage('Enter a GitHub username'),
  body('email')
    .if((_v, { req }) => !req.body.githubLogin)
    .isString()
    .withMessage('Email or GitHub username is required')
    .bail()
    .trim()
    .toLowerCase()
    .isEmail()
    .withMessage('Enter a valid email'),
  body('role').optional().isIn(['member', 'admin']).withMessage('role must be member or admin'),
];

const changeRoleRules = [
  param('userId').isMongoId().withMessage('Invalid userId'),
  body('role').isIn(['member', 'admin']).withMessage('role must be member or admin'),
];

const inviteParamRules = [param('login').customSanitizer(asLogin).matches(GITHUB_LOGIN).withMessage('Not a GitHub username')];

const memberParamRules = [param('userId').isMongoId().withMessage('Invalid userId')];

const activityRules = [...paginationRules];

module.exports = { createTeamRules, updateTeamRules, addMemberRules, changeRoleRules, memberParamRules, inviteParamRules, activityRules };
