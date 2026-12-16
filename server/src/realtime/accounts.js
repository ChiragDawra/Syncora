// Who is opening a live connection: the user and the teams they belong to right now
const User = require('../models/User');
const { teamIdsFor } = require('../services/team.service');

async function lookup(userId) {
  const user = await User.findById(userId).select('name isActive');
  if (!user || !user.isActive) return null;
  return { user, teamIds: await teamIdsFor(user._id) };
}

module.exports = { lookup };
