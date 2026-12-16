const { body } = require('express-validator');

// "owner/name", the way GitHub shows it in the repository URL
const connectRules = [
  body('repo')
    .isString().withMessage('repo is required').bail()
    .trim()
    .matches(/^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/).withMessage('Use owner/name, for example chiragdawra/syncora'),
  body('requireVerification').optional().isBoolean().withMessage('requireVerification must be true or false').toBoolean(),
  body('rotateSecret').optional().isBoolean().withMessage('rotateSecret must be true or false').toBoolean(),
];

module.exports = { connectRules };
