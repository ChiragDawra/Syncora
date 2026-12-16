const mongoose = require('mongoose');
const { Team, User, Board, Task, Comment, Activity, Notification, Presence } = require('../models');
const AppError = require('../utils/AppError');
const activity = require('./activity.service');
const cache = require('../utils/cache');
const { removeFiles } = require('../utils/files');
const { runInTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');

const { trusted } = mongoose;

const MEMBER_FIELDS = 'name email avatarUrl githubLogin';

async function create(userId, { name, description }) {
  const team = await Team.create({
    name,
    description,
    owner: userId,
    members: [{ user: userId, role: 'owner' }], // the creator is the owner
  });
  await activity.log({ team: team._id, actor: userId, action: 'team.created', meta: { name } });
  return team;
}

async function listMine(userId) {
  const teams = await Team.forUser(userId);
  return teams.map((t) => ({
    _id: t._id,
    name: t.name,
    description: t.description,
    memberCount: t.memberCount,
    myRole: t.getRole(userId),
    updatedAt: t.updatedAt,
    createdAt: t.createdAt,
  }));
}

async function getDetails(team, userId) {
  await team.populate('members.user', MEMBER_FIELDS);
  const json = team.toJSON();
  json.members = json.members.filter((m) => m.user); // skip members whose account was deleted
  json.myRole = team.getRole(userId);
  return json;
}

async function update(team, actorId, { name, description }) {
  if (name !== undefined) team.name = name;
  if (description !== undefined) team.description = description;
  await team.save();
  await activity.log({ team: team._id, actor: actorId, action: 'team.updated', meta: { name: team.name } });
  return getDetails(team, actorId);
}

const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;
const cleanLogin = (login) => String(login || '').trim().replace(/^@/, '').toLowerCase();

async function addExisting(team, actor, user, role, field) {
  if (team.getRole(user._id)) {
    throw new AppError('This user is already a member of the team', 409, 'ALREADY_MEMBER', [{ field, message: 'Already a member' }]);
  }
  team.members.push({ user: user._id, role });
  await team.save(); // schema validator caps members at 50
  await activity.log({ team: team._id, actor: actor._id, action: 'member.added', meta: { name: user.name, role, userId: String(user._id) } });
  await cache.invalidateTeam(team._id);
}

// Add a teammate by email, or by GitHub username. A GitHub username with no Syncora account yet
// becomes a pending invite that is claimed the first time that person signs in with GitHub.
async function addMember(team, actor, actorRole, { email, githubLogin, role = 'member' }) {
  if (role === 'admin' && actorRole !== 'owner') {
    throw new AppError('Only the owner can add an admin', 403, 'FORBIDDEN');
  }
  if (githubLogin !== undefined && githubLogin !== null && githubLogin !== '') {
    const login = cleanLogin(githubLogin);
    if (!GITHUB_LOGIN.test(login)) {
      throw new AppError('Enter a GitHub username', 400, 'VALIDATION_ERROR', [{ field: 'githubLogin', message: 'Not a GitHub username' }]);
    }
    // only accounts that proved the login by signing in with GitHub, not a hand-typed username
    const user = await User.findOne({ githubLogin: login, githubId: trusted({ $exists: true }), isActive: true });
    if (user) {
      await addExisting(team, actor, user, role, 'githubLogin');
      return { team: await getDetails(team, actor._id), invited: null };
    }
    if (team.githubInvites.some((i) => i.login === login)) {
      throw new AppError(`@${login} is already invited`, 409, 'ALREADY_INVITED', [{ field: 'githubLogin', message: 'Already invited' }]);
    }
    team.githubInvites.push({ login, role, invitedBy: actor._id });
    await team.save();
    await activity.log({ team: team._id, actor: actor._id, action: 'member.invited', meta: { login, role } });
    return { team: await getDetails(team, actor._id), invited: { login, role } };
  }
  const user = await User.findByEmail(email);
  if (!user || !user.isActive) {
    throw new AppError('No registered user has this email', 404, 'NOT_FOUND', [{ field: 'email', message: 'User not found' }]);
  }
  await addExisting(team, actor, user, role, 'email');
  return { team: await getDetails(team, actor._id), invited: null };
}

async function cancelInvite(team, actor, githubLogin) {
  const login = cleanLogin(githubLogin);
  const before = team.githubInvites.length;
  team.githubInvites = team.githubInvites.filter((i) => i.login !== login);
  if (team.githubInvites.length === before) throw new AppError(`@${login} has no pending invite`, 404, 'NOT_FOUND');
  await team.save();
  await activity.log({ team: team._id, actor: actor._id, action: 'member.invite_cancelled', meta: { login } });
  return getDetails(team, actor._id);
}

// Called after a GitHub sign-in: join every team that invited this GitHub username
async function claimGithubInvites(user) {
  if (!user || !user.githubId || !user.githubLogin) return [];
  const teams = await Team.find({ 'githubInvites.login': user.githubLogin });
  const joined = [];
  for (const team of teams) {
    const invite = team.githubInvites.find((i) => i.login === user.githubLogin);
    team.githubInvites = team.githubInvites.filter((i) => i.login !== user.githubLogin);
    const already = Boolean(team.getRole(user._id));
    if (!already) team.members.push({ user: user._id, role: invite.role });
    try {
      await team.save();
    } catch (err) {
      logger.warn('github invite could not be claimed', { team: String(team._id), err: err.message });
      continue; // e.g. the team is full; the others still go through
    }
    if (!already) {
      await activity.log({
        team: team._id,
        actor: user._id,
        action: 'member.added',
        meta: { name: user.name, role: invite.role, userId: String(user._id), via: 'github_invite', login: user.githubLogin },
      });
      await cache.invalidateTeam(team._id);
      joined.push({ _id: team._id, name: team.name, role: invite.role });
    }
  }
  return joined;
}

async function changeRole(team, actor, targetUserId, role) {
  const member = team.members.find((m) => m.user.equals(targetUserId));
  if (!member) throw new AppError('This user is not a member of the team', 404, 'NOT_FOUND');
  if (member.role === 'owner') throw new AppError("The owner's role can't be changed", 400, 'VALIDATION_ERROR');
  const from = member.role;
  member.role = role;
  await team.save();
  const user = await User.findById(targetUserId).select('name');
  await activity.log({
    team: team._id,
    actor: actor._id,
    action: 'member.role_changed',
    meta: { name: user ? user.name : 'Unknown', from, to: role, userId: String(targetUserId) },
  });
  return getDetails(team, actor._id);
}

// Remove a member, or leave the team when target === actor. Ownership rules live here.
async function removeMember(team, actor, actorRole, targetUserId) {
  const member = team.members.find((m) => m.user.equals(targetUserId));
  if (!member) throw new AppError('This user is not a member of the team', 404, 'NOT_FOUND');

  const isSelf = actor._id.equals(targetUserId);
  if (member.role === 'owner') {
    if (isSelf) throw new AppError("The owner can't leave the team. Delete the team instead.", 400, 'OWNER_CANNOT_LEAVE');
    throw new AppError("The owner can't be removed", 403, 'FORBIDDEN');
  }
  if (!isSelf) {
    if (actorRole === 'member') throw new AppError('Only the owner or an admin can remove members', 403, 'FORBIDDEN');
    if (actorRole === 'admin' && member.role !== 'member') {
      throw new AppError('Admins can only remove members, not other admins', 403, 'FORBIDDEN');
    }
  }

  team.members = team.members.filter((m) => !m.user.equals(targetUserId));
  await team.save();
  // their assigned tasks in this team become unassigned
  await Task.updateMany({ team: team._id, assignee: targetUserId }, { $set: { assignee: null } });
  const user = await User.findById(targetUserId).select('name');
  await activity.log({
    team: team._id,
    actor: actor._id,
    action: 'member.removed',
    meta: { name: user ? user.name : 'Unknown', left: isSelf, userId: String(targetUserId) },
  });
  await cache.invalidateTeam(team._id);
  return { removed: true, left: isSelf };
}

// Cascade: boards, tasks, comments, activities, then files after the DB work succeeded
async function remove(team, actorId) {
  const teamId = team._id;
  const boardIds = (await Board.find({ team: teamId }).select('_id').lean()).map((b) => b._id);
  const tasks = await Task.find({ team: teamId }).select('attachments.fileName').lean();
  const fileNames = tasks.flatMap((t) => (t.attachments || []).map((a) => a.fileName));

  await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    await Comment.deleteMany({ team: teamId }, opts);
    await Task.deleteMany({ team: teamId }, opts);
    await Board.deleteMany({ team: teamId }, opts);
    await Activity.deleteMany({ team: teamId }, opts);
    await Notification.deleteMany({ team: teamId }, opts);
    await Presence.deleteMany({ team: teamId }, opts);
    await Team.deleteOne({ _id: teamId }, opts);
  });

  await removeFiles(fileNames);
  await cache.del(cache.keys.teamDashboard(teamId), ...boardIds.map((id) => cache.keys.boardStats(id)));
  if (actorId) await activity.broadcast({ team: teamId, actor: actorId, type: 'team.deleted', meta: { name: team.name } });
  return { deleted: true, boards: boardIds.length, tasks: tasks.length };
}

// Ids of every team the user belongs to (for "my tasks")
async function teamIdsFor(userId) {
  const teams = await Team.find({ 'members.user': userId }).select('_id').lean();
  return teams.map((t) => t._id);
}

module.exports = { create, listMine, getDetails, update, addMember, cancelInvite, claimGithubInvites, changeRole, removeMember, remove, teamIdsFor };
