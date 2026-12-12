const { query } = require('express-validator');
const { objectIdParam, paginationRules } = require('./common.validators');

const listNotificationsRules = [
  ...paginationRules,
  query('unread').optional().isIn(['true', 'false']).withMessage('unread must be true or false'),
];

const notificationParamRules = [objectIdParam('notificationId')];

module.exports = { listNotificationsRules, notificationParamRules };
